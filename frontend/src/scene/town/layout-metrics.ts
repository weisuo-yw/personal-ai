/**
 * Pure layout metrics for the hillside town (no THREE dependency, so tests and the sandbox script can use it).
 *
 * Everything is computed from plain data (`LayoutInput`): module placements, waypoints and edges. The live layout is
 * `currentLayout()` (town-spec.ts + the apartment's front-door waypoint); the sandbox script feeds patched copies.
 * Principles and targets: docs/town-layout-principles.md.
 */
import {
  TOWN_CAMERA_PRESETS,
  TOWN_EDGES,
  TOWN_MODULES,
  TOWN_WAYPOINTS,
  type TownModuleKey,
} from './town-spec';

export type Vec3 = [number, number, number];

export interface ModuleBox {
  /** Centre of the footprint in x/z, base height in y. */
  position: Vec3;
  /** Footprint [width (x), depth (z)] */
  footprint: [number, number];
  maxHeight: number;
}

export interface LayoutInput {
  modules: Record<string, ModuleBox>;
  waypoints: Record<string, Vec3>;
  edges: Array<[string, string]>;
  /** Unit-length direction from the scene towards the main (south-east) camera. */
  cameraDir: Vec3;
}

/** The apartment shell (apartment.glb never moves): x ±5.6, z ±4.6, walls ≈2.62 m, rooftop deck to z -6.95. */
export const APARTMENT_BOX: ModuleBox = { position: [0, 0, 0], footprint: [11.2, 9.2], maxHeight: 2.7 };
/** Front door outside waypoint (rooftop.ts ROOFTOP_WAYPOINTS.WP_entry_out); the nav start for every trip. */
export const APARTMENT_DOOR_WP = 'WP_entry_out';
export const APARTMENT_DOOR_POS: Vec3 = [6.05, 0, -0.65];
/** Rooftop stair foot / landing: also part of the walkable outdoor graph. */
export const APARTMENT_STAIR: Record<string, Vec3> = {
  WP_roof_stair_0: [6.05, 0, -1.35],
};
const APARTMENT_STAIR_EDGES: Array<[string, string]> = [['WP_entry_out', 'WP_roof_stair_0']];

/** Venue modules that are real, enterable buildings (their AABB can block sight lines). */
export const BUILDING_KEYS: TownModuleKey[] = ['venue_cafe', 'venue_library', 'venue_store'];

export function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export function currentLayout(): LayoutInput {
  const modules: Record<string, ModuleBox> = {};
  for (const [key, m] of Object.entries(TOWN_MODULES)) {
    modules[key] = { position: [...m.position] as Vec3, footprint: [...m.footprint] as [number, number], maxHeight: m.maxHeight };
  }
  return {
    modules,
    waypoints: { [APARTMENT_DOOR_WP]: APARTMENT_DOOR_POS, ...APARTMENT_STAIR, ...TOWN_WAYPOINTS },
    edges: [...APARTMENT_STAIR_EDGES, ...TOWN_EDGES],
    cameraDir: normalize(TOWN_CAMERA_PRESETS.L0_HUB.offset),
  };
}

export function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// ---------------------------------------------------------------------------------------------------------------
// Walking distance
// ---------------------------------------------------------------------------------------------------------------

type Adjacency = Map<string, Array<{ id: string; cost: number }>>;

export function adjacency(layout: LayoutInput): Adjacency {
  const adj: Adjacency = new Map();
  for (const id of Object.keys(layout.waypoints)) adj.set(id, []);
  for (const [a, b] of layout.edges) {
    const pa = layout.waypoints[a];
    const pb = layout.waypoints[b];
    if (!pa || !pb) continue;
    const c = dist3(pa, pb);
    adj.get(a)!.push({ id: b, cost: c });
    adj.get(b)!.push({ id: a, cost: c });
  }
  return adj;
}

