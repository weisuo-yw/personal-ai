import * as THREE from 'three';
import { Live2DChibiBinding } from '@/live2d/chibi-binding';
import { assetUrl } from '@/utils/asset-url';
import { OUTDOOR_SEPARATION, type SeparationAgent } from '../collision';

export interface NpcProjection {
  npcId: string;
  name: string;
  venueId: string;
  screenX: number;
  screenY: number;
  visible: boolean;
}

interface NpcInstance {
  npcId: string;
  name: string;
  venueId: string;
  group: THREE.Group;
  plane: THREE.Mesh;
  shadow: THREE.Mesh;
  baseY: number;
  talkUntil: number;
  phase: number;
  /** Optional Live2D chibi texture mode (avatar mode `live2d_chibi`); null-safe: sprite stays when unavailable */
  live2d: Live2DChibiBinding | null;
}

/**
 * Renders town NPCs (starting with ZipZipPipe's Qwen "千问大小姐" cafe barista `barista_01`)
 * as 2D Billboard sprites matching the 4 AI residents' art scale and GTAO overlay layering.
 * Falls back cleanly to a hand-painted procedural chibi Qwen canvas card until the WebP art loads.
 */
export class NpcController {
  readonly group = new THREE.Group();
  private instances = new Map<string, NpcInstance>();

  constructor() {
    this.group.name = 'TOWN_NPCS';
  }

  mountFromAnchors(anchors: Map<string, THREE.Object3D>): void {
    const baristaAnchor = anchors.get('barista_01');
    if (baristaAnchor && !this.instances.has('barista_01')) {
      const pos = new THREE.Vector3();
      baristaAnchor.getWorldPosition(pos);
      this.spawnNpc('barista_01', '千问咖啡师', 'cafe_corner', pos, '/assets/npcs/barista_01/sprite.webp');
    }
  }

