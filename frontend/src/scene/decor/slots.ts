import type { DecorSlotType, RoomId } from '@/api/types';
import type { LayoutBox } from '../collision';
import { ROOFTOP_Y } from '../rooftop';

/**
 * Semantic decoration slots (`snapshot.shop.slots[room_id][slot_key]`) -> 3D mount points.
 *
 * The backend only knows slot names and types; the front end owns the coordinates. Every anchor is
 * resolved against the loaded model's real boxes (GLB Box3 at runtime, blender/layout.json in tests):
 *  - surface slots sit on the supporting furniture's `Box3.max.y` at a (u, v) fraction of its footprint;
 *  - wall slots hang flush on the face of the named wall boxes (accent panels included);
 *  - floor slots stand on the room floor at a spot kept clear of furniture and resident standing spots.
 * `ex` / `ez` / `maxH` describe the free world-axis box above the anchor; models are scaled down to fit.
 */

export type SlotMount = 'surface' | 'wall' | 'floor';
export type WallNormal = 'x+' | 'x-' | 'z+' | 'z-';

interface SlotSpecBase {
  type: DecorSlotType;
  /** Free extent along world X / Z and height above the mount point */
  ex: number;
  ez: number;
  maxH: number;
  rotY?: number;
}

interface SurfaceSlotSpec extends SlotSpecBase {
  mount: 'surface';
  /** Supporting furniture names, first found wins */
  surfaces: string[];
  /** Fraction of the support footprint (0 = x0 / z0, 1 = x1 / z1) */
  u: number;
  v: number;
  /** Used when none of the surfaces exists in the loaded model */
  fallback: [number, number, number];
}

interface WallSlotSpec extends SlotSpecBase {
  mount: 'wall';
  /** Boxes whose outermost face along `normal` is the hanging plane (wall + any panel on it) */
  faces: string[];
  normal: WallNormal;
  /** Position along the wall (Z for x± walls, X for z± walls) */
  along: number;
  y: number;
  /** Garland length */
  span: number;
  fallbackFace: number;
}

interface FloorSlotSpec extends SlotSpecBase {
  mount: 'floor';
  x: number;
  z: number;
  y: number;
}

export type SlotSpec = SurfaceSlotSpec | WallSlotSpec | FloorSlotSpec;

/** Resolved anchor: where (and how big) a decoration in that slot is mounted. */
export interface SlotAnchor {
  roomId: RoomId;
  slotKey: string;
  type: DecorSlotType;
  mount: SlotMount;
  x: number;
  y: number;
  z: number;
  /** Model yaw (local +Z = front, or the wall normal for wall slots) */
  rotY: number;
  ex: number;
  ez: number;
  maxH: number;
  /** Wall garland length */
  span?: number;
  /** Supporting furniture (surface slots) / wall faces (wall slots) actually used */
  support?: string[];
  normal?: WallNormal;
}

/** Faces the default (south-east) camera a little, so fronts read from the overview. */
const TOWARD_CAMERA = 0.3;
/** Wall items hang this far off the wall face (no z-fighting, never inside the wall) */
const WALL_GAP = 0.006;

const NORMAL_YAW: Record<WallNormal, number> = { 'z+': 0, 'x+': Math.PI / 2, 'z-': Math.PI, 'x-': -Math.PI / 2 };

const BEDROOMS: Array<{ room: RoomId; s: string; cx: number }> = [
  { room: 'bedroom_claude_a', s: 'claude_a', cx: -4.125 },
  { room: 'bedroom_claude_b', s: 'claude_b', cx: -1.375 },
  { room: 'bedroom_gemini_c', s: 'gemini_c', cx: 1.375 },
  { room: 'bedroom_deepseek_d', s: 'deepseek_d', cx: 4.125 },
];