/** Dijkstra over the waypoint graph; returns the node path and its length (Infinity when unreachable). */
export function shortestPath(layout: LayoutInput, from: string, to: string): { ids: string[]; length: number } {
  const adj = adjacency(layout);
  if (!adj.has(from) || !adj.has(to)) return { ids: [], length: Infinity };
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, string>();
  const open = new Set<string>([from]);
  while (open.size) {
    let cur = '';
    let best = Infinity;
    for (const id of open) {
      const d = dist.get(id) ?? Infinity;
      if (d < best) {
        best = d;
        cur = id;
      }
    }
    open.delete(cur);
    if (cur === to) break;
    for (const e of adj.get(cur) ?? []) {
      const nd = best + e.cost;
      if (nd < (dist.get(e.id) ?? Infinity)) {
        dist.set(e.id, nd);
        prev.set(e.id, cur);
        open.add(e.id);
      }
    }
  }
  if (!dist.has(to)) return { ids: [], length: Infinity };
  const ids = [to];
  while (prev.has(ids[0])) ids.unshift(prev.get(ids[0])!);
  return { ids, length: dist.get(to)! };
}

export interface TripMetric {
  to: string;
  length: number;
  straight: number;
  /** length / straight (1 = a straight walk). */
  detour: number;
}

export function tripMetric(layout: LayoutInput, to: string, from: string = APARTMENT_DOOR_WP): TripMetric {
  const { length } = shortestPath(layout, from, to);
  const straight = dist3(layout.waypoints[from], layout.waypoints[to]);
  return { to, length, straight, detour: straight > 0 ? length / straight : 1 };
}

/** The waypoint each destination is judged at (the outside of its door, or the middle of the yard). */
export const TRIP_TARGETS: Record<string, string> = {
  front_yard: 'WP_TOWN_yard_center',
  cafe_corner: 'WP_TOWN_cafe_door',
  community_library: 'WP_TOWN_library_door',
  convenience_store: 'WP_TOWN_store_front',
};

export function tripTable(layout: LayoutInput, targets: Record<string, string> = TRIP_TARGETS): Record<string, TripMetric> {
  const out: Record<string, TripMetric> = {};
  for (const [venue, wp] of Object.entries(targets)) out[venue] = tripMetric(layout, wp);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Network topology (outdoor graph only: WP_TOWN_* plus the apartment door)
// ---------------------------------------------------------------------------------------------------------------

function outdoorIds(layout: LayoutInput): Set<string> {
  const ids = new Set<string>([APARTMENT_DOOR_WP]);
  for (const id of Object.keys(layout.waypoints)) if (id.startsWith('WP_TOWN_')) ids.add(id);
  return ids;
}

/** Number of independent loops in the outdoor network (edges - nodes + connected components). */
export function outdoorLoopCount(layout: LayoutInput): number {
  const ids = outdoorIds(layout);
  const adj = new Map<string, string[]>([...ids].map((i) => [i, []]));
  let edges = 0;
  for (const [a, b] of layout.edges) {
    if (!ids.has(a) || !ids.has(b)) continue;
    adj.get(a)!.push(b);
    adj.get(b)!.push(a);
    edges++;
  }
  const seen = new Set<string>();
  let comps = 0;
  for (const id of ids) {
    if (seen.has(id)) continue;
    comps++;
    const stack = [id];
    seen.add(id);
    while (stack.length) {
      const c = stack.pop()!;
      for (const n of adj.get(c)!) {
        if (!seen.has(n)) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
  }
  return edges - ids.size + comps;
}

/**
 * Outdoor waypoints whose removal disconnects the door from at least one venue door (single points of failure:
 * residents queue / collide there). Only nodes that sit on every route are reported.
 */
export function outdoorCutPoints(layout: LayoutInput, targets: string[] = Object.values(TRIP_TARGETS)): string[] {
  const ids = [...outdoorIds(layout)];
  const cuts: string[] = [];
  for (const candidate of ids) {
    if (candidate === APARTMENT_DOOR_WP || targets.includes(candidate)) continue;
    const trimmed: LayoutInput = {
      ...layout,
      edges: layout.edges.filter(([a, b]) => a !== candidate && b !== candidate),
    };
    const broken = targets.some((t) => !Number.isFinite(shortestPath(trimmed, APARTMENT_DOOR_WP, t).length));
    if (broken) cuts.push(candidate);
  }
  return cuts;
}

// ---------------------------------------------------------------------------------------------------------------
// Sight lines to the main camera
// ---------------------------------------------------------------------------------------------------------------

export interface Aabb {
  min: Vec3;
  max: Vec3;
}

export function moduleAabb(m: ModuleBox, shrink = 0): Aabb {
  const [x, y, z] = m.position;
  const hx = m.footprint[0] / 2 - shrink;
  const hz = m.footprint[1] / 2 - shrink;
  return { min: [x - hx, y, z - hz], max: [x + hx, y + m.maxHeight, z + hz] };
}

/** Slab test: does the ray `origin + t*dir` (t > 0) hit the box? */
export function rayHitsAabb(origin: Vec3, dir: Vec3, box: Aabb): boolean {
  let tmin = 0;
  let tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dir[i]) < 1e-9) {
      if (origin[i] < box.min[i] || origin[i] > box.max[i]) return false;
    } else {
      const t1 = (box.min[i] - origin[i]) / dir[i];
      const t2 = (box.max[i] - origin[i]) / dir[i];
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));
      if (tmin > tmax) return false;
    }
  }
  return tmax > 1e-6;
}

