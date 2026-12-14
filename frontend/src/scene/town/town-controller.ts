import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { LearningNote, TownVenue } from '@/api/types';
import { assetUrl } from '@/utils/asset-url';
import { createCafeGreybox, createLibraryGreybox, createTemplateGreybox, createTownBaseGreybox } from './town-greybox';
import { extractTownObstacles } from './town-obstacles';
import type { ObstacleRect } from '../collision';
import { isLushGrassMaterial, makeLushGrassMaterial } from './lush-grass';
import {
  MODULE_TO_TEMPLATE,
  SLOT_MODULE_VENUE_ID,
  SLOT_MODULES,
  TEMPLATE_TO_MODULE,
  TOWN_MODULES,
  fitFocusPreset,
  resolveSlotOccupancy,
  type TownCameraPreset,
  type TownModuleKey,
  type TownSlotId,
  type TownSlotModuleKey,
  type TownTemplateKind,
} from './town-spec';

function isSlotModule(key: TownModuleKey): key is TownSlotModuleKey {
  return Object.prototype.hasOwnProperty.call(SLOT_MODULES, key);
}

/** `obj.visible` only covers the object itself; this is false as soon as any ancestor is hidden. */
export function visibleInTree(obj: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = obj; o; o = o.parent) if (!o.visible) return false;
  return true;
}

export interface TownHoverInfo {
  venueId: string;
  screenX: number;
  screenY: number;
}

function createSoftHaloTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 224, 150, 0.9)');
  grad.addColorStop(0.45, 'rgba(255, 198, 108, 0.36)');
  grad.addColorStop(1, 'rgba(255, 180, 90, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Boards (BOARD_library, BOARD_tpl_sign) carry a CanvasTexture (flipY = true), so the top of the board must have the
 * larger v. The v the GLB ships with depends on how the Blender exporter flipped it, so instead of flipping blindly
 * (which had the library chalkboard upside down) look at the geometry: if v does not grow with the world height, flip it.
 * Returns true when the UVs were flipped.
 */
export function orientBoardUv(mesh: THREE.Mesh): boolean {
  const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!uv || !pos || uv.count !== pos.count) return false;
  mesh.updateWorldMatrix(true, false);
  const p = new THREE.Vector3();
  let meanY = 0;
  let meanV = 0;
  const ys: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    ys.push(p.y);
    meanY += p.y;
    meanV += uv.getY(i);
  }
  meanY /= pos.count;
  meanV /= pos.count;
  let cov = 0;
  for (let i = 0; i < pos.count; i++) cov += (ys[i] - meanY) * (uv.getY(i) - meanV);
  if (cov >= 0) return false; // already upright (or a horizontal board: nothing to judge)
  const geo = mesh.geometry.clone();
  const flipped = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < flipped.count; i++) flipped.setY(i, 1 - flipped.getY(i));
  flipped.needsUpdate = true;
  mesh.geometry = geo;
  return true;
}

/**
 * Manages the modular Terrarium Block hillside town (6 GLB modules with greybox fallback),
 * L0/L1 Cutaway transparency fading, dynamic template palette tinting, lightweight warm additive
 * bloom halos, wet cobblestone specular reflection, gentle foliage sway, and dynamic boards.
 */
export class TownController {
  readonly root = new THREE.Group();
  readonly venueHitboxes: THREE.Mesh[] = [];
  readonly lamps: THREE.PointLight[] = [];
  readonly lampShades: THREE.Mesh[] = [];
  readonly waypoints = new Map<string, THREE.Object3D>();
  readonly props = new Map<string, THREE.Object3D>();
  readonly npcAnchors = new Map<string, THREE.Object3D>();
  boardLibrary: THREE.Mesh | null = null;

  private moduleRoots = new Map<TownModuleKey, THREE.Object3D>();
  private cutawayShells = new Map<string, THREE.Mesh[]>();
  private shellOpacity = new Map<string, number>();
  private cobbleMeshes: THREE.Mesh[] = [];
  private foliageNodes: Array<{ obj: THREE.Object3D; baseRotZ: number; phase: number }> = [];
  private windowGlows: THREE.Mesh[] = [];
  private haloSprites: THREE.Sprite[] = [];
  private haloTexture: THREE.CanvasTexture | null = null;
  private hoverRing: THREE.Mesh;
  private hoveredVenueId: string | null = null;
  private activeCutawayVenue: string | null = null;
  private time = 0;