  private spawnNpc(npcId: string, name: string, venueId: string, pos: THREE.Vector3, spritePath: string): void {
    const g = new THREE.Group();
    g.name = `NPC_SPRITE_${npcId}`;
    g.position.copy(pos);

    const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (canvas) {
      canvas.width = 256;
      canvas.height = 320;
      this.paintFallbackQwen(canvas);
    }
    const tex = canvas ? new THREE.CanvasTexture(canvas) : null;
    if (tex) tex.colorSpace = THREE.SRGBColorSpace;

    // Load generated/custom ZipZipPipe Qwen Q-chibi sprite if shipped in public/assets/npcs/barista_01/
    if (typeof Image !== 'undefined' && canvas && tex) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const scale = Math.min(canvas.width / img.width, canvas.height / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (canvas.width - w) / 2, canvas.height - h, w, h);
        tex.needsUpdate = true;
      };
      img.src = assetUrl(spritePath);
    }

    const mat = new THREE.MeshBasicMaterial({
      ...(tex ? { map: tex } : { color: 0x6b7fd7 }),
      transparent: true,
      alphaTest: 0.08,
      side: THREE.DoubleSide,
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.44), mat);
    plane.position.y = 0.72;
    plane.userData.npcId = npcId;
    plane.userData.venueId = venueId;
    g.add(plane);

    // Subtle ground contact disc
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.32, 16),
      new THREE.MeshBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.22, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.015;
    g.add(shadow);

    this.group.add(g);
    // The barista NPC is Qwen: its Live2D chibi (if ready + enabled) replaces the sprite map, never the plane
    const live2d = new Live2DChibiBinding(npcId, mat, undefined, { aspect: 1.15 / 1.44 });
    this.instances.set(npcId, { npcId, name, venueId, group: g, plane, shadow, baseY: pos.y, talkUntil: 0, phase: 0, live2d });
  }

  /** Clean Q-version Qwen "千问大小姐" fallback (blue-violet hair + braid + porcelain hat + dress + barista apron). */
  private paintFallbackQwen(canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 256, 320);
    // Back blue-violet hair
    ctx.fillStyle = '#3d3a78';
    ctx.beginPath();
    ctx.ellipse(128, 128, 66, 76, 0, 0, Math.PI * 2);
    ctx.fill();
    // Chinese white dress + navy sash + caramel barista apron
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.roundRect(78, 174, 100, 118, 22);
    ctx.fill();
    ctx.fillStyle = '#263a73';
    ctx.fillRect(78, 206, 100, 22);
    ctx.fillStyle = '#b97848';
    ctx.beginPath();
    ctx.roundRect(92, 214, 72, 74, 10);
    ctx.fill();
    // Head & face
    ctx.fillStyle = '#ffeedd';
    ctx.beginPath();
    ctx.arc(128, 116, 48, 0, Math.PI * 2);
    ctx.fill();
    // Bangs + right shoulder thick braid
    ctx.fillStyle = '#47438c';
    ctx.beginPath();
    ctx.arc(128, 102, 50, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(156, 130, 24, 96, 12);
    ctx.fill();
    // Tilted blue-and-white porcelain mini hat on left side
    ctx.save();
    ctx.translate(92, 68);
    ctx.rotate(-0.28);
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(0, 0, 28, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // Light sky-blue eyes
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(110, 120, 7, 0, Math.PI * 2);
    ctx.arc(146, 120, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(108, 118, 2.5, 0, Math.PI * 2);
    ctx.arc(144, 118, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  markTalking(npcId: string, durationMs = 4500, text?: string): void {
    const inst = this.instances.get(npcId);
    if (!inst) return;
    inst.talkUntil = Date.now() + durationMs;
    if (text) inst.live2d?.speak(text);
  }

  getHitMeshes(): THREE.Mesh[] {
    return Array.from(this.instances.values(), (i) => i.plane);
  }

  /** Fixed collision anchors for every visible mounted town NPC so residents never stand on top of them. */
  getCollisionAgents(): SeparationAgent[] {
    const out: SeparationAgent[] = [];
    for (const inst of this.instances.values()) {
      if (!inst.group.visible) continue;
      out.push({
        id: `npc:${inst.npcId}`,
        x: inst.group.position.x,
        z: inst.group.position.z,
        y: inst.baseY,
        roomId: null,
        fixed: true,
        minDist: OUTDOOR_SEPARATION,
      });
    }
    return out;
  }

  update(dt: number, camera: THREE.Camera, tint: THREE.Color): void {
    const now = Date.now();
    for (const inst of this.instances.values()) {
      inst.phase += dt;
      const talking = now < inst.talkUntil;
      const bob = talking ? Math.abs(Math.sin(inst.phase * 10)) * 0.055 : Math.sin(inst.phase * 2.2) * 0.015;
      inst.group.position.y = inst.baseY + bob;
      // Face camera horizontally (cylindrical billboard matching CanvasBillboardAvatar)
      const dx = camera.position.x - inst.group.position.x;
      const dz = camera.position.z - inst.group.position.z;
      inst.plane.rotation.y = Math.atan2(dx, dz);
      (inst.plane.material as THREE.MeshBasicMaterial).color.copy(tint);
      inst.live2d?.update(inst.group.visible);
    }
  }

  projectAll(camera: THREE.Camera, width: number, height: number): NpcProjection[] {
    const out: NpcProjection[] = [];
    for (const inst of this.instances.values()) {
      const world = inst.group.position.clone().add(new THREE.Vector3(0, 1.65, 0));
      world.project(camera);
      out.push({
        npcId: inst.npcId,
        name: inst.name,
        venueId: inst.venueId,
        screenX: (world.x * 0.5 + 0.5) * width,
        screenY: (-world.y * 0.5 + 0.5) * height,
        visible: world.z < 1 && inst.group.visible,
      });
    }
    return out;
  }

  dispose(): void {
    for (const inst of this.instances.values()) {
      inst.live2d?.dispose(); // restores the sprite map first so the shared RT texture is never disposed here
      inst.plane.geometry.dispose();
      const mat = inst.plane.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
      inst.shadow.geometry.dispose();
      (inst.shadow.material as THREE.Material).dispose();
    }
    this.instances.clear();
    this.group.removeFromParent();
  }
}
