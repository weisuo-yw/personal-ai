import * as THREE from 'three';
import type { RoomId } from '@/api/types';

/**
 * 2D (x/z) collision model of the apartment for billboard residents.
 *
 * Built from the same anchor names as the Blender export (`FURN_*`, `WALL_*`, `ROOM_HIT_*`), either from
 * `blender/layout.json` (tests) or from the loaded GLB via Box3 (runtime), so both agree by construction.
 * Everything here is pure: callers pass a world (or use the one registered by the engine).
 */

export interface XZ {
  x: number;
  z: number;
}

/** A node as written to blender/layout.json (three coordinates, world-space AABB). */
export interface LayoutBox {
  name: string;
  center: number[];
  size: number[];
}

export interface ObstacleRect {
  name: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  yMin: number;
  yMax: number;
}

export interface RoomWalkBounds {
  roomId: RoomId;
  /** Walkable rect already inset by half a wall; queries inset it further by the body radius */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  floorY: number;
}

export interface CollisionWorld {
  obstacles: ObstacleRect[];
  rooms: Map<RoomId, RoomWalkBounds>;
  /** Every FURN box (seat surfaces included) for seat-height / bed lookups */
  furniture: ObstacleRect[];
  /** Outer walkable rectangle for outdoor / town agents (when roomId === null) */
  outdoorBounds?: { x0: number; x1: number; z0: number; z1: number } | null;
}

/** Body radius used by the generic API */
export const DEFAULT_RADIUS = 0.32;
/** Tighter obstacle clearance while walking so sidestepping walkers pass cleanly through doorways & stairs */
export const WALK_CLEARANCE = 0.22;
/** Standing clearance from town stalls, planters, lampposts and walls */
export const TOWN_STAND_CLEARANCE = 0.34;
/**
 * Standing spots keep this much from furniture edges: the camera-facing billboard is a flat card, so with
 * less clearance its plane can slice into a counter / table from oblique camera angles.
 */
export const STAND_CLEARANCE = 0.38;
/** Minimum centre distance between two standing residents indoors */
export const MIN_SEPARATION = 0.68;
/** Minimum centre distance outdoors / in town venues so wide chibi billboards never overlap */
export const OUTDOOR_SEPARATION = 0.8;
/** Vertical separation above which two agents on different terraces / floors do not collide */
const FLOOR_ISOLATION_Y = 0.9;
/** Only furniture overlapping this height band can be walked into */
const BAND_MIN = 0.05;
const BAND_MAX = 1.5;
const WALL_HALF = 0.05;

/** Floor-level / sit-on surfaces that must not push anyone away (rugs, sofa cushions, bed surfaces). */
const NON_BLOCKING = [
  /^FURN_rug_/,
  /^FURN_bed_rug_/,
  /^FURN_doormat/,
  /^FURN_sofa_cushion_/,
  /^FURN_pillow_/,
  /^FURN_bed_mattress_/,
  /^FURN_bed_blanket_/,
  /^FURN_bed_duvet_/,
  /^FURN_bed_pillow_/,
];

/** Decor that only exists in the Blender model (blender/build_apartment.py), not in layout.json */
export const DECOR_OBSTACLES: ObstacleRect[] = [
  { name: 'DECO_living_plant_tv_pot', x0: -0.39, x1: -0.01, z0: 0.16, z1: 0.54, yMin: 0, yMax: 0.9 },
  { name: 'DECO_living_plant_se_pot', x0: 1.78, x1: 2.22, z0: 4.08, z1: 4.52, yMin: 0, yMax: 0.9 },
];

function toRect(n: LayoutBox): ObstacleRect {
  return {
    name: n.name,
    x0: n.center[0] - n.size[0] / 2,
    x1: n.center[0] + n.size[0] / 2,
    z0: n.center[2] - n.size[2] / 2,
    z1: n.center[2] + n.size[2] / 2,
    yMin: n.center[1] - n.size[1] / 2,
    yMax: n.center[1] + n.size[1] / 2,
  };
}

/**
 * `floorY` = floor height under the node (0 on the ground floor, ~2.6 on the roof terrace): the walkable
 * band is measured from there.
 */
export function isBlockingNode(n: LayoutBox, floorY = 0): boolean {
  if (!/^(FURN_|WALL_)/.test(n.name)) return false;
  if (NON_BLOCKING.some((re) => re.test(n.name))) return false;
  const yMin = n.center[1] - n.size[1] / 2 - floorY;
  const yMax = n.center[1] + n.size[1] / 2 - floorY;
  return yMin < BAND_MAX && yMax > BAND_MIN;
}