  private libCanvas: HTMLCanvasElement | null = null;
  private libTex: THREE.CanvasTexture | null = null;
  private lastLibSig = '';
  private tplSignMeshes = new Map<TownModuleKey, THREE.Mesh>();
  private tplSignTex = new Map<TownModuleKey, { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture }>();
  /** Stone pad + sign of each reserved slot (SLOT_<id>_pad / _sign): shown while no module stands on the slot. */
  private slotNodes = new Map<string, THREE.Object3D[]>();
  /** Default slot buildings whose GLB loaded (a fallback leaves the slot's pad + sign visible instead). */
  private loadedSlotModules = new Set<TownSlotModuleKey>();
  private templateOccupancySig = '';
  private newsstandAlertShade: THREE.Mesh | null = null;
  private newsstandAlertLight: THREE.PointLight | null = null;
  /** Generated HIT_VENUE_* box of each dynamic template (its venue id follows the approved venue using it). */
  private templateHitboxes = new Map<TownTemplateKind, THREE.Mesh>();
  /** One lush copy per source grass material (the GLB shares a material across meshes; keep it shared). */
  private lushGrassCache = new Map<THREE.Material, THREE.Material>();
  /** Shared wet-cobble copy per source material (see normalizeModule) */
  private cobbleMaterialCache = new Map<THREE.Material, THREE.Material>();

  constructor() {
    this.root.name = 'TERRARIUM_TOWN_ROOT';
    this.haloTexture = createSoftHaloTexture();

    // Subtle ground highlight outline for L0 hover feedback
    const ringGeo = new THREE.RingGeometry(0.92, 1.0, 4);
    ringGeo.rotateX(-Math.PI / 2);
    ringGeo.rotateY(Math.PI / 4);
    this.hoverRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.hoverRing.name = 'TOWN_hover_ring';
    this.hoverRing.visible = false;
    this.root.add(this.hoverRing);
  }

  async load(): Promise<void> {
    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath(assetUrl('/draco/'));
    loader.setDRACOLoader(draco);

    const entries = Object.values(TOWN_MODULES);
    const results = await Promise.all(
      entries.map(async (spec) => {
        const glb = await this.tryLoadModule(loader, spec.glbPath);
        if (glb) {
          const group = new THREE.Group();
          group.name = `MOD_${spec.module}`;
          group.position.set(...spec.position);
          group.add(glb);
          this.normalizeModule(group, spec.module, true);
          if (isSlotModule(spec.module)) this.loadedSlotModules.add(spec.module);
          return { key: spec.module, obj: group };
        }
        const fallback = this.buildFallback(spec.module);
        this.normalizeModule(fallback, spec.module, false);
        return { key: spec.module, obj: fallback };
      }),
    );
    draco.dispose();

    for (const { key, obj } of results) {
      this.moduleRoots.set(key, obj);
      this.root.add(obj);
      this.ensureModuleHitbox(obj, key);
      this.indexModule(obj, key);
    }
    // No dynamic venue yet: template modules stay hidden, each slot shows its default building (or its pad + sign)
    this.applyTemplateOccupancy({ outdoor_park: false, cozy_shop: false, quiet_corner: false });
    this.root.updateMatrixWorld(true);
    this.setupDynamicBoards();
    this.createBloomHalos();
  }

  private async tryLoadModule(loader: GLTFLoader, glbPath: string): Promise<THREE.Object3D | null> {
    try {
      const url = assetUrl(glbPath);
      const isFile = typeof location !== 'undefined' && location.protocol === 'file:';
      if (!isFile) {
        const resp = await fetch(url, { method: 'HEAD' });
        const ct = resp.headers.get('content-type') || '';
        if (!resp.ok || ct.includes('text/html')) return null;
      }
      const gltf = await loader.loadAsync(url);
      return gltf.scene;
    } catch {
      return null;
    }
  }

