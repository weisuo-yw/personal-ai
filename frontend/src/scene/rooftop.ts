import * as THREE from 'three';

/**
 * Rooftop terrace (`rooftop_terrace`, unlocked by the `rooftop_terrace` upgrade / UPGRADE_rooftop_terrace).
 *
 * TEMPORARY procedural geometry: apartment.glb has no terrace yet, so the deck, its furniture and the outdoor
 * stair are generated here with the exact anchor naming the Blender export uses (`ROOM_HIT_`, `WP_`, `FURN_`,
 * `WALL_`, `UPGRADE_`). The moment a re-exported GLB contains `ROOM_HIT_rooftop_terrace`, this builder is
 * skipped and the model's own nodes are used — nothing else changes.
 *
 * Placement: a roof deck behind (north of) the bedroom wing, flush with the top of the north wall (y 2.62),
 * so from the default south-east camera it shows above the bedrooms without hiding them. It is reached from
 * the entrance: out of the front door, up an open-riser stair along the east side, onto a landing.
 *
 *   z -6.95  |== parapet (string-light wall) ==|
 *            | telescope   bench   grill      |
 *            |   (deck chair)  tea table      | landing
 *   z -4.62  |================================|  ||  stair down to z -1.35, then the front door
 *           x 1.45                          x 5.75
 */

export const ROOFTOP_Y = 2.62;
export const ROOFTOP_RECT = { x0: 1.45, x1: 5.75, z0: -6.95, z1: -4.62 } as const;

type V3 = [number, number, number];

/** Waypoints of the terrace + its access route (also used by tests to extend the layout.json nav graph). */
export const ROOFTOP_WAYPOINTS: Record<string, V3> = {
  WP_entry_mat: [5.2, 0, -0.65],
  WP_entry_out: [6.05, 0, -0.65],
  WP_roof_stair_0: [6.05, 0, -1.35],
  WP_roof_stair_1: [6.05, ROOFTOP_Y, -4.42],
  WP_roof_landing: [6.05, ROOFTOP_Y, -4.95],
  WP_roof_entry: [5.35, ROOFTOP_Y, -5.0],
  WP_roof_center: [3.9, ROOFTOP_Y, -5.25],
  WP_roof_grill: [5.05, ROOFTOP_Y, -5.78],
  WP_roof_telescope: [2.1, ROOFTOP_Y, -5.62],
  WP_roof_bench_e: [4.32, ROOFTOP_Y, -6.0],
  WP_roof_bench_1: [3.1, ROOFTOP_Y + 0.46, -6.58],
  WP_roof_bench_2: [3.72, ROOFTOP_Y + 0.46, -6.58],
};

/** Entrance waypoints are needed even before the terrace exists (residents leave for outings there). */
export const ENTRANCE_WAYPOINTS = ['WP_entry_mat', 'WP_entry_out'] as const;

const matCache = new Map<number, THREE.MeshStandardMaterial>();
function mat(color: number): THREE.MeshStandardMaterial {
  let m = matCache.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.04 });
    matCache.set(color, m);
  }
  return m;
}

function box(name: string, w: number, h: number, d: number, color: number, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.name = name;
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function cyl(name: string, r: number, h: number, color: number, x: number, y: number, z: number, seg = 10): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat(color));
  m.name = name;
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function waypoint(name: string): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = name;
  o.position.set(...ROOFTOP_WAYPOINTS[name]);
  return o;
}

const WOOD = 0xc8a27a;
const WOOD_DARK = 0x8d6e53;
const RAIL = 0x5b6472;
const Y = ROOFTOP_Y;

/** Entrance mat + just-outside-the-door waypoints (added to any model that lacks them). */
export function buildEntranceWaypoints(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'ENTRANCE_waypoints';
  for (const n of ENTRANCE_WAYPOINTS) g.add(waypoint(n));
  return g;
}