/** Floor height of the (raised) room whose footprint contains the node centre and that it stands on. */
function floorUnder(n: LayoutBox, rooms: Map<RoomId, RoomWalkBounds>): number {
  const [cx, , cz] = n.center;
  const yMin = n.center[1] - n.size[1] / 2;
  let floor = 0;
  for (const r of rooms.values()) {
    if (r.floorY <= 0.05) continue;
    if (cx < r.x0 - 0.1 || cx > r.x1 + 0.1 || cz < r.z0 - 0.1 || cz > r.z1 + 0.1) continue;
    if (yMin >= r.floorY - 0.15 && r.floorY > floor) floor = r.floorY;
  }
  return floor;
}

export function buildCollisionWorld(nodes: LayoutBox[], extra: ObstacleRect[] = DECOR_OBSTACLES): CollisionWorld {
  const rooms = new Map<RoomId, RoomWalkBounds>();
  for (const n of nodes) {
    if (!n.name.startsWith('ROOM_HIT_')) continue;
    const r = toRect(n);
    const roomId = n.name.slice('ROOM_HIT_'.length) as RoomId;
    rooms.set(roomId, {
      roomId,
      x0: r.x0 + WALL_HALF,
      x1: r.x1 - WALL_HALF,
      z0: r.z0 + WALL_HALF,
      z1: r.z1 - WALL_HALF,
      // Hit boxes are slabs resting on the floor
      floorY: Math.max(0, r.yMin),
    });
  }
  const obstacles: ObstacleRect[] = nodes.filter((n) => isBlockingNode(n, floorUnder(n, rooms))).map(toRect);
  obstacles.push(...extra);
  const furniture = nodes.filter((n) => n.name.startsWith('FURN_')).map(toRect);
  return { obstacles, rooms, furniture };
}

/** Floor height of a room (0 for ground-floor rooms and when no world is registered). */
export function roomFloorY(roomId: RoomId | string | null | undefined, world: CollisionWorld | null = activeWorld): number {
  if (!world || !roomId) return 0;
  return world.rooms.get(roomId as RoomId)?.floorY ?? 0;
}

/** Name prefix of runtime obstacles (placed floor decorations): replaced as a set by setDynamicObstacles. */
const DYNAMIC_PREFIX = 'DYN_';

/**
 * Replaces the runtime obstacles of one group (e.g. `decor`) in the world: floor decorations such as the
 * camping chair or the claw-machine plush push standing spots away exactly like furniture.
 */
export function setDynamicObstacles(group: string, rects: ObstacleRect[], world: CollisionWorld | null = activeWorld): void {
  if (!world) return;
  const prefix = `${DYNAMIC_PREFIX}${group}:`;
  world.obstacles = world.obstacles.filter((o) => !o.name.startsWith(prefix));
  for (const r of rects) world.obstacles.push({ ...r, name: `${prefix}${r.name}` });
}

/** Sets the outer walkable boundary for outdoor / town agents (`roomId === null`). */
export function setOutdoorBounds(
  bounds: { x0: number; x1: number; z0: number; z1: number } | null,
  world: CollisionWorld | null = activeWorld,
): void {
  if (!world) return;
  world.outdoorBounds = bounds ? { ...bounds } : null;
}

/** Same records as layout.json, measured from a loaded scene (world AABBs via Box3). */
export function layoutBoxesFromObject(root: THREE.Object3D, pattern: RegExp = /^(FURN_|WALL_|ROOM_HIT_)/): LayoutBox[] {
  root.updateMatrixWorld(true);
  const out: LayoutBox[] = [];
  const box = new THREE.Box3();
  const c = new THREE.Vector3();
  const s = new THREE.Vector3();
  root.traverse((obj) => {
    if (!pattern.test(obj.name || '')) return;
    box.setFromObject(obj);
    if (box.isEmpty()) return;
    box.getCenter(c);
    box.getSize(s);
    out.push({ name: obj.name, center: [c.x, c.y, c.z], size: [s.x, s.y, s.z] });
  });
  return out;
}

let activeWorld: CollisionWorld | null = null;

export function setCollisionWorld(world: CollisionWorld | null): void {
  activeWorld = world;
}

export function getCollisionWorld(): CollisionWorld | null {
  return activeWorld;
}