  private buildFallback(key: TownModuleKey): THREE.Object3D {
    if (key === 'town_base') return createTownBaseGreybox();
    if (key === 'venue_cafe') return createCafeGreybox();
    if (key === 'venue_library') return createLibraryGreybox();
    if (key === 'venue_store') {
      const g = new THREE.Group();
      g.name = 'VENUE_convenience_store_fallback';
      return g;
    }
    if (isSlotModule(key)) {
      // No GLB: stand nothing on the slot, its pad + sign stay visible (resolveSlotOccupancy)
      const g = new THREE.Group();
      g.name = `SLOT_MODULE_${key}_fallback`;
      return g;
    }
    if (key === 'tpl_outdoor_park') return createTemplateGreybox('outdoor_park');
    if (key === 'tpl_cozy_shop') return createTemplateGreybox('cozy_shop');
    return createTemplateGreybox('quiet_corner');
  }

  private normalizeModule(node: THREE.Object3D, key: TownModuleKey, fromGlb: boolean): void {
    node.traverse((obj) => {
      const name = obj.name || '';
      if (obj instanceof THREE.Mesh) {
        if (name.startsWith('HIT_VENUE_')) {
          obj.material = new THREE.MeshBasicMaterial({ visible: false });
          obj.userData.venueId ??= name.slice('HIT_VENUE_'.length);
          obj.castShadow = false;
          obj.receiveShadow = false;
          return;
        }
        if (!Array.isArray(obj.material) && isLushGrassMaterial(obj.material)) {
          let lush = this.lushGrassCache.get(obj.material);
          if (!lush) {
            lush = makeLushGrassMaterial(obj.material);
            this.lushGrassCache.set(obj.material, lush);
          }
          obj.material = lush;
        }
        const isCutaway = name.startsWith('ROOF_') || name.startsWith('WALL_FRONT_') || this.cutawayGlowVenue(name) !== null;
        if (name.startsWith('ROAD_cobble_') && !Array.isArray(obj.material)) {
          // Wetness drives every cobble the same way: one copy per source material (not per mesh) keeps them
          // batchable (48 meshes -> one draw per pass) while staying apart from other users of the GLB material
          const source = obj.material as THREE.Material;
          let wet = this.cobbleMaterialCache.get(source);
          if (!wet) {
            wet = source.clone();
            wet.userData.wetCobble = true; // mutated at runtime: StaticBatcher must not merge it with look-alikes
            this.cobbleMaterialCache.set(source, wet);
          }
          obj.material = wet;
        } else if (isCutaway || name.startsWith('LAMP_SHADE_') || name.startsWith('WINDOW_GLOW_') || name.startsWith('BOARD_')) {
          obj.material = (obj.material as THREE.Material).clone();
        }
        if (isCutaway) {
          const m = obj.material as THREE.MeshStandardMaterial;
          m.transparent = true;
          m.opacity = 1;
        }
        if (fromGlb && name.startsWith('BOARD_')) {
          orientBoardUv(obj);
        }
        obj.castShadow = !name.startsWith('ROOF_') && !name.startsWith('HIT_VENUE_');
        obj.receiveShadow = !name.startsWith('ROOF_') && !name.startsWith('HIT_VENUE_');
        if (key.startsWith('tpl_') && obj.material instanceof THREE.MeshStandardMaterial) {
          // Ensure each template keeps its own tintable materials
          if (obj.material.name.startsWith('MAT_TINT_')) {
            const nameKeep = obj.material.name;
            obj.material = obj.material.clone();
            obj.material.name = nameKeep;
          }
        }
      } else if (obj instanceof THREE.PointLight) {
        obj.distance = Number(obj.userData.three_distance ?? 6.0);
        obj.decay = Number(obj.userData.three_decay ?? 1.6);
        obj.intensity = 0;
        obj.castShadow = false;
      }
    });
  }