/** The whole terrace: deck, railings, furniture, stair, hit box, waypoints and the upgrade anchor. */
export function buildRooftopTerrace(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'ROOFTOP_terrace';
  const { x0, x1, z0, z1 } = ROOFTOP_RECT;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const w = x1 - x0;
  const d = z1 - z0;

  // Deck slab + plank seams + support posts down to the yard
  root.add(box('ROOFDECK_floor', w, 0.12, d, 0xd8c3a5, cx, Y - 0.06, cz));
  for (let i = 1; i < 9; i++) {
    root.add(box(`ROOFDECK_seam_${i}`, w - 0.02, 0.004, 0.012, 0xb89c7c, cx, Y + 0.002, z0 + (d * i) / 9));
  }
  for (const [px, pz] of [
    [x0 + 0.1, z0 + 0.1],
    [x1 - 0.1, z0 + 0.1],
    [x0 + 0.1, z1 - 0.3],
  ] as Array<[number, number]>) {
    root.add(box('ROOFDECK_post', 0.12, Y - 0.12, 0.12, 0x9aa4b2, px, (Y - 0.12) / 2, pz));
  }

  // North parapet (string-light wall), west / south / east railings (gap for the landing on the east)
  root.add(box('WALL_roof_parapet_n', w, 0.9, 0.08, 0xe9e2d6, cx, Y + 0.45, z0 + 0.04));
  root.add(box('WALL_roof_parapet_cap', w + 0.04, 0.04, 0.12, 0xcbbfae, cx, Y + 0.92, z0 + 0.04));
  const rail = (name: string, ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az);
    const alongX = Math.abs(bx - ax) > Math.abs(bz - az);
    root.add(box(`FURN_roof_rail_${name}`, alongX ? len : 0.04, 0.04, alongX ? 0.04 : len, RAIL, (ax + bx) / 2, Y + 0.84, (az + bz) / 2));
    const n = Math.max(2, Math.round(len / 0.55) + 1);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      root.add(box(`FURN_roof_rail_${name}_post_${i}`, 0.03, 0.84, 0.03, RAIL, ax + (bx - ax) * t, Y + 0.42, az + (bz - az) * t));
    }
  };
  rail('w', x0 + 0.02, z0 + 0.08, x0 + 0.02, z1 - 0.02);
  rail('s', x0 + 0.02, z1 - 0.02, x1 - 0.02, z1 - 0.02);
  rail('e', x1 - 0.02, z0 + 0.08, x1 - 0.02, -5.35);

  // Bench against the parapet
  const bench = new THREE.Group();
  bench.name = 'FURN_roof_bench';
  bench.add(box('FURN_roof_bench_seat', 1.3, 0.06, 0.42, WOOD, 3.4, Y + 0.43, -6.6));
  bench.add(box('FURN_roof_bench_back', 1.3, 0.34, 0.05, WOOD, 3.4, Y + 0.68, -6.79));
  for (const lx of [2.82, 3.98]) {
    bench.add(box('FURN_roof_bench_leg', 0.06, 0.4, 0.38, WOOD_DARK, lx, Y + 0.2, -6.6));
  }
  root.add(bench);
  root.add(box('FURN_roof_bench_cushion', 0.5, 0.05, 0.36, 0xe8834a, 3.1, Y + 0.485, -6.6));

  // Low tea table in front of the bench
  const table = new THREE.Group();
  table.name = 'FURN_roof_tea_table_group';
  table.add(box('FURN_roof_tea_table', 0.6, 0.04, 0.4, WOOD, 3.4, Y + 0.4, -5.95));
  for (const [lx, lz] of [
    [3.14, -6.11],
    [3.66, -6.11],
    [3.14, -5.79],
    [3.66, -5.79],
  ] as Array<[number, number]>) {
    table.add(box('FURN_roof_tea_table_leg', 0.04, 0.38, 0.04, WOOD_DARK, lx, Y + 0.19, lz));
  }
  root.add(table);
  // Teapot + cups (decor, not a slot)
  root.add(cyl('DECO_roof_teapot', 0.05, 0.08, 0xf8fafc, 3.55, Y + 0.46, -5.98, 10));
  root.add(cyl('DECO_roof_cup_0', 0.022, 0.04, 0x86efac, 3.62, Y + 0.44, -5.86, 8));

  // BBQ grill: firebox on legs + lid + side shelf
  const grill = new THREE.Group();
  grill.name = 'FURN_roof_bbq_grill';
  grill.add(box('FURN_roof_bbq_box', 0.52, 0.22, 0.36, 0x2b3240, 5.05, Y + 0.72, -6.45));
  grill.add(box('FURN_roof_bbq_lid', 0.52, 0.12, 0.2, 0x1f2937, 5.05, Y + 0.89, -6.56));
  grill.add(box('FURN_roof_bbq_grate', 0.48, 0.012, 0.32, 0x9ca3af, 5.05, Y + 0.835, -6.44));
  grill.add(box('FURN_roof_bbq_shelf', 0.16, 0.025, 0.3, WOOD, 5.39, Y + 0.7, -6.45));
  for (const [lx, lz] of [
    [4.83, -6.6],
    [5.27, -6.6],
    [4.83, -6.3],
    [5.27, -6.3],
  ] as Array<[number, number]>) {
    grill.add(box('FURN_roof_bbq_leg', 0.035, 0.62, 0.035, 0x475569, lx, Y + 0.31, lz));
  }
  root.add(grill);
  const ember = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 0.01, 0.24),
    new THREE.MeshStandardMaterial({ color: 0x7c2d12, emissive: 0xf97316, emissiveIntensity: 0.6, roughness: 0.9 }),
  );
  ember.name = 'ROOF_bbq_embers';
  ember.position.set(5.05, Y + 0.83, -6.44);
  root.add(ember);
  // skewers on the grate
  for (let i = 0; i < 3; i++) root.add(box(`DECO_roof_skewer_${i}`, 0.26, 0.02, 0.02, 0xb45309, 5.02, Y + 0.85, -6.52 + i * 0.07));

  // Telescope on a tripod, aimed at the sky over the city
  const scope = new THREE.Group();
  scope.name = 'FURN_roof_telescope';
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    const leg = box('FURN_roof_telescope_leg', 0.025, 0.95, 0.025, 0x64748b, 2.1 + Math.cos(a) * 0.15, Y + 0.45, -6.3 + Math.sin(a) * 0.15);
    leg.rotation.set(Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3);
    scope.add(leg);
  }
  const tube = cyl('FURN_roof_telescope_tube', 0.05, 0.62, 0xf8fafc, 2.1, Y + 1.08, -6.32, 12);
  tube.rotation.set(-0.95, 0, 0.35);
  scope.add(tube);
  const lens = cyl('FURN_roof_telescope_lens', 0.055, 0.04, 0x1e3a8a, 2.0, Y + 1.27, -6.55, 12);
  lens.rotation.copy(tube.rotation);
  scope.add(lens);
  root.add(scope);

  // Potted plant in the south-east corner
  root.add(cyl('DECO_roof_pot', 0.13, 0.26, 0xe8834a, 5.5, Y + 0.13, -4.85, 10));
  root.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 0), new THREE.MeshStandardMaterial({ color: 0x6ba368, flatShading: true, roughness: 0.9 })));
  root.children[root.children.length - 1].position.set(5.5, Y + 0.42, -4.85);
  root.children[root.children.length - 1].name = 'DECO_roof_plant';

  // Outdoor open-riser stair from the front path up to the landing
  const stair = new THREE.Group();
  stair.name = 'ROOFSTAIR';
  const [sx, , sz0] = ROOFTOP_WAYPOINTS.WP_roof_stair_0;
  const sz1 = ROOFTOP_WAYPOINTS.WP_roof_stair_1[2];
  const steps = 15;
  for (let i = 0; i < steps; i++) {
    const t = (i + 1) / steps;
    stair.add(box(`ROOFSTAIR_tread_${i}`, 0.62, 0.04, 0.24, WOOD, sx, Y * t - 0.02, sz0 + (sz1 - sz0) * t));
  }
  const len = Math.hypot(sz1 - sz0, Y);
  const pitch = Math.atan2(Y, -(sz1 - sz0));
  for (const ox of [-0.33, 0.33]) {
    const stringer = box('ROOFSTAIR_stringer', 0.04, 0.16, len, WOOD_DARK, sx + ox, Y / 2, (sz0 + sz1) / 2);
    stringer.rotation.x = pitch;
    stair.add(stringer);
    const handrail = box('ROOFSTAIR_handrail', 0.03, 0.03, len, RAIL, sx + ox, Y / 2 + 0.85, (sz0 + sz1) / 2);
    handrail.rotation.x = pitch;
    stair.add(handrail);
  }
  // Landing between the stair top and the deck
  stair.add(box('ROOFSTAIR_landing', 0.64, 0.12, 0.95, 0xd8c3a5, sx, Y - 0.06, -4.88));
  stair.add(box('ROOFSTAIR_landing_post', 0.1, Y - 0.12, 0.1, 0x9aa4b2, sx + 0.24, (Y - 0.12) / 2, -5.28));
  root.add(stair);

  // Floor hit box (invisible, click + walk bounds) and the upgrade anchor
  const hit = new THREE.Mesh(new THREE.BoxGeometry(w, 0.2, d), new THREE.MeshBasicMaterial({ visible: false }));
  hit.name = 'ROOM_HIT_rooftop_terrace';
  hit.position.set(cx, Y + 0.1, cz);
  hit.userData.roomId = 'rooftop_terrace';
  hit.castShadow = false;
  hit.receiveShadow = false;
  root.add(hit);
  const anchor = new THREE.Object3D();
  anchor.name = 'UPGRADE_rooftop_terrace';
  anchor.position.set(cx, Y, cz);
  root.add(anchor);

  for (const name of Object.keys(ROOFTOP_WAYPOINTS)) {
    if (!(ENTRANCE_WAYPOINTS as readonly string[]).includes(name)) root.add(waypoint(name));
  }
  return root;
}