function insideExpanded(r: ObstacleRect, x: number, z: number, radius: number): boolean {
  const eps = 1e-6;
  return x > r.x0 - radius + eps && x < r.x1 + radius - eps && z > r.z0 - radius + eps && z < r.z1 + radius - eps;
}

/** True when obstacle `r` overlaps the standing body height band at `floorY` (always true when `floorY` is unspecified). */
function obstacleOverlapsY(r: ObstacleRect, floorY: number | undefined): boolean {
  if (floorY === undefined || !Number.isFinite(floorY)) return true;
  return r.yMin < floorY + BAND_MAX && r.yMax > floorY + BAND_MIN;
}

function rectInset(rect: { x0: number; x1: number; z0: number; z1: number }, radius: number) {
  // Never let the inset invert a narrow room
  const ix = Math.min(radius, (rect.x1 - rect.x0) / 2);
  const iz = Math.min(radius, (rect.z1 - rect.z0) / 2);
  return { x0: rect.x0 + ix, x1: rect.x1 - ix, z0: rect.z0 + iz, z1: rect.z1 - iz };
}

function resolveBounds(
  roomId: RoomId | null,
  radius: number,
  world: CollisionWorld,
): { x0: number; x1: number; z0: number; z1: number } | null {
  if (roomId) {
    const room = world.rooms.get(roomId);
    return room ? rectInset(room, radius) : null;
  }
  return world.outdoorBounds ? rectInset(world.outdoorBounds, radius) : null;
}

function resolveFloorY(
  pos: XZ & { y?: number },
  roomId: RoomId | null,
  world: CollisionWorld,
  explicitY?: number,
): number | undefined {
  if (explicitY !== undefined && Number.isFinite(explicitY)) return explicitY;
  if (typeof pos.y === 'number' && Number.isFinite(pos.y)) return pos.y;
  if (roomId && world.rooms.has(roomId)) return world.rooms.get(roomId)!.floorY;
  return undefined;
}

/** True when a body of `radius` at (x, z) is inside the room (or outdoor bounds when `roomId === null`) and clear of every obstacle at that elevation. */
export function isWalkable(
  pos: XZ & { y?: number },
  roomId: RoomId | null,
  radius = DEFAULT_RADIUS,
  world: CollisionWorld | null = activeWorld,
  floorY?: number,
): boolean {
  if (!world) return true;
  const b = resolveBounds(roomId, radius, world);
  if (b) {
    const eps = 1e-6;
    if (pos.x < b.x0 - eps || pos.x > b.x1 + eps || pos.z < b.z0 - eps || pos.z > b.z1 + eps) return false;
  }
  const y = resolveFloorY(pos, roomId, world, floorY);
  return !world.obstacles.some((r) => obstacleOverlapsY(r, y) && insideExpanded(r, pos.x, pos.z, radius));
}

/**
 * Nearest safe floor spot: inside the room (or outdoor bounds when `roomId === null`, inset by `radius`)
 * and at least `radius` from every obstacle at the same elevation.
 * Minimal-translation push-out, iterated (an obstacle can push you into another), then a spiral search as
 * a last resort for pockets where push-outs fight each other.
 */
export function clampToWalkable(
  pos: XZ & { y?: number },
  roomId: RoomId | null,
  radius = DEFAULT_RADIUS,
  world: CollisionWorld | null = activeWorld,
  floorY?: number,
): XZ {
  if (!world) return { x: pos.x, z: pos.z };
  const bounds = resolveBounds(roomId, radius, world);
  const y = resolveFloorY(pos, roomId, world, floorY);
  let x = pos.x;
  let z = pos.z;

  for (let iter = 0; iter < 10; iter++) {
    if (bounds) {
      x = Math.min(bounds.x1, Math.max(bounds.x0, x));
      z = Math.min(bounds.z1, Math.max(bounds.z0, z));
    }
    let moved = false;
    for (const r of world.obstacles) {
      if (!obstacleOverlapsY(r, y) || !insideExpanded(r, x, z, radius)) continue;
      const pushes = [
        { d: x - (r.x0 - radius), nx: r.x0 - radius, nz: z },
        { d: r.x1 + radius - x, nx: r.x1 + radius, nz: z },
        { d: z - (r.z0 - radius), nx: x, nz: r.z0 - radius },
        { d: r.z1 + radius - z, nx: x, nz: r.z1 + radius },
      ];
      // Prefer exits that stay inside the bounds
      pushes.sort((a, b) => {
        const ao = bounds && (a.nx < bounds.x0 || a.nx > bounds.x1 || a.nz < bounds.z0 || a.nz > bounds.z1) ? 1 : 0;
        const bo = bounds && (b.nx < bounds.x0 || b.nx > bounds.x1 || b.nz < bounds.z0 || b.nz > bounds.z1) ? 1 : 0;
        return ao - bo || a.d - b.d;
      });
      x = pushes[0].nx;
      z = pushes[0].nz;
      moved = true;
    }
    if (!moved) break;
  }

  if (isWalkable({ x, z, y }, roomId, radius, world, y)) return { x, z };

  // Spiral search around the requested point for the closest valid spot
  for (let ring = 1; ring <= 60; ring++) {
    const r = ring * 0.05;
    const steps = 12 + ring * 2;
    let best: XZ | null = null;
    let bestD = Infinity;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const c = { x: pos.x + Math.cos(a) * r, z: pos.z + Math.sin(a) * r, y };
      if (!isWalkable(c, roomId, radius, world, y)) continue;
      const d = Math.hypot(c.x - pos.x, c.z - pos.z);
      if (d < bestD) {
        bestD = d;
        best = { x: c.x, z: c.z };
      }
    }
    if (best) return best;
  }
  return bounds ? { x: (bounds.x0 + bounds.x1) / 2, z: (bounds.z0 + bounds.z1) / 2 } : { x, z };
}

