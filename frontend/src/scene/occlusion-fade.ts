import * as THREE from 'three';

/**
 * Cutaway for residents hidden behind the model: walls / tall furniture between the camera and a resident
 * fade to a ghost so nobody "goes missing" (e.g. bedroom desks sit right behind the next full-height
 * divider wall when seen from the default south-east camera).
 *
 * Faded meshes get a per-mesh transparent clone of their material (GLB materials are shared between many
 * walls); the original is put back once the mesh is fully opaque again. ambient-occlusion.ts re-layers by
 * transparency every frame, so a faded wall simply moves to the overlay pass while it is see-through.
 */

/** Static geometry that may fade. Screens, boards, notes, lamp shades and roofs keep their runtime materials. */
const FADABLE = /^(WALL_|FURN_|DECO_)/;
const NEVER_FADE = /^(FURN_rug_|FURN_bed_rug_|FURN_doormat)/;
const FADED_OPACITY = 0.22;
const FADE_RATE = 9; // 1/s
const CHECK_INTERVAL = 0.15; // s
/** Body sample heights above the feet (m) */
const SAMPLE_HEIGHTS = [0.45, 0.85, 1.2];

interface FadeState {
  original: THREE.Material | THREE.Material[];
  faded: THREE.Material[];
  /** Opacity of each original material (glass is already see-through) */
  base: number[];
  opacity: number;
  occluding: boolean;
}

function asArray(m: THREE.Material | THREE.Material[]): THREE.Material[] {
  return Array.isArray(m) ? m : [m];
}

export class OcclusionFader {
  private candidates: THREE.Mesh[] = [];
  private states = new Map<THREE.Mesh, FadeState>();
  private raycaster = new THREE.Raycaster();
  private timer = 0;
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpPoint = new THREE.Vector3();

  constructor() {
    this.raycaster.layers.enableAll();
  }

  attach(root: THREE.Object3D): void {
    this.candidates = [];
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const name = obj.name || obj.parent?.name || '';
      if (!FADABLE.test(name) || NEVER_FADE.test(name)) return;
      this.candidates.push(obj);
    });
  }

  /** Meshes currently faded (for debugging / tests). */
  get fadedNames(): string[] {
    return [...this.states.entries()].filter(([, s]) => s.occluding).map(([m]) => m.name);
  }

  update(dt: number, camera: THREE.Camera, targets: THREE.Vector3[]): void {
    if (!this.candidates.length) return;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = CHECK_INTERVAL;
      this.detect(camera, targets);
    }
    this.animate(dt);
  }

  private detect(camera: THREE.Camera, targets: THREE.Vector3[]): void {
    const hits = new Set<THREE.Mesh>();
    const origin = camera.position;
    for (const t of targets) {
      const perTarget = new Map<THREE.Mesh, number>();
      for (const h of SAMPLE_HEIGHTS) {
        this.tmpPoint.set(t.x, t.y + h, t.z);
        this.tmpDir.copy(this.tmpPoint).sub(origin);
        const dist = this.tmpDir.length();
        if (dist < 1e-3) continue;
        this.tmpDir.divideScalar(dist);
        this.raycaster.set(origin, this.tmpDir);
        this.raycaster.far = dist - 0.12;
        const seen = new Set<THREE.Object3D>();
        for (const hit of this.raycaster.intersectObjects(this.candidates, false)) {
          if (seen.has(hit.object)) continue;
          seen.add(hit.object);
          const m = hit.object as THREE.Mesh;
          perTarget.set(m, (perTarget.get(m) || 0) + 1);
        }
      }
      // Walls fade as soon as they cover part of her; furniture only when it hides most of the body
      // (a counter in front of her legs is fine)
      for (const [m, n] of perTarget) {
        if (n >= 2 || (m.name || '').startsWith('WALL_')) hits.add(m);
      }
    }

    for (const mesh of hits) {
      let s = this.states.get(mesh);
      if (!s) {
        const original = mesh.material;
        const base = asArray(original).map((m) => (m.transparent ? m.opacity : 1));
        const faded = asArray(original).map((m) => {
          const c = m.clone();
          c.transparent = true;
          c.depthWrite = false;
          return c;
        });
        mesh.material = Array.isArray(original) ? faded : faded[0];
        s = { original, faded, base, opacity: 1, occluding: true };
        this.states.set(mesh, s);
      }
      s.occluding = true;
    }
    for (const [mesh, s] of this.states) {
      if (!hits.has(mesh)) s.occluding = false;
    }
  }

  private animate(dt: number): void {
    const k = Math.min(1, dt * FADE_RATE);
    for (const [mesh, s] of this.states) {
      const target = s.occluding ? FADED_OPACITY : 1;
      s.opacity += (target - s.opacity) * k;
      if (!s.occluding && s.opacity > 0.985) {
        mesh.material = s.original;
        for (const m of s.faded) m.dispose();
        this.states.delete(mesh);
        continue;
      }
      s.faded.forEach((m, i) => {
        m.opacity = s.base[i] * s.opacity;
      });
    }
  }

  dispose(): void {
    for (const [mesh, s] of this.states) {
      mesh.material = s.original;
      for (const m of s.faded) m.dispose();
    }
    this.states.clear();
    this.candidates = [];
  }
}
