import * as THREE from 'three';
import type { PlantStage } from '@/api/v2-types';

/**
 * Small living props driven by V2 world flags:
 *  - balcony potted plant: sprout / bloom / wilted (recolours the existing PLANT_stage_* meshes)
 *  - a robot vacuum (once the robot_vacuum upgrade is unlocked) or an electronic cat that patrols the
 *    living-room safe zone and sometimes gets stuck under the sofa with an SOS icon overhead
 *  - the living-room speaker whose glow follows the Wallpaper Engine bass level
 */

type Vec2 = [number, number];

/** Body radius used for patrol clearance (see entities.spec.ts, which checks routes against the floor plan) */
export const CAT_RADIUS = 0.13;
export const ROBOT_RADIUS = 0.17;
/** Waits when a resident billboard stands closer than this in its walking direction */
const BLOCK_RADIUS = 0.42;

/**
 * Open floor of the living room, kept >= radius + margin away from the sofa, coffee table, dining chairs,
 * TV console, whiteboard feet, plant pots and the study partition wall (east, x = 2.15).
 */
export const PATROL: Vec2[] = [
  [0.3, 1.0],
  [1.15, 1.0],
  [1.75, 1.35],
  [1.1, 2.4],
  [0.4, 2.55],
  [-0.05, 2.5],
];
/** Same loop bent west of the projector + beanbag (projector_beanbag upgrade at x 1.09..2.11, z 1.59..2.31) */
export const PATROL_BEANBAG: Vec2[] = [
  [0.3, 1.0],
  [1.15, 1.0],
  [0.75, 1.55],
  [0.85, 2.45],
  [0.4, 2.55],
  [-0.05, 2.5],
];
/** Robot bumped against the sofa front edge (touching, not inside it) */
export const ROBOT_TRAP: Vec2 = [-0.85, 2.67];
/** Cat sits in front of the right sofa arm, puzzled */
export const CAT_PERCH: Vec2 = [-0.05, 2.62];

const PLANT_PALETTE: Record<PlantStage, number[]> = {
  sprout: [0x8fd07a, 0x8fd07a, 0x8fd07a],
  bloom: [0x6ba368, 0x4f8f53, 0xe88d9c],
  wilted: [0x9c7a4d, 0x8c7350, 0xa38b6a],
};