/** Segment a->b against every obstacle at the same elevation grown by `radius` (slab test). */
export function segmentHitsObstacle(
  a: XZ & { y?: number },
  b: XZ & { y?: number },
  radius = 0,
  world: CollisionWorld | null = activeWorld,
  floorY?: number,
): boolean {
  if (!world) return false;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const y =
    floorY !== undefined && Number.isFinite(floorY)
      ? floorY
      : typeof a.y === 'number' && typeof b.y === 'number'
        ? Math.min(a.y, b.y)
        : typeof a.y === 'number'
          ? a.y
          : typeof b.y === 'number'
            ? b.y
            : undefined;
  for (const r of world.obstacles) {
    if (!obstacleOverlapsY(r, y)) continue;
    let t0 = 0;
    let t1 = 1;
    const slabs: Array<[number, number, number, number]> = [
      [a.x, dx, r.x0 - radius, r.x1 + radius],
      [a.z, dz, r.z0 - radius, r.z1 + radius],
    ];
    let miss = false;
    for (const [p, d, lo, hi] of slabs) {
      if (Math.abs(d) < 1e-9) {
        if (p <= lo || p >= hi) {
          miss = true;
          break;
        }
        continue;
      }
      let ta = (lo - p) / d;
      let tb = (hi - p) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 >= t1) {
        miss = true;
        break;
      }
    }
    if (!miss) return true;
  }
  return false;
}

/** Which room's walk bounds contain the point (raw, not inset). When `y` is given, matches floor elevation too. */
export function roomAt(pos: XZ & { y?: number }, world: CollisionWorld | null = activeWorld): RoomId | null {
  if (!world) return null;
  let best: RoomWalkBounds | null = null;
  let bestDy = Infinity;
  for (const room of world.rooms.values()) {
    if (pos.x < room.x0 || pos.x > room.x1 || pos.z < room.z0 || pos.z > room.z1) continue;
    if (typeof pos.y !== 'number' || !Number.isFinite(pos.y)) return room.roomId;
    const dy = Math.abs(pos.y - room.floorY);
    if (dy < 1.0 && dy < bestDy) {
      bestDy = dy;
      best = room;
    }
  }
  return best?.roomId ?? null;
}

/**
 * Top of the seat under a seat anchor: the FURN box containing (x, z) whose top is closest to the anchor's
 * nominal height (sofa cushion, chair seat...). Falls back to the nominal height.
 */
export function seatSurfaceY(pos: XZ, nominalY: number, world: CollisionWorld | null = activeWorld): number {
  if (!world) return nominalY;
  let best = nominalY;
  let bestD = 0.25;
  for (const f of world.furniture) {
    if (pos.x < f.x0 - 0.02 || pos.x > f.x1 + 0.02 || pos.z < f.z0 - 0.02 || pos.z > f.z1 + 0.02) continue;
    const d = Math.abs(f.yMax - nominalY);
    if (d < bestD) {
      bestD = d;
      best = f.yMax;
    }
  }
  return best;
}

const CHAIR_BY_WAYPOINT: Record<string, string[]> = {
  WP_study_tieba: ['FURN_chair_tieba_seat', 'FURN_chair_tieba'],
  WP_study_host: ['FURN_chair_host_seat', 'FURN_chair_host'],
};