/** Points inside the apartment cut-away (living / bedroom floor and head height) that the camera must see. */
export function apartmentSamples(): Vec3[] {
  const pts: Vec3[] = [];
  for (let x = -4.5; x <= 4.6; x += 1.5) {
    for (let z = -3.5; z <= 3.6; z += 1.75) {
      pts.push([x, 0.15, z], [x, 1.2, z]);
    }
  }
  return pts;
}

/** The east door, its porch and the garden stair top: residents walk here and must stay visible. */
export function porchSamples(): Vec3[] {
  const pts: Vec3[] = [];
  for (const x of [6.0, 6.8, 7.6]) {
    for (const z of [-1.6, -0.65, 0.4]) pts.push([x, 0.2, z], [x, 1.1, z]);
  }
  return pts;
}

export interface OcclusionReport {
  /** Fraction of apartment samples whose sight line to the camera hits a town building. */
  apartmentBlocked: number;
  porchBlocked: number;
  /** Per building: fraction of its own sample points hidden by the apartment or another building. */
  buildingHidden: Record<string, number>;
  /** Buildings that block the apartment / porch, with the number of blocked samples. */
  blockers: Record<string, number>;
}

function buildingSamples(m: ModuleBox): Vec3[] {
  const [x, y, z] = m.position;
  const hx = m.footprint[0] / 2 - 0.6;
  const hz = m.footprint[1] / 2 - 0.6;
  const pts: Vec3[] = [];
  for (const fx of [-hx, 0, hx]) for (const fz of [-hz, 0, hz]) pts.push([x + fx, y + 0.3, z + fz], [x + fx, y + 1.2, z + fz]);
  return pts;
}

export function occlusionReport(layout: LayoutInput, buildings: string[] = BUILDING_KEYS): OcclusionReport {
  const boxes = Object.fromEntries(buildings.filter((k) => layout.modules[k]).map((k) => [k, moduleAabb(layout.modules[k])]));
  const apt = moduleAabb(APARTMENT_BOX);
  const blockers: Record<string, number> = {};
  const count = (samples: Vec3[]) => {
    let blocked = 0;
    for (const p of samples) {
      let hit = false;
      for (const [k, b] of Object.entries(boxes)) {
        if (rayHitsAabb(p, layout.cameraDir, b)) {
          blockers[k] = (blockers[k] ?? 0) + 1;
          hit = true;
        }
      }
      if (hit) blocked++;
    }
    return samples.length ? blocked / samples.length : 0;
  };
  const apartmentBlocked = count(apartmentSamples());
  const porchBlocked = count(porchSamples());
  const buildingHidden: Record<string, number> = {};
  for (const k of Object.keys(boxes)) {
    const samples = buildingSamples(layout.modules[k]);
    let hidden = 0;
    for (const p of samples) {
      const blockersOfPoint = [apt, ...Object.entries(boxes).filter(([o]) => o !== k).map(([, b]) => b)];
      if (blockersOfPoint.some((b) => rayHitsAabb(p, layout.cameraDir, b))) hidden++;
    }
    buildingHidden[k] = hidden / samples.length;
  }
  return { apartmentBlocked, porchBlocked, buildingHidden, blockers };
}

