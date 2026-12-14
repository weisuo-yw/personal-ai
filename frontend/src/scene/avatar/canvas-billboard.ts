import * as THREE from 'three';
import type { ActionClipName, FaceType, PoseType, ResidentId } from '@/api/types';
import { Live2DChibiBinding, type MapMaterialLike } from '@/live2d/chibi-binding';
import { assetUrl } from '@/utils/asset-url';
import { type AccessoryDef, drawAccessory, getAccessory } from './accessories';
import { ClipClock } from './expression';
import type { ThoughtView } from './inner-life';
import { LookPainter, compileLookFor, loadImage } from './look-painter';
import { getLook } from './looks';
import type { CompiledLook } from './recolor';
import type { IResidentAvatar, ResidentAvatarManifest, SheetActionSpec } from './types';
import {
  CORE_ACTIONS,
  DEFAULT_APPEARANCE,
  type NormalizedAppearance,
  appearanceKey,
  resolveClipFor,
  visibleAccessorySlots,
} from './wardrobe';

/** Per-frame inner-life state pushed by the engine (see inner-life.ts for the rules). */
export interface InnerLifeVisual {
  thought: ThoughtView;
  quiet: boolean;
  /** 0 = calm, 0.4..1 = agitated warm-orange glow strength */
  stressGlow: number;
}

/** Head canvases are drawn at 2x and shown at a fixed CSS size (text 22px -> 11px, under the 12.5px speech) */
const CANVAS_CSS_RATIO = 0.5;
const THOUGHT_W = 384;
const THOUGHT_H = 200;
const MARKER_W = 180;
const MARKER_H = 56;

function createStressGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 160, 80, 0.95)');
  grad.addColorStop(0.4, 'rgba(251, 136, 56, 0.7)');
  grad.addColorStop(0.7, 'rgba(249, 115, 22, 0.28)');
  grad.addColorStop(1, 'rgba(249, 115, 22, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let sharedGlowTex: THREE.CanvasTexture | null = null;
function getStressGlowTexture(): THREE.CanvasTexture {
  if (!sharedGlowTex) sharedGlowTex = createStressGlowTexture();
  return sharedGlowTex;
}

/** Wraps text into at most `maxLines` lines of `maxWidth` px (CJK-friendly: breaks between any characters). */
function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const chars = Array.from(text);
  const lines: string[] = [];
  let cur = '';
  for (let i = 0; i < chars.length; i++) {
    const next = cur + chars[i];
    if (ctx.measureText(next).width > maxWidth && cur) {
      lines.push(cur);
      cur = chars[i];
      if (lines.length === maxLines) {
        let last = lines[maxLines - 1];
        while (last && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
        lines[maxLines - 1] = `${last}…`;
        return lines;
      }
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Scalloped cloud outline: half-circle bumps walked clockwise around the rectangle. */
function traceCloud(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  const w = x1 - x0;
  const h = y1 - y0;
  const n = Math.max(3, Math.round(w / 38));
  const m = Math.max(1, Math.round(h / 38));
  const bw = w / n;
  const bh = h / m;
  ctx.beginPath();
  for (let i = 0; i < n; i++) ctx.arc(x0 + (i + 0.5) * bw, y0, bw / 2, Math.PI, Math.PI * 2);
  for (let j = 0; j < m; j++) ctx.arc(x1, y0 + (j + 0.5) * bh, bh / 2, -Math.PI / 2, Math.PI / 2);
  for (let i = 0; i < n; i++) ctx.arc(x1 - (i + 0.5) * bw, y1, bw / 2, 0, Math.PI);
  for (let j = 0; j < m; j++) ctx.arc(x0, y1 - (j + 0.5) * bh, bh / 2, Math.PI / 2, Math.PI * 1.5);
  ctx.closePath();
}

function createSoftShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(18, 22, 32, 0.42)');
  grad.addColorStop(0.55, 'rgba(18, 22, 32, 0.18)');
  grad.addColorStop(1, 'rgba(18, 22, 32, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let sharedShadowTex: THREE.CanvasTexture | null = null;
function getShadowTexture(): THREE.CanvasTexture {
  if (!sharedShadowTex) sharedShadowTex = createSoftShadowTexture();
  return sharedShadowTex;
}

/**
 * Canvas = one sprite cell (320x180) plus headroom for hats / halos above and beside the crop; each action
 * samples only its own crop (+ accessory padding) via texture repeat/offset.
 */
const CANVAS_W = 384;
const CANVAS_H = 240;
/** Extra side reach of an accessory (head widths) to cover its tilt */
const ACCESSORY_TILT_SLACK = 0.12;
/** Look switch: white flash duration (s) */
const OUTFIT_FLASH_SEC = 0.25;

export interface CanvasPads {
  top: number;
  left: number;
  right: number;
}
const NO_PADS: CanvasPads = { top: 0, left: 0, right: 0 };

/** Canvas headroom so every frame's accessories fit inside the sampled window (frame pixels). */
export function accessoryPads(spec: SheetActionSpec, defs: AccessoryDef[], maxW = CANVAS_W, maxH = CANVAS_H): CanvasPads {
  const head = spec.head;
  if (!head || !defs.length) return NO_PADS;
  const cropX = spec.cropX ?? 0;
  const cropY = spec.cropY ?? 0;
  const cropW = spec.cropW || spec.frameW;
  const cropH = spec.cropH || spec.frameH;
  const up = Math.max(...defs.map((d) => d.extentUp));
  const side = Math.max(...defs.map((d) => d.extentSide)) + ACCESSORY_TILT_SLACK;
  let top = 0;
  let left = 0;
  let right = 0;
  for (let f = 0; f < head.top.length; f++) {
    const w = head.w[f];
    if (!(w > 0)) continue; // lying frame: no accessory drawn
    top = Math.max(top, cropY - (head.top[f] - up * w));
    left = Math.max(left, cropX - (head.cx[f] - side * w));
    right = Math.max(right, head.cx[f] + side * w - (cropX + cropW));
  }
  top = Math.min(Math.ceil(top), Math.max(0, maxH - cropH));
  left = Math.ceil(left);
  right = Math.ceil(right);
  const room = Math.max(0, maxW - cropW);
  if (left + right > room) {
    const k = room / (left + right);
    left = Math.floor(left * k);
    right = Math.floor(right * k);
  }
  return { top, left, right };
}
/** Fallback crop when a manifest predates per-action crops (the old fixed centred 220x180 window) */
const LEGACY_CROP = { cropX: 50, cropY: 0, cropW: 220, cropH: 180 };
/**
 * Depth bias toward the camera. Kept small (it used to be 0.09m) so the card never pokes in front of
 * furniture the resident stands behind; standing spots keep STAND_CLEARANCE (0.38m) from furniture instead.
 */
const CAMERA_BIAS = 0.03;
/** Paper flip duration (s), strictly bounded: linear from -1 to +1 */
const FLIP_SEC = 0.12;
/** Live2D chibi card: w/h of the quad (the shared target is square, the runtime fits the model into this aspect) */
const LIVE2D_CARD_ASPECT = 0.85;

interface PlaneLayout {
  /** world size of the card for the current action */
  w: number;
  h: number;
  /** ground line inside the card, 0 = top, 1 = bottom */
  foot: number;
  /** horizontal offset (m) of the card centre from the body centre, before mirroring */
  offsetX: number;
}

export class CanvasBillboardAvatar implements IResidentAvatar {
  readonly residentId: ResidentId;
  readonly group = new THREE.Group();

  private manifest: ResidentAvatarManifest | null = null;
  /** Loaded sheet images by URL */
  private sheetImages = new Map<string, HTMLImageElement>();
  private appearance: NormalizedAppearance = DEFAULT_APPEARANCE;
  private appearanceKeyStr = appearanceKey(DEFAULT_APPEARANCE);
  /** In-place outfit look (looks.ts): requested id, its compiled recipe, the id last actually drawn */
  private lookId: string | null = null;
  private look: CompiledLook | null = null;
  private shownLookId: string | null = null;
  private painter: LookPainter | null = null;
  /** set when reading pixels back fails (tainted canvas, e.g. file:// without file access): draw unchanged */
  private lookBroken = false;
  private flash = 0;
  /** clip + accessories + outfit the current canvas window was laid out for */
  private canvasLayoutKey = '';
  private pads: CanvasPads = NO_PADS;
  private drawnAccessories: string[] = [];
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;
  private material: THREE.MeshStandardMaterial;
  private spriteMesh: THREE.Mesh;
  /** Alpha-tested depth so the cast shadow is the character silhouette, not the quad */
  private depthMaterial: THREE.MeshDepthMaterial;
  /** Invisible twin on the AO shadow-proxy layer (see ambient-occlusion.ts) */
  private shadowProxy: THREE.Mesh;
  private shadowProxyMaterial: THREE.MeshBasicMaterial;
  private swayAngle = 0;
  private shadowMesh: THREE.Mesh;
  private hitMesh: THREE.Mesh;
  private ringMesh: THREE.Mesh;

  private badgeCanvas: HTMLCanvasElement;
  private badgeCtx: CanvasRenderingContext2D;
  private badgeTexture: THREE.CanvasTexture;
  private badgeSprite: THREE.Sprite;
  private lastBadgeKey = '';

  /** Inner thought cloud (💭, dashed, translucent) — visibly not a spoken line */
  private thoughtCanvas: HTMLCanvasElement;
  private thoughtCtx: CanvasRenderingContext2D;
  private thoughtTexture: THREE.CanvasTexture;
  private thoughtSprite: THREE.Sprite;
  private lastThoughtText = '';
  /** Tiny over-head marker: 🔕 quiet period and / or the 💭 corner badge a faded thought leaves */
  private markerCanvas: HTMLCanvasElement;
  private markerCtx: CanvasRenderingContext2D;
  private markerTexture: THREE.CanvasTexture;
  private markerSprite: THREE.Sprite;
  private lastMarkerKey = '';
  /** Warm-orange agitation halo behind the head (stress >= 60) */
  private stressSprite: THREE.Mesh;
  private stressPhase = Math.random() * Math.PI * 2;
  /** Smoothed local Y of the card's top edge (anchor for the head sprites) */
  private headTop = Number.NaN;

  private pose: PoseType = 'stand';
  private face: FaceType = 'neutral';
  private action: ActionClipName = 'idle';
  private clock = new ClipClock('idle', Math.random() * 4);
  private prop: 'none' | 'phone' | 'phone_hot' | 'pad' | 'coffee' | 'snack' | 'broom' = 'none';
  private targetFacing: 1 | -1 = 1;
  private currentFlipX = 1;
  private squash: [number, number] = [1, 1];
  private lastDrawnKey = '';
  private worldHeight = 1.42;
  private bubbleY = 1.56;
  private accentColor: string;
  private displayName: string;
  private plane: PlaneLayout;
  private highlighted = false;
  /** 1 = solid, 0 = gone (outing: fades out at the front door, back in on return) */
  private fade = 1;
  /** Optional Live2D chibi dynamic texture (avatar mode live2d_chibi): swaps the card's map, sprite stays the fallback */
  private live2d: Live2DChibiBinding | null = null;
  private live2dActive = false;

  constructor(residentId: ResidentId, displayName: string, accentColor: string) {
    this.residentId = residentId;
    this.displayName = displayName;
    this.accentColor = accentColor;
    this.group.name = `AVATAR_${residentId}`;

    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;
    this.ctx = this.canvas.getContext('2d')!;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.anisotropy = 4;

    this.material = new THREE.MeshStandardMaterial({
      map: this.texture,
      transparent: true,
      alphaTest: 0.42,
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: this.texture,
      emissiveIntensity: 0.22,
    });

    // Unit quad scaled per action (crop aspect + scale correction), see applyPlaneTransform()
    const geo = new THREE.PlaneGeometry(1, 1);
    this.spriteMesh = new THREE.Mesh(geo, this.material);
    this.spriteMesh.receiveShadow = false;
    this.depthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: this.texture,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
    });
    this.spriteMesh.castShadow = true;
    this.spriteMesh.customDepthMaterial = this.depthMaterial;
    this.group.add(this.spriteMesh);

    // The billboard lives on the AO overlay layer, which the opaque pass (where three renders shadow maps)
    // does not see. This colourless twin sits on the shadow-proxy layer so the silhouette still casts.
    this.shadowProxyMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    this.shadowProxy = new THREE.Mesh(geo, this.shadowProxyMaterial);
    this.shadowProxy.castShadow = true;
    this.shadowProxy.receiveShadow = false;
    this.shadowProxy.customDepthMaterial = this.depthMaterial;
    this.shadowProxy.userData.aoLayer = 'shadowProxy';
    this.shadowProxy.raycast = () => {};
    this.spriteMesh.add(this.shadowProxy);

    // Upright unmirrored floating badge sprite above shoulder/head
    this.badgeCanvas = document.createElement('canvas');
    this.badgeCanvas.width = 160;
    this.badgeCanvas.height = 48;
    this.badgeCtx = this.badgeCanvas.getContext('2d')!;
    this.badgeTexture = new THREE.CanvasTexture(this.badgeCanvas);
    this.badgeTexture.colorSpace = THREE.SRGBColorSpace;
    // Depth-tested by default (walls / roofs hide it like the body); only the selected resident's badge
    // is drawn on top, see setHighlighted()
    const badgeMat = new THREE.SpriteMaterial({
      map: this.badgeTexture,
      transparent: true,
      depthTest: true,
    });
    this.badgeSprite = new THREE.Sprite(badgeMat);
    this.badgeSprite.scale.set(0.56, 0.17, 1);
    this.badgeSprite.position.set(0, 1.38, 0);
    this.badgeSprite.renderOrder = 10;
    this.badgeSprite.visible = false;
    this.group.add(this.badgeSprite);

    // Inner-life sprites: transparent -> AO overlay layer; depth-tested like the badge (walls hide them)
    this.thoughtCanvas = document.createElement('canvas');
    this.thoughtCanvas.width = THOUGHT_W;
    this.thoughtCanvas.height = THOUGHT_H;
    this.thoughtCtx = this.thoughtCanvas.getContext('2d')!;
    this.thoughtTexture = new THREE.CanvasTexture(this.thoughtCanvas);
    this.thoughtTexture.colorSpace = THREE.SRGBColorSpace;
    this.thoughtSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.thoughtTexture,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        sizeAttenuation: false,
        // UI-like: keep the drawn colours (AgX would grey the white cloud)
        toneMapped: false,
      }),
    );
    this.thoughtSprite.scale.set(0.08, (0.08 * THOUGHT_H) / THOUGHT_W, 1);
    // Bottom-left corner (the trailing dots) sits on the head, the cloud floats up and to the right
    this.thoughtSprite.center.set(-0.02, 0);
    this.thoughtSprite.renderOrder = 11;
    this.thoughtSprite.visible = false;
    this.thoughtSprite.name = 'THOUGHT_BUBBLE';
    this.group.add(this.thoughtSprite);

    this.markerCanvas = document.createElement('canvas');
    this.markerCanvas.width = MARKER_W;
    this.markerCanvas.height = MARKER_H;
    this.markerCtx = this.markerCanvas.getContext('2d')!;
    this.markerTexture = new THREE.CanvasTexture(this.markerCanvas);
    this.markerTexture.colorSpace = THREE.SRGBColorSpace;
    this.markerSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.markerTexture,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        sizeAttenuation: false,
        // UI-like: keep the drawn colours (AgX would grey the white cloud)
        toneMapped: false,
        opacity: 0.85,
      }),
    );
    this.markerSprite.scale.set(0.04, (0.04 * MARKER_H) / MARKER_W, 1);
    // Mostly left of the head so it never sits under the thought cloud's tail
    this.markerSprite.center.set(0.78, 0);
    this.markerSprite.renderOrder = 11;
    this.markerSprite.visible = false;
    this.markerSprite.name = 'INNER_MARKER';
    this.group.add(this.markerSprite);

    // A vertical card with the body's yaw, a few cm behind it (a camera-facing sprite would tilt through
    // the upright body card and wash over the top of her head). Drawn after the body and depth-tested
    // against it, so the halo only shows around her silhouette and never tints her.
    this.stressSprite = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 1.5),
      new THREE.MeshBasicMaterial({
        map: getStressGlowTexture(),
        transparent: true,
        depthTest: true,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
        opacity: 0,
      }),
    );
    this.stressSprite.raycast = () => {};
    this.stressSprite.renderOrder = 5;
    this.stressSprite.visible = false;
    this.stressSprite.name = 'STRESS_GLOW';
    this.group.add(this.stressSprite);

    // BlobShadow
    const shadowGeo = new THREE.PlaneGeometry(0.76, 0.76);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: getShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.35,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.shadowMesh.position.y = 0.016;
    this.group.add(this.shadowMesh);

    // Selection ring
    const ringGeo = new THREE.RingGeometry(0.4, 0.47, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(accentColor),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    this.ringMesh = new THREE.Mesh(ringGeo, ringMat);
    this.ringMesh.rotation.x = -Math.PI / 2;
    this.ringMesh.position.y = 0.02;
    this.ringMesh.visible = false;
    this.group.add(this.ringMesh);

    // Invisible accurate click hitbox
    const hitGeo = new THREE.CylinderGeometry(0.36, 0.36, 1.35, 10);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.hitMesh = new THREE.Mesh(hitGeo, hitMat);
    this.hitMesh.position.y = 0.68;
    this.hitMesh.userData = { residentId };
    this.group.add(this.hitMesh);

    this.plane = this.layoutFor(undefined);
    this.drawFallbackVector();
    void this.loadManifest();
    this.live2d = new Live2DChibiBinding(residentId, this.live2dMaterialTarget(), undefined, {
      aspect: LIVE2D_CARD_ASPECT,
      onActiveChange: (active) => this.setLive2DActive(active),
    });
  }

  /** The three maps that show the card (colour, emissive, shadow-silhouette depth) follow one `map` assignment. */
  private live2dMaterialTarget(): MapMaterialLike {
    const self = this;
    return {
      get map() {
        return self.material.map;
      },
      set map(v: unknown) {
        const t = v as THREE.Texture | null;
        self.material.map = t;
        self.material.emissiveMap = t;
        self.depthMaterial.map = t;
      },
      get needsUpdate() {
        return false;
      },
      set needsUpdate(_v: boolean) {
        self.material.needsUpdate = true;
        self.depthMaterial.needsUpdate = true;
      },
    };
  }

  private setLive2DActive(active: boolean): void {
    this.live2dActive = active;
    // sprite layout (crop / pads / texture window) is recomputed on the next redrawFrame after switching back
    this.lastDrawnKey = '';
    this.canvasLayoutKey = '';
    if (active) {
      const h = this.worldHeight;
      this.plane = { w: h * LIVE2D_CARD_ASPECT, h, foot: 1, offsetX: 0 };
    } else {
      this.plane = this.layoutFor(undefined);
    }
  }

  /** Spoken line for the Live2D mouth (no effect while the sprite is shown). */
  speak(text: string, audioNode?: AnalyserNode | null): void {
    this.live2d?.speak(text, audioNode);
  }

  stopSpeaking(): void {
    this.live2d?.stopSpeaking();
  }

  getHitMesh(): THREE.Mesh {
    return this.hitMesh;
  }

  private async loadManifest(): Promise<void> {
    try {
      const resp = await fetch(assetUrl(`/assets/residents/${this.residentId}/manifest.json`));
      if (!resp.ok) return;
      const manifest = (await resp.json()) as ResidentAvatarManifest;
      this.manifest = manifest;
      this.refreshLook();
      this.worldHeight = Math.min(1.46, manifest.worldHeight || 1.42);
      this.bubbleY = manifest.bubbleY || 1.56;
      if (manifest.variant?.accentColor) {
        this.accentColor = manifest.variant.accentColor;
        (this.ringMesh.material as THREE.MeshBasicMaterial).color.set(this.accentColor);
      }
      this.lastBadgeKey = '';
      this.lastDrawnKey = '';

      this.preloadAll(manifest);
    } catch {
      // Keep vector fallback
    }
  }

  /** Core clips first, then everything else in the background. */
  private preloadAll(manifest: ResidentAvatarManifest): void {
    for (const act of CORE_ACTIONS) void this.ensureImage(manifest, act);
    for (const act of Object.keys(manifest.actions) as ActionClipName[]) {
      if (!CORE_ACTIONS.includes(act)) void this.ensureImage(manifest, act);
    }
  }

  private async ensureImage(manifest: ResidentAvatarManifest | null, action: ActionClipName): Promise<HTMLImageElement | null> {
    const spec = manifest?.actions[action];
    if (!spec) return null;
    const cached = this.sheetImages.get(spec.url);
    if (cached) return cached;
    const img = await loadImage(assetUrl(spec.url));
    if (img) this.sheetImages.set(spec.url, img);
    return img;
  }

  /**
   * Outfit look + head accessories. Accessories apply on the next frame; a look is painted once the current
   * clip's parts sheet is decoded (the previous clothes stay on screen meanwhile), then pops + flashes.
   */
  setAppearance(appearance: NormalizedAppearance): void {
    const key = appearanceKey(appearance);
    if (key === this.appearanceKeyStr) return;
    this.appearanceKeyStr = key;
    const lookId = getLook(this.residentId, appearance.outfit_id) ? appearance.outfit_id : null;
    if (appearance.outfit_id && !lookId) console.warn(`[avatar] ${this.residentId}: unknown look "${appearance.outfit_id}", default clothes`);
    this.appearance = appearance;
    this.lastDrawnKey = '';
    if (lookId !== this.lookId) {
      this.lookId = lookId;
      this.refreshLook();
    } else {
      this.clock.pulse();
    }
  }

  private refreshLook(): void {
    this.look = compileLookFor(this.manifest, this.residentId, this.lookId);
    if (this.look && this.manifest) {
      this.painter ??= new LookPainter();
      this.painter.preload(this.manifest);
    }
  }

  /** Debug / test hook: what the avatar currently shows */
  getAppearanceDebug(): { outfit: string | null; wantedOutfit: string | null; lookBroken: boolean; accessories: string[]; pads: CanvasPads; clip: string } {
    return {
      outfit: this.shownLookId,
      wantedOutfit: this.lookId,
      lookBroken: this.lookBroken,
      accessories: [...this.drawnAccessories],
      pads: { ...this.pads },
      clip: this.lastDrawnKey.split(':')[0] ?? '',
    };
  }

  setPose(pose: PoseType): void {
    this.pose = pose;
  }

  setFace(face: FaceType): void {
    this.face = face;
    this.live2d?.setFace(face);
  }

  /** One-shot clips rewind to frame 0; every switch plays the 110ms jelly (see ClipClock). */
  setAction(action: ActionClipName): void {
    if (this.action !== action) {
      this.action = action;
      this.clock.setClip(action);
      this.lastDrawnKey = '';
      const m = this.manifest;
      if (m) void this.ensureImage(m, resolveClipFor(m.actions, action) ?? 'idle');
    }
  }

  getAction(): ActionClipName {
    return this.action;
  }

  /** Clip playback multiplier (walk cadence follows the real ground speed). */
  setPlaybackRate(rate: number): void {
    this.clock.rate = rate;
  }

  /** `phone_hot` = the shared phone is THROTTLED (60 s overheat cooldown): red warning pill */
  setProp(prop: 'none' | 'phone' | 'phone_hot' | 'pad' | 'coffee' | 'snack' | 'broom'): void {
    if (this.prop !== prop) {
      this.prop = prop;
      this.lastBadgeKey = '';
    }
  }

  setFacing(dir: 1 | -1): void {
    this.targetFacing = dir;
  }

  setHighlighted(active: boolean): void {
    this.ringMesh.visible = active;
    if (active !== this.highlighted) {
      this.highlighted = active;
      for (const sprite of [this.badgeSprite, this.thoughtSprite, this.markerSprite]) {
        const mat = sprite.material as THREE.SpriteMaterial;
        mat.depthTest = !active;
        mat.needsUpdate = true;
      }
    }
  }

  /** Whole-avatar opacity for the outing fade (alpha test follows so the silhouette dissolves evenly). */
  setFade(f: number): void {
    const v = Math.max(0, Math.min(1, f));
    if (Math.abs(v - this.fade) < 1e-3) return;
    this.fade = v;
    this.material.opacity = v;
    this.material.alphaTest = Math.max(0.02, 0.42 * v);
    this.shadowProxy.visible = v > 0.5;
    for (const sprite of [this.badgeSprite, this.thoughtSprite, this.markerSprite]) {
      (sprite.material as THREE.SpriteMaterial).opacity = sprite === this.markerSprite ? 0.85 * v : v;
    }
  }

  getFade(): number {
    return this.fade;
  }

  setColorTint(color: THREE.Color): void {
    this.material.color.copy(color);
  }

  /** Squash & stretch multiplier, anchored at the feet (applied in update). */
  setSquash(sx: number, sy: number): void {
    this.squash = [sx, sy];
  }

  /** Audio-reactive lean (radians), applied in the sprite plane. */
  setSway(angle: number): void {
    this.swayAngle = angle;
  }

  /** Thought cloud / quiet marker / stress glow; cheap when nothing changes (canvases redraw on content change). */
  /**
   * Thought cloud / quiet marker / stress glow; cheap when nothing changes (canvases redraw on content change).
   * `pxScale` = sprite scale of one CSS pixel (thought + marker keep a fixed on-screen size like the HTML
   * speech bubbles, so they stay legible from the overview camera).
   */
  setInnerLife(state: InnerLifeVisual, dt: number, pxScale: number): void {
    // Follow the card's real top (sitting / standing crops differ), smoothed so clip switches don't jump
    const cardTop = this.spriteMesh.position.y + Math.abs(this.spriteMesh.scale.y) * 0.5;
    if (!Number.isFinite(this.headTop)) this.headTop = cardTop;
    else this.headTop += (cardTop - this.headTop) * Math.min(1, dt * 6);
    const headY = this.headTop - 0.02;
    const t = state.thought;
    if (Number.isFinite(pxScale) && pxScale > 0) {
      this.thoughtSprite.scale.set(THOUGHT_W * CANVAS_CSS_RATIO * pxScale, THOUGHT_H * CANVAS_CSS_RATIO * pxScale, 1);
      this.markerSprite.scale.set(MARKER_W * CANVAS_CSS_RATIO * pxScale, MARKER_H * CANVAS_CSS_RATIO * pxScale, 1);
    }

    if (t.mode === 'bubble' && t.text) {
      if (t.text !== this.lastThoughtText) {
        this.lastThoughtText = t.text;
        this.drawThought(t.text);
      }
      this.thoughtSprite.position.set(0, headY, 0);
      (this.thoughtSprite.material as THREE.SpriteMaterial).opacity = 0.96 * t.opacity * this.fade;
      this.thoughtSprite.visible = true;
    } else {
      this.thoughtSprite.visible = false;
    }

    const badge = t.mode === 'badge';
    const markerKey = `${state.quiet ? 'q' : ''}${badge ? 't' : ''}`;
    if (markerKey !== this.lastMarkerKey) {
      this.lastMarkerKey = markerKey;
      if (markerKey) this.drawMarker(state.quiet, badge);
    }
    this.markerSprite.visible = markerKey !== '';
    this.markerSprite.position.set(0, headY + 0.02, 0);

    if (state.stressGlow > 0) {
      this.stressPhase += dt * 2.2;
      const pulse = 0.82 + 0.18 * Math.sin(this.stressPhase);
      (this.stressSprite.material as THREE.MeshBasicMaterial).opacity = Math.min(0.9, 0.9 * state.stressGlow * pulse);
      const yaw = this.spriteMesh.rotation.y;
      this.stressSprite.rotation.set(0, yaw, 0);
      // Card forward for yaw is (sin, 0, cos): step back behind the body card
      this.stressSprite.position.set(-Math.sin(yaw) * 0.05, this.headTop - 0.3, -Math.cos(yaw) * 0.05);
      this.stressSprite.visible = true;
    } else {
      this.stressSprite.visible = false;
    }
  }

  /** Debug hook: what the inner-life sprites currently show */
  getInnerLifeDebug(): { thought: boolean; thoughtText: string; thoughtOpacity: number; marker: string; stress: number } {
    return {
      thought: this.thoughtSprite.visible,
      thoughtText: this.thoughtSprite.visible ? this.lastThoughtText : '',
      thoughtOpacity: (this.thoughtSprite.material as THREE.SpriteMaterial).opacity,
      marker: this.markerSprite.visible ? this.lastMarkerKey : '',
      stress: this.stressSprite.visible ? (this.stressSprite.material as THREE.MeshBasicMaterial).opacity : 0,
    };
  }

  private drawThought(text: string): void {
    const ctx = this.thoughtCtx;
    ctx.clearRect(0, 0, THOUGHT_W, THOUGHT_H);
    // Slightly smaller than the spoken bubble, softer colour
    const textFont = '22px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.font = textFont;
    const iconW = 30;
    const maxTextW = THOUGHT_W - 70 - iconW;
    const lines = wrapCanvasText(ctx, text, maxTextW, 3);
    const textW = Math.max(60, ...lines.map((l) => ctx.measureText(l).width));
    const lineH = 29;
    const x0 = 34;
    const x1 = Math.min(THOUGHT_W - 18, x0 + iconW + textW + 26);
    const y1 = THOUGHT_H - 48;
    const y0 = y1 - (lines.length * lineH + 14);

    // Thought trail: two small dashed bubbles leading down to the head
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.85)';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    const trail: Array<[number, number, number]> = [
      [20, THOUGHT_H - 10, 5],
      [30, THOUGHT_H - 26, 8],
    ];
    for (const [cx, cy, r] of trail) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    traceCloud(ctx, x0, y0, x1, y1);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
    ctx.fill();
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = this.accentColor;
    ctx.globalAlpha = 0.75;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '21px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText('💭', x0 + 8, y0 + 7 + lineH / 2);
    ctx.font = textFont;
    ctx.fillStyle = '#334155';
    lines.forEach((line, i) => {
      ctx.fillText(line, x0 + 8 + iconW, y0 + 7 + lineH * (i + 0.5));
    });
    this.thoughtTexture.needsUpdate = true;
  }

  private drawMarker(quiet: boolean, thoughtBadge: boolean): void {
    const ctx = this.markerCtx;
    ctx.clearRect(0, 0, MARKER_W, MARKER_H);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    // Right-aligned toward the head (the sprite's anchor is near its right edge)
    let right = MARKER_W - 6;
    if (thoughtBadge) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.8)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(right - 20, 29, 19, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '20px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
      ctx.fillStyle = '#334155';
      ctx.fillText('💭', right - 20, 30);
      right -= 46;
    }
    if (quiet) {
      ctx.font = '600 20px "Microsoft YaHei", sans-serif';
      const label = '🔕 安静中';
      const w = ctx.measureText(label).width + 20;
      ctx.fillStyle = 'rgba(100, 116, 139, 0.62)';
      ctx.beginPath();
      ctx.roundRect(right - w, 11, w, 36, 18);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, right - w / 2, 31);
    }
    this.markerTexture.needsUpdate = true;
  }

  getWorldBubblePosition(out: THREE.Vector3): THREE.Vector3 {
    this.group.getWorldPosition(out);
    out.y += this.bubbleY;
    return out;
  }

  /** Card size / ground line / centring for one action, at a constant metres-per-pixel for the resident. */
  private layoutFor(spec: SheetActionSpec | undefined, pads: CanvasPads = NO_PADS): PlaneLayout {
    const frameW = spec?.frameW || 320;
    const frameH = spec?.frameH || 180;
    const base =
      spec && spec.cropW && spec.cropH
        ? { cropX: spec.cropX ?? 0, cropY: spec.cropY ?? 0, cropW: spec.cropW, cropH: spec.cropH }
        : LEGACY_CROP;
    // Accessory headroom widens the sampled window beyond the frame's crop (blank pixels there)
    const crop = {
      cropX: base.cropX - pads.left,
      cropY: base.cropY - pads.top,
      cropW: base.cropW + pads.left + pads.right,
      cropH: base.cropH + pads.top,
    };
    const mpp = (this.worldHeight / frameH) * (spec?.scaleCorrection || 1);
    const footPx = (spec?.footBottomRatio ?? 0.94) * frameH;
    return {
      w: crop.cropW * mpp,
      h: crop.cropH * mpp,
      foot: Math.min(1, Math.max(0, (footPx - crop.cropY) / crop.cropH)),
      // Bodies are centred in their cells: shift the card so the cell centre sits on the anchor
      offsetX: (crop.cropX + crop.cropW / 2 - frameW / 2) * mpp,
    };
  }

  update(dt: number, camera: THREE.Camera, jumpOffsetY: number): void {
    this.clock.tick(dt);
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt / OUTFIT_FLASH_SEC);
      this.material.emissiveIntensity = 0.22 + 0.85 * this.flash;
    }

    // Strictly bounded 120ms paper flip: linear sweep from one side to the other
    if (this.currentFlipX !== this.targetFacing) {
      const step = (2 / FLIP_SEC) * dt;
      const diff = this.targetFacing - this.currentFlipX;
      this.currentFlipX = Math.abs(diff) <= step ? this.targetFacing : this.currentFlipX + Math.sign(diff) * step;
    }

    const shadowScale = Math.max(0.55, 1 - jumpOffsetY * 2.4);
    this.shadowMesh.scale.set(shadowScale, shadowScale, 1);
    // Real silhouette shadow now does the heavy lifting; the blob only grounds the feet
    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.14, 0.35 - jumpOffsetY * 1.2) * this.fade;

    this.live2d?.update(this.group.visible);
    if (!this.live2dActive) this.redrawFrame(); // the sprite canvas is not sampled while the Live2D texture is shown
    this.applyPlaneTransform(camera);
    this.redrawBadge();
  }

  /** Cylindrical Y-only billboard, crop-sized, feet pinned to the group origin. */
  private applyPlaneTransform(camera: THREE.Camera): void {
    const camPos = camera.position;
    const worldPos = this.group.position;
    const dx = camPos.x - worldPos.x;
    const dz = camPos.z - worldPos.z;
    const horizLen = Math.hypot(dx, dz) || 1;
    const fx = dx / horizLen;
    const fz = dz / horizLen;
    const yaw = Math.atan2(dx, dz);
    this.spriteMesh.rotation.set(0, yaw, this.swayAngle);

    const [jx, jy] = this.clock.jellyScale();
    const sx = this.squash[0] * jx;
    const sy = this.squash[1] * jy;
    const p = this.plane;
    const flip = this.currentFlipX;
    this.spriteMesh.scale.set(flip * sx * p.w, sy * p.h, 1);
    // Card right vector for yaw θ is (cos θ, 0, -sin θ); the centring offset mirrors with the flip
    const off = p.offsetX * sx * flip;
    this.spriteMesh.position.set(
      fx * CAMERA_BIAS + Math.cos(yaw) * off,
      p.h * sy * (p.foot - 0.5),
      fz * CAMERA_BIAS - Math.sin(yaw) * off,
    );
  }

  private redrawBadge(): void {
    const variantBadge = this.manifest?.variant?.badge || '';
    const key = `${variantBadge}|${this.prop}`;
    if (key === this.lastBadgeKey) return;
    this.lastBadgeKey = key;

    const propInfo: Record<string, { label: string; bg: string }> = {
      phone: { label: 'QQ 持机', bg: '#0891b2' },
      phone_hot: { label: '🔥 手机发烫', bg: '#dc2626' },
      pad: { label: '抖音平板', bg: '#db2777' },
      coffee: { label: '☕ 咖啡', bg: '#92400e' },
      snack: { label: '🍪 零食', bg: '#d97706' },
      broom: { label: '🧹 打扫', bg: '#16a34a' },
    };

    const p = this.prop !== 'none' ? propInfo[this.prop] : undefined;
    if (!variantBadge && !p) {
      this.badgeSprite.visible = false;
      return;
    }

    const ctx = this.badgeCtx;
    ctx.clearRect(0, 0, 160, 48);

    const pills: Array<{ text: string; bg: string }> = [];
    if (variantBadge) {
      pills.push({ text: variantBadge, bg: this.manifest?.variant?.accentColor || '#7c6ee6' });
    }
    if (p) {
      pills.push({ text: p.label, bg: p.bg });
    }

    ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
    const widths = pills.map((item) => Math.max(30, ctx.measureText(item.text).width + 18));
    const totalW = widths.reduce((a, b) => a + b, 0) + (pills.length - 1) * 6;
    let cursorX = (160 - totalW) / 2;

    pills.forEach((item, idx) => {
      const w = widths[idx];
      ctx.fillStyle = item.bg;
      ctx.beginPath();
      ctx.roundRect(cursorX, 10, w, 28, 14);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.text, cursorX + w / 2, 24);
      cursorX += w + 6;
    });

    this.badgeTexture.needsUpdate = true;
    this.badgeSprite.visible = true;
  }

  private redrawFrame(): void {
    const m = this.manifest;
    const wanted = m ? resolveClipFor(m.actions, this.action) : null;
    let activeAction: ActionClipName | null = wanted;
    let spec: SheetActionSpec | undefined = activeAction ? m?.actions[activeAction] : undefined;
    let img = spec ? this.sheetImages.get(spec.url) : undefined;
    if (!img && m) {
      if (wanted) void this.ensureImage(m, wanted);
      activeAction = 'idle';
      spec = m.actions.idle;
      img = spec ? this.sheetImages.get(spec.url) : undefined;
    }

    if (!spec || !img || !activeAction) {
      const fallbackKey = `vec:${this.pose}:${this.face}`;
      if (this.lastDrawnKey !== fallbackKey) {
        this.lastDrawnKey = fallbackKey;
        this.drawFallbackVector();
      }
      return;
    }

    const frameIdx = this.clock.frameIndex(spec.fps, spec.frames);
    // look to paint: the wanted one once this clip's parts sheet is in, else whatever was shown before
    let look = this.lookBroken ? null : this.look;
    let partsImg: HTMLImageElement | null = null;
    let lookReady = true;
    if (look) {
      this.painter ??= new LookPainter();
      partsImg = this.painter.partsImage(spec);
      if (!partsImg) {
        lookReady = this.painter.ready(spec);
        look = null;
      }
    }
    const key = `${activeAction}:${frameIdx}:${look ? this.lookId : ''}${lookReady ? '' : '~'}`;
    if (key === this.lastDrawnKey) return;
    this.lastDrawnKey = lookReady ? key : ''; // parts sheet still loading: retry every frame
    const shownLook = look ? this.lookId : null;
    if (lookReady && shownLook !== this.shownLookId) {
      this.shownLookId = shownLook;
      this.clock.pulse();
      this.flash = 1;
    }

    const cx = spec.cropW ? (spec.cropX ?? 0) : LEGACY_CROP.cropX;
    const cy = spec.cropH ? (spec.cropY ?? 0) : LEGACY_CROP.cropY;
    const cw = Math.min(CANVAS_W, spec.cropW || LEGACY_CROP.cropW);
    const ch = Math.min(CANVAS_H, spec.cropH || LEGACY_CROP.cropH);
    const col = frameIdx % spec.cols;
    const row = Math.floor(frameIdx / spec.cols);

    // Accessories worn on this clip (lying / umbrella clips and outfit-covered slots draw none)
    const head = spec.head;
    const hides = this.shownLookId ? getLook(this.residentId, this.shownLookId)?.hides : undefined;
    const slots = head ? visibleAccessorySlots(this.appearance, hides, spec.accessoryMode) : [];
    const defs = slots.map((sl) => getAccessory(this.appearance.accessories[sl])).filter((d): d is AccessoryDef => !!d);
    const layoutKey = `${spec.url}|${defs.map((d) => d.id).join(',')}`;
    if (layoutKey !== this.canvasLayoutKey) {
      this.canvasLayoutKey = layoutKey;
      this.pads = accessoryPads(spec, defs);
      this.drawnAccessories = defs.map((d) => d.id);
      const winW = cw + this.pads.left + this.pads.right;
      const winH = ch + this.pads.top;
      // Sample only the window: canvas row 0 is v = 1 with flipY
      this.texture.repeat.set(winW / CANVAS_W, winH / CANVAS_H);
      this.texture.offset.set(0, 1 - winH / CANVAS_H);
      this.plane = this.layoutFor(spec, this.pads);
    }

    const ctx = this.ctx;
    const ox = this.pads.left;
    const oy = this.pads.top;
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    const sx = col * spec.frameW + cx;
    const sy = row * spec.frameH + cy;
    let painted = false;
    if (look && partsImg && this.painter) {
      try {
        ctx.putImageData(this.painter.paint(img, partsImg, spec, sx, sy, cw, ch, look, m?.headWidthRef ?? 90, frameIdx), ox, oy);
        painted = true;
      } catch (e) {
        this.lookBroken = true;
        console.warn(`[avatar] ${this.residentId}: cannot read sprite pixels, looks disabled`, e);
      }
    }
    if (!painted) ctx.drawImage(img, sx, sy, cw, ch, ox, oy, cw, ch);
    const f = head ? Math.min(frameIdx, head.top.length - 1) : 0;
    if (head && defs.length && head.w[f] > 0) {
      for (const def of defs) {
        const ok = drawAccessory(ctx, def, head.cx[f] - cx + ox, head.top[f] - cy + oy, head.w[f], head.r[f] ?? 0);
        if (!ok) this.lastDrawnKey = ''; // PNG still loading: redraw next frame
      }
    }
    this.texture.needsUpdate = true;
  }

  private drawFallbackVector(): void {
    // Same window as layoutFor(undefined): the legacy centred 220x180 crop
    this.texture.repeat.set(LEGACY_CROP.cropW / CANVAS_W, LEGACY_CROP.cropH / CANVAS_H);
    this.texture.offset.set(LEGACY_CROP.cropX / CANVAS_W, 1 - LEGACY_CROP.cropH / CANVAS_H);
    this.plane = this.layoutFor(undefined);
    this.canvasLayoutKey = '';
    const ctx = this.ctx;
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.save();
    ctx.translate(LEGACY_CROP.cropX + LEGACY_CROP.cropW / 2, LEGACY_CROP.cropH / 2 + 6);
    ctx.fillStyle = this.accentColor;
    ctx.beginPath();
    ctx.roundRect(-22, -6, 44, 52, 14);
    ctx.fill();

    ctx.fillStyle = '#fde6d8';
    ctx.beginPath();
    ctx.arc(0, -32, 26, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = this.accentColor;
    ctx.beginPath();
    ctx.arc(0, -39, 27, Math.PI, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#1f2937';
    ctx.beginPath();
    ctx.arc(-9, -30, 3, 0, Math.PI * 2);
    ctx.arc(9, -30, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(this.displayName, 0, 66);
    ctx.restore();

    this.texture.needsUpdate = true;
  }

  dispose(): void {
    // first: puts the sprite texture back, so the shared Live2D target texture is never disposed here
    this.live2d?.dispose();
    this.live2d = null;
    this.spriteMesh.geometry.dispose();
    this.material.dispose();
    this.depthMaterial.dispose();
    this.shadowProxyMaterial.dispose();
    this.texture.dispose();
    this.badgeTexture.dispose();
    (this.badgeSprite.material as THREE.Material).dispose();
    this.thoughtTexture.dispose();
    (this.thoughtSprite.material as THREE.Material).dispose();
    this.markerTexture.dispose();
    (this.markerSprite.material as THREE.Material).dispose();
    this.stressSprite.geometry.dispose();
    (this.stressSprite.material as THREE.Material).dispose();
    this.shadowMesh.geometry.dispose();
    (this.shadowMesh.material as THREE.Material).dispose();
    this.hitMesh.geometry.dispose();
    (this.hitMesh.material as THREE.Material).dispose();
    this.ringMesh.geometry.dispose();
    (this.ringMesh.material as THREE.Material).dispose();
  }
}