function bedroomSlots(s: string, cx: number): Record<string, SlotSpec> {
  const dx = cx + 4.125; // offset from bedroom A, every bedroom shares the same furniture layout
  return {
    // Desk against the divider wall: two spots in the free south strip (laptop mid, plant + pencil cup north)
    desk: { mount: 'surface', type: 'desk', surfaces: [`FURN_desk_${s}`], u: 0.717, v: 0.88, ex: 0.16, ez: 0.16, maxH: 0.3, rotY: TOWARD_CAMERA, fallback: [-2.93 + dx, 0.76, -2.4] },
    desk_2: { mount: 'surface', type: 'desk', surfaces: [`FURN_desk_${s}`], u: 0.283, v: 0.674, ex: 0.16, ez: 0.16, maxH: 0.3, rotY: TOWARD_CAMERA, fallback: [-3.13 + dx, 0.76, -2.59] },
    // Top of the wardrobe, in front of the storage box (keepsake shelf); the bedroom roof is 0.5 m above
    shelf: { mount: 'surface', type: 'table', surfaces: [`FURN_wardrobe_${s}`], u: 0.5, v: 0.809, ex: 0.4, ez: 0.34, maxH: 0.45, rotY: TOWARD_CAMERA, fallback: [-3.05 + dx, 1.92, -3.52] },
    // North wall between the art frame and the wardrobe, above the bedside lamp
    wall: { mount: 'wall', type: 'wall', faces: ['WALL_north_outer', `DECO_${s}_accent_wall`], normal: 'z+', along: cx + 0.32, y: 1.82, span: 0.85, fallbackFace: -4.455, ex: 0.85, ez: 0.06, maxH: 0.14 },
    // Pocket between the bed, the nightstand, the wardrobe and the desk chair
    floor_corner: { mount: 'floor', type: 'floor_corner', x: -3.72 + dx, z: -3.45, y: 0, ex: 0.28, ez: 0.28, maxH: 0.6, rotY: TOWARD_CAMERA },
  };
}

export const SLOT_SPECS: Partial<Record<RoomId, Record<string, SlotSpec>>> = {
  living_room: {
    // TV console right of the TV foot, in front of the bezel
    tv_stand: { mount: 'surface', type: 'tv_stand', surfaces: ['FURN_tv_stand'], u: 0.761, v: 0.773, ex: 0.28, ez: 0.16, maxH: 0.3, rotY: 0, fallback: [-0.92, 0.42, 0.42] },
    coffee_table: { mount: 'surface', type: 'table', surfaces: ['FURN_coffee_table'], u: 0.209, v: 0.5, ex: 0.3, ez: 0.4, maxH: 0.3, rotY: TOWARD_CAMERA, fallback: [-1.22, 0.375, 2.06] },
    // Dining table corner (the fruit bowl owns the centre)
    shelf_table: { mount: 'surface', type: 'table', surfaces: ['FURN_dining_table'], u: 0.178, v: 0.189, ex: 0.26, ez: 0.3, maxH: 0.3, rotY: TOWARD_CAMERA, fallback: [0.86, 0.76, 3.27] },
    // Left end of the TV console
    side_desk: { mount: 'surface', type: 'desk', surfaces: ['FURN_tv_stand'], u: 0.076, v: 0.773, ex: 0.2, ez: 0.16, maxH: 0.25, rotY: TOWARD_CAMERA, fallback: [-2.18, 0.42, 0.42] },
    // Header of the balcony glass wall, north and south halves (the bathroom partition already carries the
    // cork photo wall, wall-decals.ts); two garlands read as one long string of lights
    wall_left: { mount: 'wall', type: 'wall', faces: ['WALL_balcony_glass_1'], normal: 'x+', along: 3.08, y: 2.0, span: 0.78, fallbackFace: -3.18, ex: 0.06, ez: 0.78, maxH: 0.14 },
    wall_right: { mount: 'wall', type: 'wall', faces: ['WALL_balcony_glass_1'], normal: 'x+', along: 4.02, y: 2.0, span: 0.78, fallbackFace: -3.18, ex: 0.06, ez: 0.78, maxH: 0.14 },
    // Honor plaque (weekly learning star): between the two garlands on the glass wall, lower down so it never
    // overlaps them. The backend may use any wall slot; this one is what an unknown slot name falls back to.
    honor_wall: { mount: 'wall', type: 'wall', faces: ['WALL_balcony_glass_1'], normal: 'x+', along: 3.56, y: 1.62, span: 0.5, fallbackFace: -3.18, ex: 0.06, ez: 0.5, maxH: 0.34 },
    // Behind the sofa, east of the floor lamp
    floor_corner: { mount: 'floor', type: 'floor_corner', x: -2.25, z: 4.2, y: 0, ex: 0.4, ez: 0.4, maxH: 0.9, rotY: 0.4 },
  },
  study: {
    // Tieba desk, front-left (desk lamp behind, keyboard to the right)
    study_desk: { mount: 'surface', type: 'desk', surfaces: ['FURN_desk_tieba_top'], u: 0.135, v: 0.803, ex: 0.16, ez: 0.2, maxH: 0.25, rotY: TOWARD_CAMERA, fallback: [3.44, 0.765, 0.6] },
    study_wall: { mount: 'wall', type: 'wall', faces: ['WALL_east_mid_1'], normal: 'x+', along: 1.05, y: 0.98, span: 1.1, fallbackFace: 2.25, ex: 0.06, ez: 1.1, maxH: 0.14 },
    study_corner: { mount: 'floor', type: 'floor_corner', x: 4.27, z: 1.74, y: 0, ex: 0.28, ez: 0.28, maxH: 0.8, rotY: TOWARD_CAMERA },
  },
  kitchen: {
    counter: { mount: 'surface', type: 'table', surfaces: ['FURN_counter_top', 'FURN_counter'], u: 0.853, v: 0.484, ex: 0.22, ez: 0.26, maxH: 0.35, rotY: TOWARD_CAMERA, fallback: [5.2, 0.875, 2.36] },
  },
  balcony: {
    // Floor beside the glass, east of the planter: camping chair spot
    balcony_rail: { mount: 'floor', type: 'balcony', x: -3.62, z: 3.35, y: 0, ex: 0.5, ez: 0.5, maxH: 1.0, rotY: -0.5 },
    balcony_table: { mount: 'surface', type: 'desk', surfaces: ['FURN_balcony_side_table'], u: 0.263, v: 0.184, ex: 0.12, ez: 0.12, maxH: 0.3, rotY: TOWARD_CAMERA, fallback: [-5.19, 0.45, 2.28] },
    balcony_wall: { mount: 'wall', type: 'wall', faces: ['WALL_west_outer'], normal: 'x+', along: 3.0, y: 1.75, span: 1.2, fallbackFace: -5.46, ex: 0.06, ez: 1.2, maxH: 0.14 },
  },
  rooftop_terrace: {
    roof_table: { mount: 'surface', type: 'table', surfaces: ['FURN_roof_tea_table'], u: 0.25, v: 0.5, ex: 0.24, ez: 0.3, maxH: 0.35, rotY: TOWARD_CAMERA, fallback: [3.25, ROOFTOP_Y + 0.42, -5.95] },
    roof_deck: { mount: 'floor', type: 'balcony', x: 1.85, z: -4.98, y: ROOFTOP_Y, ex: 0.5, ez: 0.5, maxH: 1.0, rotY: 0.6 },
    roof_wall: { mount: 'wall', type: 'wall', faces: ['WALL_roof_parapet_n'], normal: 'z+', along: 3.4, y: ROOFTOP_Y + 0.86, span: 1.3, fallbackFace: -6.87, ex: 1.3, ez: 0.06, maxH: 0.14 },
  },
};
for (const b of BEDROOMS) SLOT_SPECS[b.room] = bedroomSlots(b.s, b.cx);