function makeIconTexture(text: string, bg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.beginPath();
  g.arc(64, 58, 46, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(52, 98);
  g.lineTo(64, 122);
  g.lineTo(76, 98);
  g.fill();
  g.strokeStyle = '#ffffff';
  g.lineWidth = 6;
  g.beginPath();
  g.arc(64, 58, 46, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = `bold ${text.length > 2 ? 30 : 40}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 64, 60);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class Wanderer {
  readonly group = new THREE.Group();
  readonly kind: 'robot' | 'cat';
  private icon: THREE.Sprite;
  private iconTex: THREE.CanvasTexture;
  private target = 0;
  private waitT = 1.5;
  private stuck = false;
  private stuckT = 0;
  private forcedStuck = false;
  private heading = 0;
  private phase = Math.random() * 6;
  private tail: THREE.Object3D | null = null;
  private head: THREE.Object3D | null = null;
  private legs: THREE.Object3D[] = [];
  private moving = false;
  private avoidBeanbag = false;
  private eyes: THREE.Object3D[] = [];
  private blinkT = 2;
  private blockers: THREE.Vector3[] = [];
  private blockedT = 0;

  constructor(kind: 'robot' | 'cat') {
    this.kind = kind;
    this.group.name = kind === 'robot' ? 'ENTITY_robot_vacuum' : 'ENTITY_e_cat';
    if (kind === 'robot') this.buildRobot();
    else this.buildCat();
    this.iconTex = makeIconTexture(kind === 'robot' ? 'SOS' : '喵?', kind === 'robot' ? '#dc2626' : '#f59e0b');
    this.icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.iconTex, depthTest: false, transparent: true }));
    this.icon.scale.set(0.26, 0.26, 1);
    this.icon.position.y = kind === 'robot' ? 0.42 : 0.5;
    this.icon.renderOrder = 9;
    this.icon.visible = false;
    this.group.add(this.icon);
    const [x, z] = PATROL[0];
    this.group.position.set(x, 0.012, z);
  }

  private buildRobot(): void {
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.17, 0.07, 22),
      new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.4, metalness: 0.2 }),
    );
    body.position.y = 0.04;
    const top = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.012, 22),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.3 }),
    );
    top.position.y = 0.081;
    const led = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.01, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x34d399, emissiveIntensity: 0.9 }),
    );
    led.position.set(0, 0.09, 0.08);
    for (const m of [body, top, led]) {
      m.castShadow = true;
      this.group.add(m);
    }
  }

  /**
   * Cute chibi ragdoll (布偶猫): smooth plush shapes, oversized head, big sparkly blue eyes that blink,
   * blush, ω mouth, soft brown points (ears / eye mask / tail), white blaze, bib and mitts, and a teal
   * ribbon collar with a glowing bell (it's the "electronic" cat).
   * Faces +Z; legs, tail, head and eyes are on pivots so animateCat() can trot / sway / blink.
   * Footprint stays within ~0.13m of the group origin (CAT_RADIUS) so patrol clearance holds.
   */
  private buildCat(): void {
    const soft = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.78, ...extra });
    const cream = soft(0xfff7ec);
    const point = soft(0xb07f63);
    const pointLight = soft(0xe3c3aa);
    const white = soft(0xffffff, { roughness: 0.7 });
    const pink = soft(0xf4a6b2);
    const blush = soft(0xff8fa3, { transparent: true, opacity: 0.85, depthWrite: false });
    const iris = soft(0x4f8fe8, { roughness: 0.25, emissive: 0x1e4fa3, emissiveIntensity: 0.3 });
    const pupil = soft(0x1c2238, { roughness: 0.2 });
    const shine = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const mouth = soft(0x8a6656);
    const ribbon = soft(0x48c9b0, { emissive: 0x36c2a8, emissiveIntensity: 0.15 });
    const bell = soft(0xf6d77a, { metalness: 0.6, roughness: 0.3, emissive: 0x5eead4, emissiveIntensity: 0.35 });

    const add = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      pos: [number, number, number],
      scale: [number, number, number] = [1, 1, 1],
      rot: [number, number, number] = [0, 0, 0],
    ): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(...pos);
      m.scale.set(...scale);
      m.rotation.set(...rot);
      m.castShadow = mat !== blush && mat !== shine;
      parent.add(m);
      return m;
    };
    const ball = (r: number, seg = 20) => new THREE.SphereGeometry(r, seg, Math.round(seg * 0.75));

    // Body: a round bean with a white bib
    add(this.group, ball(0.072), cream, [0, 0.088, -0.02], [1, 0.86, 1.18]);
    add(this.group, ball(0.05), white, [0, 0.092, 0.035], [1.05, 1.08, 0.8]);

    // Head: oversized and round (chibi ~1:1 head to body)
    const head = new THREE.Group();
    head.position.set(0, 0.205, 0.045);
    this.group.add(head);
    this.head = head;
    add(head, ball(0.092, 28), cream, [0, 0, 0], [1.14, 0.98, 0.98]);
    // Soft brown eye mask, white blaze + muzzle on top of it
    add(head, ball(0.062, 24), pointLight, [0, 0.018, 0.045], [1.45, 0.82, 0.78]);
    add(head, ball(0.05, 24), point, [0, 0.03, 0.048], [1.28, 0.62, 0.78]);
    add(head, ball(0.03, 16), white, [0, 0.008, 0.08], [0.5, 0.95, 0.5]);
    add(head, ball(0.04, 20), white, [0, -0.03, 0.066], [1.45, 0.88, 0.78]);
    add(head, ball(0.008, 12), pink, [0, -0.012, 0.096], [1.3, 0.85, 0.8]);
    // ω mouth: two little arcs under the nose
    for (const s of [-1, 1]) {
      add(head, new THREE.TorusGeometry(0.0075, 0.0016, 6, 12, Math.PI), mouth, [s * 0.0075, -0.024, 0.094], [1, 1, 1], [0.25, 0, Math.PI]);
    }
    // Big sparkly eyes on blink pivots
    this.eyes = [];
    for (const s of [-1, 1]) {
      const eye = new THREE.Group();
      eye.position.set(s * 0.043, 0.008, 0.084);
      eye.rotation.y = s * 0.38;
      head.add(eye);
      add(eye, ball(0.024), iris, [0, 0, 0], [0.86, 1.08, 0.42]);
      add(eye, ball(0.015), pupil, [0, -0.002, 0.004], [0.86, 1.08, 0.45]);
      add(eye, ball(0.0068, 10), shine, [s * -0.006, 0.009, 0.011]);
      add(eye, ball(0.0034, 8), shine, [s * 0.005, -0.008, 0.01]);
      this.eyes.push(eye);
      // Blush
      add(head, ball(0.017, 12), blush, [s * 0.066, -0.022, 0.072], [1.35, 0.65, 0.3], [0, s * 0.7, 0]);
      // Rounded ears: brown outside, pink inside
      const ear = new THREE.Group();
      ear.position.set(s * 0.066, 0.062, -0.004);
      ear.rotation.set(0.12, s * -0.25, s * -0.55);
      head.add(ear);
      add(ear, new THREE.ConeGeometry(0.04, 0.046, 18), point, [0, 0.018, 0], [1, 1, 0.7]);
      add(ear, new THREE.ConeGeometry(0.025, 0.034, 14), pink, [0, 0.015, 0.012], [1, 1, 0.42]);
      // Cheek fluff
      add(head, ball(0.024, 14), cream, [s * 0.074, -0.042, 0.02], [1, 0.8, 0.9]);
    }

    // Ribbon collar with a glowing bell
    add(this.group, new THREE.TorusGeometry(0.05, 0.008, 10, 28), ribbon, [0, 0.142, 0.03], [1, 1, 1], [Math.PI / 2 - 0.35, 0, 0]);
    add(this.group, ball(0.012, 14), bell, [0, 0.122, 0.078]);

    // Stubby legs on pivots with white mitts
    this.legs = [];
    for (const [lx, lz] of [[-0.036, 0.035], [0.036, 0.035], [-0.036, -0.07], [0.036, -0.07]] as Vec2[]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.055, lz);
      this.group.add(pivot);
      add(pivot, new THREE.CapsuleGeometry(0.02, 0.022, 4, 12), cream, [0, -0.022, 0]);
      add(pivot, ball(0.023, 14), white, [0, -0.043, 0.006], [1, 0.62, 1.15]);
      this.legs.push(pivot);
    }

    // Plush tail: smooth brown tube with a fluffy round tip
    const tail = new THREE.Group();
    tail.position.set(0, 0.1, -0.098);
    this.group.add(tail);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.035, -0.035),
      new THREE.Vector3(0, 0.085, -0.045),
      new THREE.Vector3(0, 0.125, -0.025),
    ]);
    add(tail, new THREE.TubeGeometry(curve, 24, 0.022, 14), point, [0, 0, 0]);
    add(tail, ball(0.024, 14), pointLight, [0, 0, 0]);
    const tip = curve.getPoint(1);
    add(tail, ball(0.029, 16), point, [tip.x, tip.y, tip.z], [1, 1.1, 1]);
    this.tail = tail;
  }

  setAvoidBeanbag(v: boolean): void {
    this.avoidBeanbag = v;
  }

  /** Resident billboard positions this frame: the wanderer waits / detours instead of walking through them */
  setBlockers(blockers: THREE.Vector3[]): void {
    this.blockers = blockers;
  }

  private get route(): Vec2[] {
    return this.avoidBeanbag ? PATROL_BEANBAG : PATROL;
  }

  /** Robot: wedged against the sofa front. Cat: sits in front of the sofa looking puzzled. Never inside it. */
  private get trap(): Vec2 {
    return this.kind === 'robot' ? ROBOT_TRAP : CAT_PERCH;
  }

  forceStuck(v: boolean): void {
    if (v && !this.forcedStuck) {
      this.group.position.set(this.trap[0], 0.012, this.trap[1]);
      this.heading = Math.PI; // facing the sofa
      this.stuck = true;
      this.stuckT = 0;
    }
    if (!v && this.forcedStuck) this.stuck = false;
    this.forcedStuck = v;
  }

  private nextTarget(): Vec2 {
    if (this.target === -1) return this.trap;
    return this.route[this.target % this.route.length];
  }

  private advanceTarget(): void {
    this.target = (this.target + 1) % this.route.length;
  }

  update(dt: number): void {
    this.phase += dt;
    this.animateCat(dt);
    this.moving = false;
    const iconBase = this.kind === 'robot' ? 0.42 : 0.5;

    if (this.stuck) {
      this.stuckT += dt;
      this.icon.visible = true;
      this.icon.position.y = iconBase + Math.sin(this.phase * 4) * 0.03;
      const wiggle = this.kind === 'robot' ? Math.sin(this.phase * 18) * 0.12 : 0;
      this.group.rotation.y = this.heading + wiggle;
      if (!this.forcedStuck && this.stuckT > 12) {
        this.stuck = false;
        this.target = this.route.length - 1;
      }
      return;
    }
    this.icon.visible = false;

    if (this.waitT > 0) {
      this.waitT -= dt;
      return;
    }
    const [tx, tz] = this.nextTarget();
    const pos = this.group.position;
    const dx = tx - pos.x;
    const dz = tz - pos.z;
    const dist = Math.hypot(dx, dz);
    const speed = this.kind === 'robot' ? 0.32 : 0.36;
    if (dist < 0.04) {
      this.blockedT = 0;
      if (this.target === -1) {
        this.heading = Math.PI;
        this.stuck = true;
        this.stuckT = 0;
        return;
      }
      this.waitT = this.kind === 'cat' ? 1 + Math.random() * 3 : 0.4 + Math.random() * 1.2;
      // ~1 in 8 loops it wanders over to the sofa (robot gets stuck, cat gets curious)
      if (this.target === this.route.length - 1 && Math.random() < 0.125) this.target = -1;
      else this.advanceTarget();
      return;
    }

    // Don't walk through residents: wait for them to pass, give up on this waypoint after a while
    const ux = dx / dist;
    const uz = dz / dist;
    const blocked = this.blockers.some((b) => {
      const bx = b.x - pos.x;
      const bz = b.z - pos.z;
      const d = Math.hypot(bx, bz);
      return d < BLOCK_RADIUS && bx * ux + bz * uz > 0.02;
    });
    if (blocked) {
      this.blockedT += dt;
      if (this.blockedT > 2.5) {
        this.blockedT = 0;
        if (this.target === -1) this.target = this.route.length - 1;
        this.advanceTarget();
      }
      return;
    }
    this.blockedT = 0;

    const step = Math.min(dist, speed * dt);
    pos.x += ux * step;
    pos.z += uz * step;
    const desired = Math.atan2(dx, dz);
    let diff = desired - this.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.heading += diff * Math.min(1, dt * 6);
    this.group.rotation.y = this.heading;
    this.moving = true;
    if (this.kind === 'cat') pos.y = 0.012 + Math.abs(Math.sin(this.phase * 12)) * 0.008;
  }

  /** Trot (diagonal leg pairs), tail sway, idle head tilt and eye blinks. Uses last frame's `moving`. */
  private animateCat(dt: number): void {
    if (this.kind !== 'cat') return;
    const t = this.phase;
    if (this.tail) {
      this.tail.rotation.y = Math.sin(t * (this.moving ? 6 : 2.2)) * (this.moving ? 0.3 : 0.45);
      this.tail.rotation.x = -0.1 + Math.sin(t * 1.3) * 0.1;
    }
    const swing = this.moving ? Math.sin(t * 12) * 0.6 : 0;
    this.legs.forEach((leg, i) => {
      const target = i === 0 || i === 3 ? swing : -swing;
      leg.rotation.x += (target - leg.rotation.x) * Math.min(1, dt * 14);
    });
    if (this.head) {
      const tilt = this.stuck ? 0.32 : this.moving ? 0 : Math.sin(t * 0.7) * 0.2;
      this.head.rotation.z += (tilt - this.head.rotation.z) * Math.min(1, dt * 3);
      this.head.rotation.x = this.moving ? Math.sin(t * 12) * 0.05 : this.stuck ? -0.15 : 0;
    }
    // Blink: a quick squash every few seconds
    this.blinkT -= dt;
    if (this.blinkT < -0.14) this.blinkT = 2.5 + Math.random() * 3;
    const lid = this.blinkT < 0 ? 0.12 : 1;
    for (const eye of this.eyes) eye.scale.y += (lid - eye.scale.y) * Math.min(1, dt * 40);
  }

  dispose(): void {
    this.iconTex.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      } else if (o instanceof THREE.Sprite) {
        o.material.dispose();
      }
    });
    this.group.removeFromParent();
  }
}

export class EntityController {
  readonly group = new THREE.Group();
  private wanderer: Wanderer | null = null;
  private plantStages: THREE.Object3D[] = [];
  private plantMats: THREE.MeshStandardMaterial[][] = [];
  private plantBaseScale: THREE.Vector3[] = [];
  private plantStage: PlantStage | null = null;
  private speaker: THREE.Object3D | null = null;
  private speakerGlow: THREE.MeshStandardMaterial | null = null;
  private audioLevel = 0;

  constructor() {
    this.group.name = 'V2_entities';
  }

  attach(root: THREE.Object3D, plantStages: THREE.Object3D[]): void {
    this.plantStages = plantStages;
    this.plantMats = plantStages.map((stage) => {
      const mats: THREE.MeshStandardMaterial[] = [];
      stage.traverse((o) => {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
          o.material = o.material.clone();
          mats.push(o.material as THREE.MeshStandardMaterial);
        }
      });
      return mats;
    });
    this.plantBaseScale = plantStages.map((s) => s.scale.clone());
    this.plantStage = null;

    const glbSpeaker = root.getObjectByName('PROP_speaker');
    this.speaker = glbSpeaker || this.buildSpeaker();
    this.speakerGlow = null;
    this.speaker.traverse((o) => {
      if (!this.speakerGlow && o instanceof THREE.Mesh && o.name.includes('glow')) {
        o.material = (o.material as THREE.Material).clone();
        this.speakerGlow = o.material as THREE.MeshStandardMaterial;
      }
    });
  }

  private buildSpeaker(): THREE.Object3D {
    const g = new THREE.Group();
    g.name = 'PROP_speaker_auto';
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 0.6 });
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.62, 0.22), wood);
    cab.position.y = 0.31;
    cab.castShadow = true;
    cab.receiveShadow = true;
    const glowMat = new THREE.MeshStandardMaterial({
      color: 0x3b2a1e,
      emissive: new THREE.Color(0xffb86b),
      emissiveIntensity: 0.05,
      roughness: 0.4,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.012, 8, 24), glowMat);
    ring.name = 'speaker_glow_ring';
    ring.position.set(0, 0.24, 0.112);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.01, 8, 20), glowMat);
    ring2.name = 'speaker_glow_ring_small';
    ring2.position.set(0, 0.47, 0.112);
    g.add(cab, ring, ring2);
    // West end of the TV console (the east end already has a potted plant in the GLB), facing the sofa
    g.position.set(-2.56, 0, 0.3);
    g.rotation.y = 0.35;
    this.group.add(g);
    return g;
  }

  setAudioLevel(level: number): void {
    this.audioLevel = level;
  }

  /** World position of the speaker (for audio-sway proximity) */
  getSpeakerPosition(out: THREE.Vector3): THREE.Vector3 {
    if (this.speaker) this.speaker.getWorldPosition(out);
    return out;
  }

  private applyPlant(stage: PlantStage): void {
    if (stage === this.plantStage) return;
    this.plantStage = stage;
    const palette = PLANT_PALETTE[stage];
    this.plantStages.forEach((obj, idx) => {
      const base = this.plantBaseScale[idx];
      if (stage === 'sprout') {
        obj.visible = idx === 0;
        obj.scale.set(base.x * 0.7, base.y * 0.6, base.z * 0.7);
        obj.rotation.z = 0;
      } else if (stage === 'bloom') {
        obj.visible = true;
        obj.scale.copy(base);
        obj.rotation.z = 0;
      } else {
        obj.visible = true;
        obj.scale.set(base.x * 0.92, base.y * 0.72, base.z * 0.92);
        obj.rotation.z = idx % 2 === 0 ? 0.28 : -0.22;
      }
      for (const m of this.plantMats[idx] || []) m.color.setHex(palette[idx] ?? palette[0]);
    });
  }

  update(
    dt: number,
    state: {
      plantStage: PlantStage;
      robotUnlocked: boolean;
      robotStuck: boolean;
      beanbag: boolean;
      /** World positions of resident billboards the wanderer must not walk through */
      blockers?: THREE.Vector3[];
    },
  ): void {
    // Colours / scale only change with the stage; visibility is re-applied every frame because
    // SceneAnchorRegistry.syncWorldObjects() resets PLANT_stage_* from the V1 plant-care level.
    this.applyPlant(state.plantStage);
    this.plantStages.forEach((obj, idx) => {
      obj.visible = state.plantStage !== 'sprout' || idx === 0;
    });

    const kind: 'robot' | 'cat' = state.robotUnlocked ? 'robot' : 'cat';
    if (!this.wanderer || this.wanderer.kind !== kind) {
      this.wanderer?.dispose();
      this.wanderer = new Wanderer(kind);
      this.group.add(this.wanderer.group);
    }
    this.wanderer.setAvoidBeanbag(state.beanbag);
    this.wanderer.setBlockers(state.blockers ?? []);
    this.wanderer.forceStuck(state.robotStuck);
    this.wanderer.update(dt);

    if (this.speakerGlow) {
      this.speakerGlow.emissiveIntensity = 0.05 + this.audioLevel * 1.8;
    }
  }

  dispose(): void {
    this.wanderer?.dispose();
    this.wanderer = null;
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.group.removeFromParent();
  }
}