/** Seated desk chair anchor (top of seat cushion) for study chair waypoints. */
export function chairSeatAnchor(
  waypointId: string,
  world: CollisionWorld | null = activeWorld,
): { x: number; y: number; z: number } | null {
  if (!world) return null;
  const names = CHAIR_BY_WAYPOINT[waypointId];
  if (!names) return null;
  let chair: ObstacleRect | undefined;
  for (const name of names) {
    chair = world.furniture.find((f) => f.name === name);
    if (chair) break;
  }
  if (!chair) return null;
  return {
    x: (chair.x0 + chair.x1) / 2,
    y: Math.min(0.46, Math.max(0.32, chair.yMax)),
    z: (chair.z0 + chair.z1) / 2,
  };
}

/** Where a resident lies down: centre of the blanket (or mattress) top of that bedroom's bed. */
export function bedAnchor(
  roomId: RoomId,
  world: CollisionWorld | null = activeWorld,
): { x: number; y: number; z: number } | null {
  if (!world || !roomId.startsWith('bedroom_')) return null;
  const suffix = roomId.slice('bedroom_'.length);
  // layout.json calls the cover "blanket", the remodelled GLB "duvet"; the mattress is always there
  const surface = new RegExp(`^FURN_bed_(blanket|duvet|mattress)_${suffix}$`);
  const boxes = world.furniture.filter((f) => surface.test(f.name));
  const base =
    boxes.find((f) => f.name.includes('_blanket_') || f.name.includes('_duvet_')) ||
    boxes.find((f) => f.name.includes('_mattress_'));
  if (!base) return null;
  const x = (base.x0 + base.x1) / 2;
  const z = (base.z0 + base.z1) / 2;
  // Stand on the highest surface under that spot so the feet never sink into the cover
  const y = Math.max(...boxes.filter((f) => x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1).map((f) => f.yMax), base.yMax);
  return { x, y, z };
}

export interface SeparationAgent extends XZ {
  id: string;
  /** Physical room inside the apartment, or `null` when outdoors / in town / in the hallway */
  roomId: RoomId | null;
  /** Floor elevation in metres (isolates rooftop / hillside terraces and drives height-aware obstacle clamping) */
  y?: number;
  /** Fixed anchor (seated / lying / NPC): acts as an obstacle for others but is never pushed */
  fixed: boolean;
  /** Currently walking/sprinting: yields laterally around standers and sidesteps oncoming walkers */
  moving?: boolean;
  /** Optional per-agent obstacle clearance radius override */
  radius?: number;
  /** Optional per-agent minimum separation distance override */
  minDist?: number;
  /** Optional per-agent max displacement cap per call */
  maxStep?: number;
  /** Optional unit XZ travel heading to break head-on walker deadlocks laterally */
  dirX?: number;
  dirZ?: number;
}

/**
 * Soft repulsion between agents in the same space (Gauss-Seidel relaxation).
 *
 * Works indoors, outdoors in town venues, and across open doorways / corridors while respecting elevation
 * terraces (`|yA - yB| < 0.9m`) and solid walls. Every push is followed by `clampToWalkable`, and whatever
 * a wall or obstacle refused is handed to the other agent so nobody is shoved through furniture or walls.
 * Two fixed anchors never interact.
 */