/** Every slot type the backend may use */
export const SLOT_TYPES: DecorSlotType[] = ['desk', 'table', 'tv_stand', 'wall', 'floor_corner', 'balcony'];

/** Slot types that can host an item of a given slot type when the exact slot is unknown (best first). */
const COMPATIBLE: Record<DecorSlotType, DecorSlotType[]> = {
  desk: ['desk', 'table', 'tv_stand'],
  table: ['table', 'desk', 'tv_stand'],
  tv_stand: ['tv_stand', 'table', 'desk'],
  wall: ['wall'],
  floor_corner: ['floor_corner', 'balcony'],
  balcony: ['balcony', 'floor_corner'],
};

export function compatibleSlotTypes(type: string): DecorSlotType[] {
  return COMPATIBLE[type as DecorSlotType] || ['desk', 'table', 'tv_stand'];
}

type BoxIndex = Map<string, LayoutBox>;

function indexBoxes(boxes: LayoutBox[]): BoxIndex {
  const idx: BoxIndex = new Map();
  for (const b of boxes) if (b.center && b.size && !idx.has(b.name)) idx.set(b.name, b);
  return idx;
}

function resolveSpec(roomId: RoomId, slotKey: string, spec: SlotSpec, idx: BoxIndex): SlotAnchor {
  const base = { roomId, slotKey, type: spec.type, mount: spec.mount, ex: spec.ex, ez: spec.ez, maxH: spec.maxH };
  if (spec.mount === 'surface') {
    const name = spec.surfaces.find((n) => idx.has(n));
    if (!name) {
      const [x, y, z] = spec.fallback;
      return { ...base, x, y, z, rotY: spec.rotY ?? 0 };
    }
    const b = idx.get(name)!;
    const x0 = b.center[0] - b.size[0] / 2;
    const z0 = b.center[2] - b.size[2] / 2;
    return {
      ...base,
      x: x0 + b.size[0] * spec.u,
      y: b.center[1] + b.size[1] / 2,
      z: z0 + b.size[2] * spec.v,
      rotY: spec.rotY ?? 0,
      support: [name],
    };
  }
  if (spec.mount === 'wall') {
    const found = spec.faces.filter((n) => idx.has(n));
    const axis = spec.normal[0] === 'x' ? 0 : 2;
    const sign = spec.normal[1] === '+' ? 1 : -1;
    let face = spec.fallbackFace;
    if (found.length) {
      face = sign > 0 ? -Infinity : Infinity;
      for (const n of found) {
        const b = idx.get(n)!;
        const f = b.center[axis] + (sign * b.size[axis]) / 2;
        face = sign > 0 ? Math.max(face, f) : Math.min(face, f);
      }
    }
    const off = face + sign * WALL_GAP;
    const x = axis === 0 ? off : spec.along;
    const z = axis === 2 ? off : spec.along;
    return { ...base, x, y: spec.y, z, rotY: NORMAL_YAW[spec.normal], span: spec.span, support: found, normal: spec.normal };
  }
  return { ...base, x: spec.x, y: spec.y, z: spec.z, rotY: spec.rotY ?? 0 };
}