/**
 * Tallest a building on a reserved slot may be before it blocks the camera's view of the apartment / porch, or hides
 * more than `maxHiddenShare` of any existing building. `ceiling` caps the search (the slot's design limit).
 */
export function maxSafeHeight(
  layout: LayoutInput,
  slot: Omit<ModuleBox, 'maxHeight'>,
  ceiling = 6,
  maxHiddenShare = 0.2,
): number {
  const test = (h: number): boolean => {
    const probe: LayoutInput = { ...layout, modules: { ...layout.modules, __slot: { ...slot, maxHeight: h } } };
    const rep = occlusionReport(probe, [...BUILDING_KEYS, '__slot']);
    if (rep.apartmentBlocked > 0 || rep.porchBlocked > 0) return false;
    return Object.entries(rep.buildingHidden).every(([k, v]) => k === '__slot' || v <= maxHiddenShare);
  };
  let lo = 0;
  let hi = ceiling;
  if (test(hi)) return hi;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (test(mid)) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo * 10) / 10;
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry sanity
// ---------------------------------------------------------------------------------------------------------------

/** Pairs of modules whose footprints overlap in plan (with an optional clearance margin). */
export function footprintOverlaps(layout: LayoutInput, keys: string[], margin = 0): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  // 'apartment' is not a TOWN_MODULES entry (apartment.glb never moves), so it must be let through explicitly
  const list = keys.filter((k) => k === 'apartment' || layout.modules[k]);
  const get = (k: string): ModuleBox => (k === 'apartment' ? APARTMENT_BOX : layout.modules[k]);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = moduleAabb(get(list[i]), -margin / 2);
      const b = moduleAabb(get(list[j]), -margin / 2);
      if (a.min[0] < b.max[0] && a.max[0] > b.min[0] && a.min[2] < b.max[2] && a.max[2] > b.min[2]) out.push([list[i], list[j]]);
    }
  }
  return out;
}

/** Clear width along x at a given z band between the nearest building walls on each side of x = 0. */
export function vistaWidth(layout: LayoutInput, zFrom: number, zTo: number, keys: string[] = BUILDING_KEYS): number {
  let left = -Infinity;
  let right = Infinity;
  for (const k of keys) {
    const m = layout.modules[k];
    if (!m) continue;
    const b = moduleAabb(m);
    if (b.max[2] < zFrom || b.min[2] > zTo) continue;
    if (b.max[0] <= 0) left = Math.max(left, b.max[0]);
    else if (b.min[0] >= 0) right = Math.min(right, b.min[0]);
  }
  return right - left;
}

export interface StairEdge {
  from: string;
  to: string;
  rise: number;
  run: number;
  /** degrees */
  slope: number;
}

/** Outdoor edges that change height (stairs / ramps) with their rise, horizontal run and slope. */
export function stairEdges(layout: LayoutInput): StairEdge[] {
  const out: StairEdge[] = [];
  for (const [a, b] of layout.edges) {
    const pa = layout.waypoints[a];
    const pb = layout.waypoints[b];
    if (!pa || !pb || !a.startsWith('WP_TOWN_') || !b.startsWith('WP_TOWN_')) continue;
    const rise = Math.abs(pa[1] - pb[1]);
    if (rise < 0.05) continue;
    const run = Math.hypot(pa[0] - pb[0], pa[2] - pb[2]);
    out.push({ from: a, to: b, rise, run, slope: (Math.atan2(rise, run) * 180) / Math.PI });
  }
  return out;
}

export interface LayoutSummary {
  trips: Record<string, TripMetric>;
  meanVenueTrip: number;
  loops: number;
  cutPoints: string[];
  occlusion: OcclusionReport;
}

export function summarize(layout: LayoutInput): LayoutSummary {
  const trips = tripTable(layout);
  const venueTrips = ['cafe_corner', 'community_library', 'convenience_store'].map((k) => trips[k].length);
  return {
    trips,
    meanVenueTrip: venueTrips.reduce((s, v) => s + v, 0) / venueTrips.length,
    loops: outdoorLoopCount(layout),
    cutPoints: outdoorCutPoints(layout),
    occlusion: occlusionReport(layout),
  };
}