export function relaxSeparation(
  agents: SeparationAgent[],
  options: { minDist?: number; iterations?: number; maxStep?: number; radius?: number; world?: CollisionWorld | null } = {},
): Map<string, XZ> {
  const defaultMinDist = options.minDist ?? MIN_SEPARATION;
  const iterations = options.iterations ?? 1;
  const defaultMaxStep = options.maxStep ?? Infinity;
  const defaultRadius = options.radius ?? STAND_CLEARANCE;
  const world = options.world === undefined ? activeWorld : options.world;

  const pos = agents.map((a) => ({ x: a.x, z: a.z }));
  const clamp = (i: number) => {
    const a = agents[i];
    const c = clampToWalkable({ x: pos[i].x, z: pos[i].z, y: a.y }, a.roomId, a.radius ?? defaultRadius, world, a.y);
    pos[i].x = c.x;
    pos[i].z = c.z;
  };

  for (let it = 0; it < iterations; it++) {
    let worst = 0;
    for (let i = 0; i < agents.length; i++) {
      for (let j = i + 1; j < agents.length; j++) {
        const A = agents[i];
        const B = agents[j];
        if (A.fixed && B.fixed) continue;
        if (A.y !== undefined && B.y !== undefined && Math.abs(A.y - B.y) >= FLOOR_ISOLATION_Y) continue;
        const pairMinDist = Math.max(A.minDist ?? defaultMinDist, B.minDist ?? defaultMinDist);
        let dx = pos[j].x - pos[i].x;
        let dz = pos[j].z - pos[i].z;
        let d = Math.hypot(dx, dz);
        if (d >= pairMinDist) continue;
        if (A.roomId !== B.roomId) {
          // Two distinct indoor rooms do not push each other; only a corridor/outdoor agent (roomId === null)
          // interacts across an open doorway when a collision world confirms there is no wall between them.
          if ((A.roomId !== null && B.roomId !== null) || !world) continue;
          const pairY =
            A.y !== undefined && B.y !== undefined
              ? Math.min(A.y, B.y)
              : A.y ?? B.y ?? (A.roomId ? roomFloorY(A.roomId, world) : B.roomId ? roomFloorY(B.roomId, world) : undefined);
          if (segmentHitsObstacle(pos[i], pos[j], 0.02, world, pairY)) continue;
        }
        if (d < 1e-6) {
          // Coincident: prefer lateral split perpendicular to a walker's heading, else deterministic angle per pair
          const hx = A.dirX ?? B.dirX;
          const hz = A.dirZ ?? B.dirZ;
          if (hx !== undefined && hz !== undefined && Math.hypot(hx, hz) > 0.1) {
            const side = (i + j) % 2 === 0 ? 1 : -1;
            const len = Math.hypot(hx, hz);
            dx = (-hz / len) * side;
            dz = (hx / len) * side;
          } else {
            const ang = (i * 7 + j * 13) * 2.399963;
            dx = Math.cos(ang);
            dz = Math.sin(ang);
          }
          d = 0;
        } else {
          dx /= d;
          dz /= d;
          // Oncoming walkers: blend a consistent right-hand lateral bias so they pass cleanly instead of deadlocking
          if (A.moving && B.moving && d < pairMinDist * 0.65) {
            const bx = -dz;
            const bz = dx;
            dx += bx * 0.3;
            dz += bz * 0.3;
            const n = Math.hypot(dx, dz) || 1;
            dx /= n;
            dz /= n;
          }
        }
        const overlap = pairMinDist - d;
        worst = Math.max(worst, overlap);
        let wi: number;
        if (A.fixed) wi = 0;
        else if (B.fixed) wi = 1;
        else if (A.moving && !B.moving) wi = 0.72;
        else if (!A.moving && B.moving) wi = 0.28;
        else wi = 0.5;
        const wj = 1 - wi;
        if (wi > 0) {
          pos[i].x -= dx * overlap * wi;
          pos[i].z -= dz * overlap * wi;
          clamp(i);
        }
        if (wj > 0) {
          pos[j].x += dx * overlap * wj;
          pos[j].z += dz * overlap * wj;
          clamp(j);
        }
        // A wall may have refused part of the push: give the remainder to whoever can still move
        const rd = Math.hypot(pos[j].x - pos[i].x, pos[j].z - pos[i].z);
        if (rd < pairMinDist - 1e-4) {
          const rest = pairMinDist - rd;
          if (!B.fixed) {
            pos[j].x += dx * rest;
            pos[j].z += dz * rest;
            clamp(j);
          }
          const rd2 = Math.hypot(pos[j].x - pos[i].x, pos[j].z - pos[i].z);
          if (rd2 < pairMinDist - 1e-4 && !A.fixed) {
            pos[i].x -= dx * (pairMinDist - rd2);
            pos[i].z -= dz * (pairMinDist - rd2);
            clamp(i);
          }
        }
      }
    }
    if (worst < 1e-4) break;
  }

  const out = new Map<string, XZ>();
  agents.forEach((a, i) => {
    let nx = pos[i].x;
    let nz = pos[i].z;
    const mx = nx - a.x;
    const mz = nz - a.z;
    const m = Math.hypot(mx, mz);
    const stepCap = a.maxStep ?? defaultMaxStep;
    if (m > stepCap) {
      nx = a.x + (mx / m) * stepCap;
      nz = a.z + (mz / m) * stepCap;
      if (!a.fixed) ({ x: nx, z: nz } = clampToWalkable({ x: nx, z: nz, y: a.y }, a.roomId, a.radius ?? defaultRadius, world, a.y));
    }
    out.set(a.id, { x: nx, z: nz });
  });
  return out;
}