/** room -> slot key -> anchor, resolved against the given model boxes. */
export type SlotAnchorMap = Map<RoomId, Map<string, SlotAnchor>>;

export function buildSlotAnchors(boxes: LayoutBox[]): SlotAnchorMap {
  const idx = indexBoxes(boxes);
  const out: SlotAnchorMap = new Map();
  for (const [roomId, slots] of Object.entries(SLOT_SPECS) as Array<[RoomId, Record<string, SlotSpec>]>) {
    const m = new Map<string, SlotAnchor>();
    for (const [key, spec] of Object.entries(slots)) m.set(key, resolveSpec(roomId, key, spec, idx));
    out.set(roomId, m);
  }
  return out;
}

/**
 * Anchor for a (room, slot) pair. Unknown slot names (a backend that adds slots later) fall back to a known
 * slot of a compatible type in the same room that is not in `taken`; returns null only for unknown rooms /
 * rooms without any compatible slot.
 */
export function anchorForSlot(
  anchors: SlotAnchorMap,
  roomId: string | null | undefined,
  slotKey: string | null | undefined,
  type: string,
  taken: ReadonlySet<string> = new Set(),
): SlotAnchor | null {
  if (!roomId) return null;
  const room = anchors.get(roomId as RoomId);
  if (!room) return null;
  const exact = slotKey ? room.get(slotKey) : undefined;
  if (exact && !taken.has(`${roomId}/${exact.slotKey}`)) return exact;
  for (const t of compatibleSlotTypes(type)) {
    for (const a of room.values()) {
      if (a.type === t && !taken.has(`${roomId}/${a.slotKey}`)) return a;
    }
  }
  return exact ?? null;
}

/** World AABB of a mounted model of local size (w, d, h) at `scale` and the anchor's yaw. */
export function mountedBounds(anchor: SlotAnchor, w: number, d: number, h: number, scale: number) {
  const c = Math.abs(Math.cos(anchor.rotY));
  const s = Math.abs(Math.sin(anchor.rotY));
  const ex = (w * c + d * s) * scale;
  const ez = (w * s + d * c) * scale;
  if (anchor.mount === 'wall') {
    // Hangs from the anchor: the back plane is the wall face, depth goes along the normal. The garland is
    // stretched along the wall only (`scale` = length factor); bulbs keep their size.
    const n = anchor.normal ?? 'z+';
    const depth = d;
    const len = w * scale;
    h /= scale;
    const x0 = n === 'x+' ? anchor.x : n === 'x-' ? anchor.x - depth : anchor.x - len / 2;
    const x1 = n === 'x+' ? anchor.x + depth : n === 'x-' ? anchor.x : anchor.x + len / 2;
    const z0 = n === 'z+' ? anchor.z : n === 'z-' ? anchor.z - depth : anchor.z - len / 2;
    const z1 = n === 'z+' ? anchor.z + depth : n === 'z-' ? anchor.z : anchor.z + len / 2;
    return { x0, x1, z0, z1, y0: anchor.y - h * scale, y1: anchor.y };
  }
  return { x0: anchor.x - ex / 2, x1: anchor.x + ex / 2, z0: anchor.z - ez / 2, z1: anchor.z + ez / 2, y0: anchor.y, y1: anchor.y + h * scale };
}

/** Largest uniform scale (<= 1) that fits a model of local size (w, d, h) into the slot's free box. */
export function fitScale(anchor: SlotAnchor, w: number, d: number, h: number): number {
  if (anchor.mount === 'wall') {
    return Math.max(0.3, Math.min(1.6, (anchor.span ?? w) / Math.max(0.01, w)));
  }
  const c = Math.abs(Math.cos(anchor.rotY));
  const s = Math.abs(Math.sin(anchor.rotY));
  const ex = w * c + d * s;
  const ez = w * s + d * c;
  return Math.min(1, anchor.ex / ex, anchor.ez / ez, anchor.maxH / Math.max(0.01, h));
}