const easeOutBack = (t: number): number => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** Shows / hides the terrace with the upgrade state (rises out of the roof with a soft overshoot). */
export class RooftopController {
  private root: THREE.Object3D | null = null;
  private unlocked = false;
  private initialized = false;
  private t = 1;
  private embers: THREE.Mesh | null = null;
  private phase = 0;

  attach(modelRoot: THREE.Object3D): void {
    this.root = modelRoot.getObjectByName('ROOFTOP_terrace') || null;
    this.embers = (modelRoot.getObjectByName('ROOF_bbq_embers') as THREE.Mesh) || null;
    if (this.root) this.root.visible = false;
  }

  get isUnlocked(): boolean {
    return this.unlocked;
  }

  /** `animate` = false for the first snapshot (already unlocked before the page loaded). */
  setUnlocked(unlocked: boolean, onPop?: (center: THREE.Vector3) => void): void {
    if (!this.root) {
      this.unlocked = unlocked;
      return;
    }
    if (unlocked === this.unlocked && this.initialized) return;
    const animate = this.initialized && unlocked;
    this.initialized = true;
    this.unlocked = unlocked;
    this.root.visible = unlocked;
    this.t = animate ? 0 : 1;
    this.root.position.y = animate ? -0.6 : 0;
    this.root.scale.setScalar(1);
    if (animate) onPop?.(new THREE.Vector3((ROOFTOP_RECT.x0 + ROOFTOP_RECT.x1) / 2, ROOFTOP_Y, (ROOFTOP_RECT.z0 + ROOFTOP_RECT.z1) / 2));
  }

  /** Mark the state as known without animating (snapshot without upgrades yet). */
  markInitialized(): void {
    this.initialized = true;
  }

  update(dt: number, grilling: boolean): void {
    if (!this.root) return;
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / 0.7);
      this.root.position.y = -0.6 * (1 - easeOutBack(this.t));
    }
    if (this.embers) {
      this.phase += dt * 5;
      const mat = this.embers.material as THREE.MeshStandardMaterial;
      const target = grilling ? 1.4 + Math.sin(this.phase) * 0.35 : 0.35;
      mat.emissiveIntensity += (target - mat.emissiveIntensity) * Math.min(1, dt * 4);
    }
  }
}