  /**
   * The hand-placed venues (cafe / library / store, and the apartment / front yard / signpost in town_base) ship a
   * HIT_VENUE_<id> box from Blender; the default slot buildings and the dynamic templates do not, which is why they
   * could not be clicked. Give them the same kind of box, fitted to the module's mesh bounds, so they go through the
   * exact same L0 hover -> click -> store.enterVenue -> camera_focus path. The box is a child of the module root, so
   * it is hidden with it (pickableVenueHitboxes skips hidden ones).
   */
  private ensureModuleHitbox(root: THREE.Object3D, key: TownModuleKey): void {
    const template = MODULE_TO_TEMPLATE[key];
    const venueId = isSlotModule(key) ? SLOT_MODULE_VENUE_ID[key] : template ? '' : null;
    if (venueId === null) return;
    let hasOwn = false;
    root.traverse((o) => {
      if (o.name.startsWith('HIT_VENUE_')) hasOwn = true;
    });
    if (hasOwn) return;

    root.updateMatrixWorld(true);
    const bounds = new THREE.Box3();
    const meshBox = new THREE.Box3();
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.geometry) return;
      if (o.name.startsWith('SLOT_') || o.name.startsWith('WP_')) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      meshBox.copy(o.geometry.boundingBox!).applyMatrix4(o.matrixWorld);
      bounds.union(meshBox);
    });
    // A missing GLB leaves an empty fallback group: nothing stands on the slot, so nothing to click
    if (bounds.isEmpty()) return;
    bounds.expandByScalar(0.12);
    if (bounds.max.y - bounds.min.y < 1.2) bounds.max.y = bounds.min.y + 1.2;

    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const hit = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), new THREE.MeshBasicMaterial({ visible: false }));
    hit.name = `HIT_VENUE_${venueId || `tpl_${template}`}`;
    hit.position.copy(root.worldToLocal(center));
    hit.castShadow = false;
    hit.receiveShadow = false;
    hit.userData.venueId = venueId;
    hit.userData.generated = true;
    hit.userData.moduleKey = key;
    root.add(hit);
    if (template) this.templateHitboxes.set(template, hit);
  }

  /**
   * Venue hitboxes a raycast may hit right now. Raycasts ignore `.visible`, so a hidden module (a template no venue
   * uses, or the default building a template replaced) would otherwise swallow clicks meant for what stands there.
   */
  pickableVenueHitboxes(): THREE.Mesh[] {
    return this.venueHitboxes.filter((h) => !!h.userData.venueId && visibleInTree(h));
  }

  /** The visible hitbox of a venue (falls back to a hidden one, e.g. for a preset requested before a sync). */
  private hitboxFor(venueId: string): THREE.Mesh | undefined {
    let fallback: THREE.Mesh | undefined;
    for (const h of this.venueHitboxes) {
      if (h.userData.venueId !== venueId) continue;
      if (visibleInTree(h)) return h;
      fallback ??= h;
    }
    return fallback;
  }

  /**
   * L1 camera preset fitted to a venue's hitbox, for venues without a hand-tuned TOWN_CAMERA_PRESETS entry
   * (the default slot buildings and the v2.8 work sites on them). Null for an unknown venue.
   */
  getFocusPreset(venueId: string): TownCameraPreset | null {
    const hit = this.hitboxFor(venueId);
    if (!hit) return null;
    hit.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(hit);
    return fitFocusPreset([box.min.x, box.min.y, box.min.z], [box.max.x, box.max.y, box.max.z]);
  }

  private indexModule(node: THREE.Object3D, key: TownModuleKey): void {
    node.traverse((obj) => {
      const name = obj.name || '';
      if (name.startsWith('HIT_VENUE_') && obj instanceof THREE.Mesh) {
        this.venueHitboxes.push(obj);
      } else if ((name.startsWith('ROOF_') || name.startsWith('WALL_FRONT_')) && obj instanceof THREE.Mesh) {
        const venueId = this.venueIdFromShellName(name);
        if (venueId) {
          const arr = this.cutawayShells.get(venueId) || [];
          arr.push(obj);
          this.cutawayShells.set(venueId, arr);
          if (!this.shellOpacity.has(venueId)) this.shellOpacity.set(venueId, 1);
        }
      } else if (name.startsWith('WP_')) {
        this.waypoints.set(this.templateWaypointAlias(name, key), obj);
      } else if (/^SLOT_[a-z0-9]+_(pad|sign)/.test(name)) {
        const id = name.split('_')[1];
        const arr = this.slotNodes.get(id) || [];
        arr.push(obj);
        this.slotNodes.set(id, arr);
      } else if (name.startsWith('PROP_')) {
        const propKey = String(obj.userData.propKey || name.slice('PROP_'.length));
        if (!this.props.has(propKey)) this.props.set(propKey, obj);
      } else if (name.startsWith('NPC_')) {
        const npcId = String(obj.userData.npcId || name.slice('NPC_'.length));
        this.npcAnchors.set(npcId, obj);
      } else if (name === 'BOARD_library' && obj instanceof THREE.Mesh) {
        this.boardLibrary = obj;
      } else if (name === 'BOARD_tpl_sign' && obj instanceof THREE.Mesh) {
        this.tplSignMeshes.set(key, obj);
      } else if (name.startsWith('LIGHT_lamp_') && obj instanceof THREE.PointLight) {
        if (name === 'LIGHT_lamp_newsstand_alert') this.newsstandAlertLight = obj;
        else this.lamps.push(obj);
      } else if (name.startsWith('LAMP_SHADE_') && obj instanceof THREE.Mesh) {
        if (name === 'LAMP_SHADE_newsstand_alert') this.newsstandAlertShade = obj;
        else this.lampShades.push(obj);
      } else if (name.startsWith('WINDOW_GLOW_') && obj instanceof THREE.Mesh) {
        this.windowGlows.push(obj);
        // Shopfront glass set into a cutaway (S/E) wall must fade together with that wall, otherwise a lit slab
        // keeps standing in front of the interior after entering L1.
        const glowVenue = this.cutawayGlowVenue(name);
        if (glowVenue) {
          const arr = this.cutawayShells.get(glowVenue) || [];
          arr.push(obj);
          this.cutawayShells.set(glowVenue, arr);
          if (!this.shellOpacity.has(glowVenue)) this.shellOpacity.set(glowVenue, 1);
        }
      } else if (name.startsWith('ROAD_cobble_') && obj instanceof THREE.Mesh) {
        this.cobbleMeshes.push(obj);
      } else if (name.startsWith('FOLIAGE_')) {
        this.foliageNodes.push({ obj, baseRotZ: obj.rotation.z, phase: (obj.position.x + obj.position.z) * 0.7 });
      }
    });
  }

  /**
   * The three dynamic template GLBs all name their waypoints WP_tpl_entry / WP_tpl_spot_1 / WP_tpl_spot_2; the nav graph
   * is keyed by name, so each template's points are renamed to the per-template ids town-spec.ts uses.
   */
  private templateWaypointAlias(name: string, key: TownModuleKey): string {
    const kind = MODULE_TO_TEMPLATE[key];
    if (!kind) return name;
    if (name === 'WP_tpl_entry') return `WP_TOWN_tpl_${kind}_door`;
    if (name === 'WP_tpl_spot_1') return `WP_tpl_${kind}_1`;
    if (name === 'WP_tpl_spot_2') return `WP_tpl_${kind}_2`;
    return name;
  }

  /**
   * Each dynamic template stands on a reserved slot (TEMPLATE_SLOT_DEFAULT). While no approved venue uses a template
   * its module is hidden and the slot shows its default building (SLOT_MODULES), or its pad + sign when it has none;
   * once a venue exists the template takes the slot and the default building is hidden.
   */
  syncTemplateSlots(venues: ReadonlyArray<{ venue_id?: string; scene_template?: string; status?: string }>): boolean {
    const occupied: Record<TownTemplateKind, boolean> = { outdoor_park: false, cozy_shop: false, quiet_corner: false };
    const venueOf: Partial<Record<TownTemplateKind, string>> = {};
    for (const v of venues) {
      const kind = v.scene_template as TownTemplateKind | undefined;
      if (!kind || !Object.prototype.hasOwnProperty.call(occupied, kind)) continue;
      // pending / rejected / locked venues are not part of the town yet: their slot stays a reserved pad
      if (v.status === 'pending' || v.status === 'rejected' || v.status === 'locked') continue;
      occupied[kind] = true;
      venueOf[kind] ??= v.venue_id;
    }
    // A template's box answers to the venue that uses it: clicking it enters that venue (L1_DYNAMIC_TEMPLATE)
    for (const [kind, hit] of this.templateHitboxes) hit.userData.venueId = venueOf[kind] ?? '';
    const sig = `${+occupied.outdoor_park}${+occupied.cozy_shop}${+occupied.quiet_corner}`;
    if (sig === this.templateOccupancySig) return false;
    this.applyTemplateOccupancy(occupied);
    return true;
  }

  /**
   * Returns 2.5D collision obstacle boxes for all currently active (visible) town modules.
   * Cutaway walls that are faded out visually during L1 inspection still remain solid for collision.
   */
  getCollisionObstacles(): ObstacleRect[] {
    const alwaysSolid = new Set<THREE.Object3D>();
    for (const meshes of this.cutawayShells.values()) {
      for (const m of meshes) alwaysSolid.add(m);
    }
    return extractTownObstacles(this.root, { alwaysSolidMeshes: alwaysSolid });
  }

  private applyTemplateOccupancy(occupied: Record<TownTemplateKind, boolean>): void {
    this.templateOccupancySig = `${+occupied.outdoor_park}${+occupied.cozy_shop}${+occupied.quiet_corner}`;
    const state = resolveSlotOccupancy(occupied, this.loadedSlotModules);
    for (const kind of Object.keys(state.templates) as TownTemplateKind[]) {
      const root = this.moduleRoots.get(TEMPLATE_TO_MODULE[kind]);
      if (root) root.visible = state.templates[kind];
    }
    for (const [key, visible] of Object.entries(state.modules) as Array<[TownSlotModuleKey, boolean]>) {
      const root = this.moduleRoots.get(key);
      if (root) root.visible = visible;
    }
    for (const [id, visible] of Object.entries(state.pads) as Array<[TownSlotId, boolean]>) {
      for (const node of this.slotNodes.get(id) ?? []) node.visible = visible;
    }
  }

  /** WINDOW_GLOW_* panes that sit inside a cutaway wall and must fade with that venue's shell. */
  private cutawayGlowVenue(name: string): string | null {
    if (name === 'WINDOW_GLOW_cafe_rain') return 'cafe_corner';
    if (name === 'WINDOW_GLOW_lib_front') return 'community_library';
    if (
      name === 'WINDOW_GLOW_store_front' ||
      name === 'WINDOW_GLOW_store_sign' ||
      name === 'WINDOW_GLOW_store_door'
    ) {
      return 'convenience_store';
    }
    return null;
  }

  private venueIdFromShellName(name: string): string | null {
    if (name.includes('cafe_corner')) return 'cafe_corner';
    if (name.includes('community_library')) return 'community_library';
    if (name.includes('convenience_store')) return 'convenience_store';
    return null;
  }

  private setupDynamicBoards(): void {
    if (this.boardLibrary && typeof document !== 'undefined') {
      this.libCanvas = document.createElement('canvas');
      this.libCanvas.width = 512;
      this.libCanvas.height = 288;
      this.libTex = new THREE.CanvasTexture(this.libCanvas);
      this.libTex.colorSpace = THREE.SRGBColorSpace;
      this.boardLibrary.material = new THREE.MeshStandardMaterial({ map: this.libTex, roughness: 0.75 });
      this.updateLibraryBoard([]);
    }
    for (const [key, mesh] of this.tplSignMeshes.entries()) {
      if (typeof document === 'undefined') continue;
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 200;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      mesh.material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78 });
      this.tplSignTex.set(key, { canvas, tex });
    }
  }

  /** Lightweight warm additive glow sprites placed on street lamps & glowing windows (zero EffectComposer overhead). */
  private createBloomHalos(): void {
    if (!this.haloTexture) return;
    const addHalo = (target: THREE.Object3D, scale: number) => {
      const mat = new THREE.SpriteMaterial({
        map: this.haloTexture,
        color: 0xffd28a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      const wp = new THREE.Vector3();
      target.getWorldPosition(wp);
      sp.position.copy(wp);
      sp.scale.set(scale, scale, 1);
      sp.userData.baseScale = scale;
      sp.userData.sourceObj = target;
      this.root.add(sp);
      this.haloSprites.push(sp);
    };
    for (const shade of this.lampShades) addHalo(shade, 1.35);
    for (const win of this.windowGlows) addHalo(win, 2.2);
  }

  setHoveredVenue(venueId: string | null): void {
    this.hoveredVenueId = venueId;
    if (!venueId) {
      this.hoverRing.visible = false;
      return;
    }
    const hit = this.hitboxFor(venueId);
    if (!hit) {
      this.hoverRing.visible = false;
      return;
    }
    const box = new THREE.Box3().setFromObject(hit);
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    this.hoverRing.position.set(c.x, box.min.y + 0.08, c.z);
    this.hoverRing.scale.set(s.x * 0.72, 1, s.z * 0.72);
    this.hoverRing.visible = true;
  }

  getHoveredVenue(): string | null {
    return this.hoveredVenueId;
  }

  setActiveCutaway(venueId: string | null): void {
    this.activeCutawayVenue = venueId;
  }

  /** Dynamically recolor a template module (`outdoor_park` / `cozy_shop` / `quiet_corner`) & repaint its sign. */
  applyDynamicVenue(venue: TownVenue): void {
    const tpl = String(venue.scene_template || 'outdoor_park');
    const modKey = TEMPLATE_TO_MODULE[tpl] || 'tpl_outdoor_park';
    const root = this.moduleRoots.get(modKey);
    const palette = venue.theme_palette || {};
    if (root) {
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || !(obj.material instanceof THREE.MeshStandardMaterial)) return;
        const mn = obj.material.name;
        if (mn === 'MAT_TINT_primary' && palette.primary) obj.material.color.set(palette.primary);
        else if (mn === 'MAT_TINT_accent' && palette.accent) obj.material.color.set(palette.accent);
        else if (mn === 'MAT_TINT_trim' && palette.trim) obj.material.color.set(palette.trim);
      });
    }
    const sign = this.tplSignTex.get(modKey);
    if (sign) {
      const ctx = sign.canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#fbf6ec';
        ctx.fillRect(0, 0, 512, 200);
        ctx.strokeStyle = palette.primary || '#8d6e53';
        ctx.lineWidth = 10;
        ctx.strokeRect(8, 8, 496, 184);
        ctx.fillStyle = '#1e293b';
        ctx.font = 'bold 42px "Microsoft YaHei", sans-serif';
        ctx.fillText(venue.name.slice(0, 11), 28, 86);
        ctx.fillStyle = '#475569';
        ctx.font = '22px "Microsoft YaHei", sans-serif';
        ctx.fillText((venue.description || '探索发现的小镇新去处').slice(0, 22), 28, 146);
        sign.tex.needsUpdate = true;
      }
    }
  }

  updateLibraryBoard(notes: LearningNote[]): void {
    if (!this.libCanvas || !this.libTex) return;
    const sig = notes.slice(0, 4).map((n) => `${n.note_id}:${n.title}`).join('|');
    // No notes yet is a state too ('empty'): comparing the raw '' redrew + re-uploaded the canvas every frame
    const key = sig || 'empty';
    if (key === this.lastLibSig) return;
    this.lastLibSig = key;
    const ctx = this.libCanvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#20362e';
    ctx.fillRect(0, 0, 512, 288);
    ctx.strokeStyle = '#c8a27a';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 504, 280);
    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 24px "Microsoft YaHei", sans-serif';
    ctx.fillText('社区图书馆 · 今日热榜与学习笔记', 24, 44);
    ctx.fillStyle = '#e2f2eb';
    ctx.font = '18px "Microsoft YaHei", sans-serif';
    const items = notes.length
      ? notes.slice(0, 4).map((n, i) => `${i + 1}. ${n.title || n.topic || '学习摘录'}`)
      : ['1. 今日热榜同步中…', '2. 点击黑板查看 RSS 摘要与笔记'];
    items.forEach((line, i) => {
      ctx.fillText(line.slice(0, 25), 26, 94 + i * 44);
    });
    this.libTex.needsUpdate = true;
  }

  getPropWorldPos(propKey: string): THREE.Vector3 | null {
    const obj = this.props.get(propKey);
    if (!obj) return null;
    const v = new THREE.Vector3();
    obj.getWorldPosition(v);
    return v;
  }

  getVenueAnchorPos(venueId: string): THREE.Vector3 | null {
    const hit = this.hitboxFor(venueId);
    if (!hit) return null;
    const box = new THREE.Box3().setFromObject(hit);
    return new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.35, (box.min.z + box.max.z) / 2);
  }

  update(
    dt: number,
    opts: {
      nightFactor: number;
      wetness: number;
      bloomAllowed: boolean;
      hasFreshFeedAlert: boolean;
    },
  ): void {
    this.time += dt;

    // 1. Smooth 300ms Cutaway shell fade (ROOF_* & WALL_FRONT_*_s/_e)
    for (const [venueId, meshes] of this.cutawayShells.entries()) {
      const target = this.activeCutawayVenue === venueId ? 0 : 1;
      const cur = this.shellOpacity.get(venueId) ?? 1;
      const next = cur + (target - cur) * Math.min(1, dt * 11);
      this.shellOpacity.set(venueId, next);
      for (const m of meshes) {
        const mat = m.material as THREE.MeshStandardMaterial;
        mat.opacity = next;
        mat.depthWrite = next > 0.85;
        m.visible = next > 0.03;
      }
    }

    // 2. Wet cobblestone specular reflection (lower roughness & boost envMapIntensity in rain)
    const targetRough = 0.86 - 0.62 * opts.wetness;
    const targetEnv = 1.0 + 1.4 * opts.wetness;
    for (const road of this.cobbleMeshes) {
      const mat = road.material as THREE.MeshStandardMaterial;
      if (mat && 'roughness' in mat) {
        mat.roughness = targetRough;
        mat.envMapIntensity = targetEnv;
      }
    }

    // 3. Warm window glow & lightweight additive bloom halos
    const haloAlpha = opts.bloomAllowed ? Math.max(0.06, opts.nightFactor * 0.52) : 0;
    for (const win of this.windowGlows) {
      const mat = win.material as THREE.MeshStandardMaterial;
      if (mat && 'emissiveIntensity' in mat) {
        mat.emissiveIntensity = 0.15 + opts.nightFactor * 1.1;
      }
    }
    for (const sp of this.haloSprites) {
      const src = sp.userData.sourceObj as THREE.Object3D | undefined;
      // the halo lives on the town root: follow the whole ancestor chain, or a hidden module (template not in use,
      // default building replaced by a template) leaves its lamp halos floating in the night sky
      sp.visible = haloAlpha > 0.02 && (!src || visibleInTree(src));
      (sp.material as THREE.SpriteMaterial).opacity = haloAlpha;
    }

    // 4. Gentle foliage wind sway
    for (const f of this.foliageNodes) {
      f.obj.rotation.z = f.baseRotZ + Math.sin(this.time * 1.6 + f.phase) * 0.026;
    }

    // 5. Library newsstand RSS alert beacon pulse
    const pulse = opts.hasFreshFeedAlert ? 0.65 + 0.55 * Math.sin(this.time * 4.2) : 0.08;
    if (this.newsstandAlertShade) {
      const m = this.newsstandAlertShade.material as THREE.MeshStandardMaterial;
      if (m && 'emissiveIntensity' in m) m.emissiveIntensity = pulse;
    }
    if (this.newsstandAlertLight) {
      this.newsstandAlertLight.intensity = opts.hasFreshFeedAlert ? pulse * 1.4 : 0;
    }

    // 6. Subtle pulse on hover ring
    if (this.hoverRing.visible) {
      (this.hoverRing.material as THREE.MeshBasicMaterial).opacity = 0.5 + 0.25 * Math.sin(this.time * 4.5);
    }
  }

  dispose(): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    for (const modRoot of this.moduleRoots.values()) {
      modRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj.geometry && !disposedGeos.has(obj.geometry)) {
            disposedGeos.add(obj.geometry);
            obj.geometry.dispose();
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && !disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        }
      });
    }
    for (const sp of this.haloSprites) {
      (sp.material as THREE.SpriteMaterial).dispose();
    }
    this.haloSprites.length = 0;
    this.moduleRoots.clear();
    this.slotNodes.clear();
    this.loadedSlotModules.clear();
    this.templateHitboxes.clear();
    this.lushGrassCache.clear();
    this.cobbleMaterialCache.clear();
    this.templateOccupancySig = '';
    this.haloTexture?.dispose();
    this.libTex?.dispose();
    for (const { tex } of this.tplSignTex.values()) tex.dispose();
    this.tplSignTex.clear();
    this.hoverRing.geometry.dispose();
    (this.hoverRing.material as THREE.Material).dispose();
    this.root.removeFromParent();
  }
}
