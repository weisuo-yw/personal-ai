/**
 * Single source of truth for the Terrarium v2.2 "Terrarium Block" hillside town layout.
 * Audited against `terrarium-spatial-audit` (SE camera +X/+Y/+Z, 2R+T≈620mm stairs,
 * outward entry-door sweep clearance, rooftop post grounding to Z=-8.2, 6.8m central vista).
 *
 * Apartment (`apartment.glb`) stays untouched at origin (0, 0, 0); the hillside steps DOWN toward +Z.
 *
 * v4 "ring" layout: the buildings now surround the apartment instead of lining up south of it
 * (library north-east, cafe west, store on the west side of the front yard) and every other position a future
 * venue may take is a named slot (`TOWN_SLOTS`). Rules, metrics and the decision record:
 * docs/town-layout-principles.md; the numbers are produced by `src/scene/town/layout-metrics.ts`.
 */

/** Plan box of the cutaway town base (town_base.glb): every building and slot must stand inside it. Exported to Blender. */
export const TOWN_BASE_BOX = { x: [-15.0, 16.5], z: [-18.6, 25.5] } as const;

/** Default buildings that stand on a reserved slot (`SLOT_MODULES`); one per slot, built batch by batch. */
export type TownSlotModuleKey =
  | 'venue_parcel'
  | 'venue_flea'
  | 'venue_workshop'
  | 'venue_nightmarket'
  | 'venue_arcade'
  | 'venue_pocket'
  | 'venue_popup';

export type TownModuleKey =
  | 'town_base'
  | 'venue_cafe'
  | 'venue_library'
  | 'venue_store'
  | 'tpl_outdoor_park'
  | 'tpl_cozy_shop'
  | 'tpl_quiet_corner'
  | TownSlotModuleKey;

export interface TownCameraPreset {
  target: [number, number, number];
  offset: [number, number, number];
  shadowHalfExtent: number;
}

export interface VenueModulePlacement {
  module: TownModuleKey;
  glbPath: string;
  position: [number, number, number];
  footprint: [number, number];
  maxHeight: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Reserved slots: the named places where a new venue (or a dynamic template) may stand.
// ---------------------------------------------------------------------------------------------------------------

/** back = north back yard, plateau = apartment plateau (Y 0), yard = front yard (Y -0.8), street = lower street. */
export type TownSlotRing = 'back' | 'plateau' | 'yard' | 'street';
/** What may stand on a slot: any venue module, or one of the three dynamic scene templates. */
export type TownSlotAccepts = 'venue' | 'outdoor_park' | 'cozy_shop' | 'quiet_corner';
export type TownTemplateKind = 'outdoor_park' | 'cozy_shop' | 'quiet_corner';
export type TownSlotId = 'n1' | 'n2' | 'e1' | 'ye' | 's1' | 's2' | 's3';

export interface TownSlot {
  id: TownSlotId;
  ring: TownSlotRing;
  label: string;
  /** Module origin (centre of the footprint in x/z, ground height in y); same convention as `TOWN_MODULES`. */
  origin: [number, number, number];
  /** Plan footprint [x, z] a module may use. */
  footprint: [number, number];
  /** Tallest roof allowed so the SE camera still sees the apartment cut-away and the porch (see layout-metrics `maxSafeHeight`). */
  maxHeight: number;
  /** Side the entrance must face: venue modules keep their fixed orientation, so this is where the door ends up. */
  facing: 'N' | 'S' | 'E' | 'W';
  /** Outdoor waypoint (in town_base.glb) a new module's door connects to. */
  linkWaypoint: string;
  accepts: TownSlotAccepts[];
  /** How many modules may share the slot (dynamic templates are single instance for now). */
  capacity: 1;
}

export const TOWN_SLOTS: Record<TownSlotId, TownSlot> = {
  n1: {
    id: 'n1',
    ring: 'back',
    label: '后院西槽 · 桌游吧/街机厅（小店模板顶替）',
    origin: [-9.5, 0, -14.2],
    footprint: [8.0, 8.0],
    maxHeight: 4.2,
    facing: 'S',
    linkWaypoint: 'WP_TOWN_slot_n1',
    accepts: ['outdoor_park', 'cozy_shop', 'quiet_corner', 'venue'],
    capacity: 1,
  },
  n2: {
    id: 'n2',
    ring: 'back',
    label: '后院中槽 · 手作工坊/暗房（静角模板顶替）',
    origin: [0, 0, -14.2],
    footprint: [7.2, 7.2],
    maxHeight: 4.2,
    facing: 'S',
    linkWaypoint: 'WP_TOWN_slot_n2',
    accepts: ['cozy_shop', 'quiet_corner', 'venue'],
    capacity: 1,
  },
  e1: {
    id: 'e1',
    ring: 'plateau',
    label: '东侧口袋槽 · 跳蚤市场/布告栏（贴图书馆）',
    origin: [13.0, 0, 3.5],
    footprint: [5.0, 5.0],
    maxHeight: 2.4,
    facing: 'W',
    linkWaypoint: 'WP_TOWN_slot_e1',
    accepts: ['venue'],
    capacity: 1,
  },
  ye: {
    id: 'ye',
    ring: 'yard',
    label: '前院东槽 · 夜市大排档/社区厨房',
    origin: [12.0, -0.8, 9.2],
    footprint: [5.0, 3.6],
    maxHeight: 2.4,
    facing: 'W',
    linkWaypoint: 'WP_TOWN_slot_ye',
    accepts: ['venue'],
    capacity: 1,
  },
  s1: {
    id: 's1',
    ring: 'street',
    label: '街西槽 · 快递驿站/漂流信箱（下排广场西）',
    origin: [-7.0, -1.6, 16.1],
    footprint: [6.8, 5.8],
    maxHeight: 2.9,
    facing: 'E',
    linkWaypoint: 'WP_TOWN_slot_s1',
    accepts: ['venue'],
    capacity: 1,
  },
  s2: {
    id: 's2',
    ring: 'street',
    label: '街东槽 · 快闪空地（公园模板顶替）',
    // Open-air only: the park's tallest tree is 3.4 m, which the occlusion check allows here (safe height 6 m),
    // but no enclosed building may take a slot this tall on the camera side (see the SE camera rule test).
    origin: [7.6, -1.6, 15.8],
    footprint: [8.0, 8.0],
    maxHeight: 3.4,
    facing: 'S',
    linkWaypoint: 'WP_TOWN_slot_s2',
    accepts: ['outdoor_park', 'quiet_corner'],
    capacity: 1,
  },
  s3: {
    id: 's3',
    ring: 'street',
    label: '街角西槽 · 口袋公园',
    origin: [-7.8, -2.0, 22.4],
    footprint: [5.4, 4.0],
    maxHeight: 2.4,
    facing: 'E',
    linkWaypoint: 'WP_TOWN_slot_s3',
    accepts: ['venue'],
    capacity: 1,
  },
};

/** Paved ring road around the apartment (plateau Y = 0), as plan rectangles [x0, x1, z0, z1]. Blender paves exactly these; the lanes butt against each other (no overlap: overlapping slabs z-fight). */
export const TOWN_RING_LANES: Record<string, [number, number, number, number]> = {
  back: [-10.4, 8.0, -10.1, -8.7],
  east: [6.4, 8.0, -8.7, -1.7],
  west: [-7.6, -6.0, -8.7, 4.6],
};

/** The slot each dynamic scene template stands on (one instance per template kind). */
export const TEMPLATE_SLOT_DEFAULT: Record<TownTemplateKind, TownSlotId> = {
  // Low open-air park in front, enclosed shop next to the west cafe/store, quiet corner behind the apartment
  outdoor_park: 's2',
  cozy_shop: 'n1',
  quiet_corner: 'n2',
};

function templateOrigin(kind: TownTemplateKind): [number, number, number] {
  return [...TOWN_SLOTS[TEMPLATE_SLOT_DEFAULT[kind]].origin];
}

// ---------------------------------------------------------------------------------------------------------------
// Default buildings on the reserved slots ("默认入驻、模板顶替")
// ---------------------------------------------------------------------------------------------------------------

export interface SlotModuleSpec {
  slot: TownSlotId;
  label: string;
  /** Plan footprint [x, z]; at least 0.3 m inside the slot edge on every side. */
  footprint: [number, number];
  /** Tallest point of the model (roof, awning, lamp). */
  maxHeight: number;
  /** false = open-air (stalls, canopy, park furniture): no closed walls that could hide residents from the SE camera. */
  enclosed: boolean;
  /**
   * Module-local waypoints (offset from the slot origin; y is the paving top). The first entry is the door / entry and
   * links to the slot's `linkWaypoint`; the rest chain from it. blender/town_<x>.py places the same empties from
   * blender/town_layout.json, so the GLB and the nav graph cannot drift apart.
   */
  waypoints: Record<string, [number, number, number]>;
}

/**
 * The building each reserved slot shows by default. A dynamic template standing on the same slot
 * (`TEMPLATE_SLOT_DEFAULT`) replaces it while an approved venue uses that template; see `resolveSlotOccupancy`.
 * The GLBs carry no HIT_VENUE_* box: TownController generates one from each module's mesh bounds at load and binds
 * it to `SLOT_MODULE_VENUE_ID`, so the buildings click-to-focus like the hand-placed venues.
 */
export const SLOT_MODULES: Record<TownSlotModuleKey, SlotModuleSpec> = {
  venue_parcel: {
    slot: 's1',
    label: '快递驿站 / 漂流信箱',
    footprint: [6.2, 5.2],
    maxHeight: 2.4,
    enclosed: false,
    waypoints: {
      WP_parcel_door: [2.4, 0.06, 0.5],
      WP_parcel_lockers: [-1.6, 0.06, 0.1],
      WP_parcel_letters: [0.9, 0.06, 1.5],
    },
  },
  venue_flea: {
    slot: 'e1',
    label: '跳蚤市场 / 社区布告栏',
    footprint: [4.4, 4.4],
    maxHeight: 2.4,
    enclosed: false,
    waypoints: {
      WP_flea_entry: [-1.7, 0.04, 0.4],
      WP_flea_board: [-0.6, 0.04, -1.0],
      WP_flea_stall: [0.6, 0.04, 0.6],
    },
  },
  // Enclosed: a closed workshop behind the apartment (north ring, slot limit 4.2 m). Shares n2 with quiet_corner.
  venue_workshop: {
    slot: 'n2',
    label: '手作工坊 / 暗房',
    footprint: [6.6, 6.6],
    maxHeight: 2.9,
    enclosed: true,
    waypoints: {
      WP_workshop_door: [0.6, 0.04, 1.5],
      WP_workshop_bench: [-1.6, 0.04, 1.85],
      WP_workshop_photos: [2.2, 0.04, 1.95],
    },
  },
  venue_nightmarket: {
    slot: 'ye',
    label: '夜市大排档 / 社区厨房',
    footprint: [4.4, 3.0],
    maxHeight: 2.4,
    enclosed: false,
    waypoints: {
      WP_nightmarket_entry: [-1.7, 0.04, 0.0],
      WP_nightmarket_table: [-0.4, 0.04, 0.15],
      WP_nightmarket_stove: [0.8, 0.04, 0.2],
    },
  },
  // Enclosed: flat-roof game room on the back ring (slot limit 4.2 m), claw machines + a board-game table out front.
  // Shares n1 with cozy_shop.
  venue_arcade: {
    slot: 'n1',
    label: '桌游吧 / 街机厅',
    footprint: [7.0, 7.0],
    maxHeight: 2.9,
    enclosed: true,
    waypoints: {
      WP_arcade_door: [0.0, 0.04, 1.0],
      WP_arcade_claw: [-1.5, 0.04, 2.2],
      WP_arcade_table: [0.9, 0.04, 2.6],
    },
  },
  // Open-air, low (<= 2.0): lawn, bench, bird bath and a small tree on the street corner below the lower plaza.
  venue_pocket: {
    slot: 's3',
    label: '口袋公园',
    footprint: [4.8, 3.4],
    maxHeight: 2.0,
    enclosed: false,
    waypoints: {
      WP_pocket_entry: [2.0, 0.04, -0.3],
      WP_pocket_bench: [-0.7, 0.04, -0.3],
      WP_pocket_bath: [0.7, 0.04, 0.75],
    },
  },
  // Open-air pop-up plaza (seasonal market: tents north, a small stage east). s2 takes no enclosed building, and
  // shares the slot with the outdoor_park template.
  venue_popup: {
    slot: 's2',
    label: '快闪空地（季节轮换）',
    footprint: [6.6, 6.4],
    maxHeight: 2.4,
    enclosed: false,
    waypoints: {
      WP_popup_entry: [-2.9, 0.04, -0.2],
      WP_popup_stalls: [0.2, 0.04, -0.7],
      WP_popup_stage: [0.9, 0.04, 1.5],
    },
  },
};

/**
 * Venue id each default slot building answers to when clicked at L0 (generated HIT_VENUE_<id> box, see
 * TownController). The three v2.8 work sites use the backend's venue ids, so clicking them focuses the same venue
 * residents are sent to for a shift; the others are town-only ids until the backend has those venue kinds.
 */
export const SLOT_MODULE_VENUE_ID: Record<TownSlotModuleKey, string> = {
  venue_parcel: 'parcel_station',
  venue_flea: 'flea_market',
  venue_workshop: 'workshop',
  venue_nightmarket: 'night_stall',
  venue_arcade: 'arcade',
  venue_pocket: 'pocket_park',
  venue_popup: 'popup_plaza',
};

/** Display name of every slot building's venue id (hover card / venue picker fallback when the backend has no venue). */
export const SLOT_VENUE_LABELS: Record<string, string> = Object.fromEntries(
  (Object.keys(SLOT_MODULE_VENUE_ID) as TownSlotModuleKey[]).map((key) => [SLOT_MODULE_VENUE_ID[key], SLOT_MODULES[key].label]),
);

/** Slot id -> its default building (only the slots whose building exists so far). */
export const SLOT_DEFAULT_MODULE: Partial<Record<TownSlotId, TownSlotModuleKey>> = Object.fromEntries(
  (Object.entries(SLOT_MODULES) as Array<[TownSlotModuleKey, SlotModuleSpec]>).map(([key, m]) => [m.slot, key]),
);

function slotModulePlacement(key: TownSlotModuleKey): VenueModulePlacement {
  const m = SLOT_MODULES[key];
  return {
    module: key,
    glbPath: `/assets/models/${key}.glb`,
    position: [...TOWN_SLOTS[m.slot].origin],
    footprint: [...m.footprint],
    maxHeight: m.maxHeight,
  };
}

/** World-space waypoints of every slot building (module-local offsets + slot origin). */
function slotModuleWaypoints(): Record<string, [number, number, number]> {
  const out: Record<string, [number, number, number]> = {};
  for (const m of Object.values(SLOT_MODULES)) {
    const [ox, oy, oz] = TOWN_SLOTS[m.slot].origin;
    for (const [id, [x, y, z]] of Object.entries(m.waypoints)) out[id] = [+(ox + x).toFixed(3), +(oy + y).toFixed(3), +(oz + z).toFixed(3)];
  }
  return out;
}

/** Door -> slot link waypoint, then every other waypoint of the building hangs off its door. */
function slotModuleEdges(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const m of Object.values(SLOT_MODULES)) {
    const [door, ...rest] = Object.keys(m.waypoints);
    out.push([TOWN_SLOTS[m.slot].linkWaypoint, door]);
    for (const id of rest) out.push([door, id]);
  }
  return out;
}

export interface SlotOccupancy {
  /** Template modules to show (an approved venue uses that template). */
  templates: Record<TownTemplateKind, boolean>;
  /** Default building of each slot: shown unless a template took its slot. */
  modules: Partial<Record<TownSlotModuleKey, boolean>>;
  /** Pad + sign of each slot: shown only when nothing stands on it (no template, no loaded default building). */
  pads: Record<TownSlotId, boolean>;
}

/**
 * What stands on every reserved slot. `occupied`: template kinds an approved venue uses; `loaded`: default buildings
 * whose GLB actually loaded (a missing GLB keeps the slot's pad + sign instead of an empty spot).
 */
export function resolveSlotOccupancy(
  occupied: Record<TownTemplateKind, boolean>,
  loaded: ReadonlySet<TownSlotModuleKey>,
): SlotOccupancy {
  const templateOnSlot = new Map<TownSlotId, boolean>();
  for (const kind of Object.keys(TEMPLATE_SLOT_DEFAULT) as TownTemplateKind[]) {
    const slot = TEMPLATE_SLOT_DEFAULT[kind];
    templateOnSlot.set(slot, (templateOnSlot.get(slot) ?? false) || occupied[kind]);
  }
  const modules: Partial<Record<TownSlotModuleKey, boolean>> = {};
  const pads = {} as Record<TownSlotId, boolean>;
  for (const id of Object.keys(TOWN_SLOTS) as TownSlotId[]) {
    const template = templateOnSlot.get(id) ?? false;
    const key = SLOT_DEFAULT_MODULE[id];
    if (key) modules[key] = !template;
    pads[id] = !template && !(key && loaded.has(key));
  }
  return { templates: { ...occupied }, modules, pads };
}

/** Exact world-space module origins matching docs/blender-town-handoff.md (v2 audited, v4 ring layout). */
export const TOWN_MODULES: Record<TownModuleKey, VenueModulePlacement> = {
  town_base: {
    module: 'town_base',
    glbPath: '/assets/models/town_base.glb',
    position: [0, 0, 0],
    // X [-15.0, 16.5] x Z [-18.6, 25.5] cutaway box (v3 was 25.0 x 33.7)
    footprint: [31.5, 44.1],
    maxHeight: 2.4,
  },
  venue_cafe: {
    module: 'venue_cafe',
    glbPath: '/assets/models/venue_cafe.glb',
    position: [-11.4, 0, 1.2],
    footprint: [6.8, 5.8],
    maxHeight: 2.9,
  },
  venue_library: {
    module: 'venue_library',
    glbPath: '/assets/models/venue_library.glb',
    position: [12.6, 0, -6.4],
    footprint: [7.2, 6.0],
    maxHeight: 2.9,
  },
  venue_store: {
    module: 'venue_store',
    glbPath: '/assets/models/venue_store.glb',
    position: [-11.0, -0.8, 9.2],
    footprint: [5.4, 4.0],
    maxHeight: 2.4,
  },
  tpl_outdoor_park: {
    module: 'tpl_outdoor_park',
    glbPath: '/assets/models/tpl_outdoor_park.glb',
    position: templateOrigin('outdoor_park'),
    footprint: [8.0, 8.0],
    // tallest tree (FOLIAGE_tpl_park_tree_w) measured in tpl_outdoor_park.glb
    maxHeight: 3.4,
  },
  tpl_cozy_shop: {
    module: 'tpl_cozy_shop',
    glbPath: '/assets/models/tpl_cozy_shop.glb',
    position: templateOrigin('cozy_shop'),
    footprint: [7.0, 6.5],
    maxHeight: 2.8,
  },
  tpl_quiet_corner: {
    module: 'tpl_quiet_corner',
    glbPath: '/assets/models/tpl_quiet_corner.glb',
    position: templateOrigin('quiet_corner'),
    footprint: [7.0, 7.0],
    maxHeight: 3.0,
  },
  // Default buildings on the reserved slots: origin = slot origin (see SLOT_MODULES)
  venue_parcel: slotModulePlacement('venue_parcel'),
  venue_flea: slotModulePlacement('venue_flea'),
  venue_workshop: slotModulePlacement('venue_workshop'),
  venue_nightmarket: slotModulePlacement('venue_nightmarket'),
  venue_arcade: slotModulePlacement('venue_arcade'),
  venue_pocket: slotModulePlacement('venue_pocket'),
  venue_popup: slotModulePlacement('venue_popup'),
};

export const TEMPLATE_TO_MODULE: Record<string, TownModuleKey> = {
  outdoor_park: 'tpl_outdoor_park',
  cozy_shop: 'tpl_cozy_shop',
  quiet_corner: 'tpl_quiet_corner',
};

/** Module key of a dynamic template kind and back. */
export const MODULE_TO_TEMPLATE: Partial<Record<TownModuleKey, TownTemplateKind>> = {
  tpl_outdoor_park: 'outdoor_park',
  tpl_cozy_shop: 'cozy_shop',
  tpl_quiet_corner: 'quiet_corner',
};

/** Camera target of a dynamic template preset: its slot origin, raised to look at the interior. */
function presetTarget(kind: TownTemplateKind, lift: number): [number, number, number] {
  const [x, y, z] = templateOrigin(kind);
  return [x, y + lift, z];
}

/** Camera presets for L0 Hub and each L1 venue / template (FOV=28° scaled in engine.ts). */
export const TOWN_CAMERA_PRESETS: Record<string, TownCameraPreset> = {
  L0_HUB: {
    // v4 ring layout: the box is 31.5 x 44.1 m, so the hub frames its centre from further away
    target: [0.8, -0.8, 4.0],
    offset: [27.0, 26.5, 31.0],
    shadowHalfExtent: 26,
  },
  apartment: {
    target: [0, 0.7, 0.2],
    offset: [8.6, 7.5, 10.4],
    shadowHalfExtent: 8.5,
  },
  front_yard: {
    target: [0, -0.4, 8.8],
    offset: [6.8, 6.4, 8.0],
    shadowHalfExtent: 9,
  },
  cafe_corner: {
    target: [-11.4, 0.8, 1.2],
    offset: [5.8, 5.4, 6.8],
    shadowHalfExtent: 7.5,
  },
  community_library: {
    target: [12.6, 0.8, -6.4],
    offset: [6.0, 5.5, 7.0],
    shadowHalfExtent: 7.5,
  },
  convenience_store: {
    target: [-11.0, -0.4, 9.2],
    offset: [5.6, 5.0, 6.6],
    shadowHalfExtent: 7.0,
  },
  outdoor_park: {
    target: presetTarget('outdoor_park', 0.6),
    offset: [6.4, 5.8, 7.4],
    shadowHalfExtent: 7.5,
  },
  cozy_shop: {
    target: presetTarget('cozy_shop', 0.7),
    offset: [6.0, 5.4, 7.0],
    shadowHalfExtent: 7.5,
  },
  quiet_corner: {
    target: presetTarget('quiet_corner', 0.6),
    offset: [6.2, 5.6, 7.2],
    shadowHalfExtent: 7.5,
  },
};

/** SE view direction of the hand-tuned L1 venue presets (cafe / library / store all sit close to it). */
const FOCUS_DIR: [number, number, number] = (() => {
  const [x, y, z] = [5.8, 5.4, 6.8];
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
})();

/**
 * L1 focus preset fitted to a building's world bounds, for venues without a hand-tuned TOWN_CAMERA_PRESETS entry
 * (the default slot buildings). Distance grows with the plan half-diagonal R and height h: 2.0 R + 1.0 + 0.3 h
 * reproduces the tuned presets (cafe 10.8 vs 10.4, apartment 16.7 vs 15.6), clamped to 9..16 m so a small kiosk is
 * not filled edge to edge and a big one is not lost; the target sits at 35 % of the height so the roofline stays in frame.
 */
export function fitFocusPreset(
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): TownCameraPreset {
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const h = Math.max(0.5, max[1] - min[1]);
  const r = Math.hypot((max[0] - min[0]) / 2, (max[2] - min[2]) / 2);
  const dist = Math.min(16, Math.max(9, 2.0 * r + 1.0 + 0.3 * h));
  const round = (v: number) => +v.toFixed(2);
  return {
    target: [round(cx), round(min[1] + h * 0.35), round(cz)],
    offset: [round(FOCUS_DIR[0] * dist), round(FOCUS_DIR[1] * dist), round(FOCUS_DIR[2] * dist)],
    shadowHalfExtent: round(Math.max(6.5, r * 1.5 + 2)),
  };
}

/** Offset of a dynamic template's standing spots / door from its module origin (matches tpl_*.glb WP_tpl_*). */
const TPL_LOCAL: Record<'door' | 'spot1' | 'spot2', [number, number]> = {
  door: [0.0, 2.2],
  spot1: [-0.6, 0.8],
  spot2: [1.0, -0.4],
};

function tplWaypoint(kind: TownTemplateKind, which: keyof typeof TPL_LOCAL): [number, number, number] {
  const [ox, oy, oz] = templateOrigin(kind);
  const [dx, dz] = TPL_LOCAL[which];
  return [+(ox + dx).toFixed(3), oy, +(oz + dz).toFixed(3)];
}

/** World-space outdoor & venue interior waypoints linking apartment's WP_entry_out to every town building. */
export const TOWN_WAYPOINTS: Record<string, [number, number, number]> = {
  // East porch clearing outward entry door sweep (X=5.57..6.55) -> 5-step garden stair to front yard
  WP_TOWN_porch_e: [7.2, 0.0, -0.65],
  WP_TOWN_apt_stair_top: [7.2, 0.0, 1.2],
  WP_TOWN_apt_stair_mid: [7.2, -0.4, 3.8],
  WP_TOWN_yard_entry: [7.2, -0.8, 6.6],
  // Ring road around the apartment (plateau Y = 0): east leg north of the porch, back lane, west lane (v4)
  WP_TOWN_ring_e1: [7.2, 0.0, -3.0],
  WP_TOWN_ring_ne: [7.2, 0.0, -6.4],
  WP_TOWN_ring_ne2: [7.2, 0.0, -9.4],
  WP_TOWN_ring_n: [0.0, 0.0, -9.4],
  WP_TOWN_ring_nw: [-6.8, 0.0, -9.4],
  WP_TOWN_ring_w1: [-6.8, 0.0, -4.0],
  WP_TOWN_ring_w2: [-6.8, 0.0, 1.2],
  WP_TOWN_ring_w3: [-6.8, 0.0, 3.4],
  // South-west stair (5 steps, 0.8 m drop) from the west lane down to the front yard
  WP_TOWN_sw_stair_top: [-6.8, 0.0, 4.6],
  WP_TOWN_sw_stair_bot: [-6.8, -0.8, 6.4],
  // Front yard park (Y = -0.8)
  WP_TOWN_yard_center: [0.0, -0.8, 8.8],
  WP_TOWN_yard_bench: [-2.4, -0.8, 8.4],
  WP_TOWN_yard_mailbox: [3.2, -0.8, 9.8],
  WP_TOWN_yard_west: [-5.0, -0.8, 7.4],
  // Central cobblestone stair (1.8m run, 5 steps, 28deg) -> lower street (Y = -1.6)
  WP_TOWN_alley_stair_top: [0.0, -0.8, 11.2],
  WP_TOWN_alley_stair_bot: [0.0, -1.6, 13.0],
  WP_TOWN_alley_mid: [0.0, -1.6, 16.1],
  // Door fronts of the three venues (they moved with their module origin in v4)
  WP_TOWN_cafe_door: [-7.8, 0.0, 1.2],
  WP_TOWN_library_door: [8.8, 0.0, -6.4],
  WP_TOWN_store_front: [-7.4, -0.8, 8.8],
  // Lower corner transition (1.2m run, 3 steps) -> foreground plaza (Y = -2.0)
  WP_TOWN_alley_south: [0.0, -2.0, 21.8],
  WP_TOWN_signpost_spot: [3.8, -2.0, 22.0],
  // Reserved-slot link points (a new module's door connects here), see TOWN_SLOTS
  WP_TOWN_slot_n1: [-9.5, 0.0, -9.4],
  WP_TOWN_slot_n2: [0.0, 0.0, -10.4],
  WP_TOWN_slot_e1: [10.0, 0.0, 3.5],
  WP_TOWN_slot_ye: [9.6, -0.8, 9.2],
  WP_TOWN_slot_s1: [-3.4, -1.6, 16.1],
  WP_TOWN_slot_s2: [3.4, -1.6, 15.6],
  WP_TOWN_slot_s3: [-4.2, -2.0, 22.0],
  // Cafe interior (local relative to (-11.4, 0, 1.2), stored in world space)
  WP_cafe_entry: [-8.5, 0.0, 1.2],
  WP_cafe_bar_1: [-11.2, 0.0, 0.2],
  WP_cafe_booth_1: [-13.4, 0.0, 1.3],
  WP_cafe_booth_2: [-13.4, 0.0, 2.7],
  WP_cafe_jukebox: [-13.2, 0.0, -0.6],
  // Library interior (world space around (12.6, 0, -6.4))
  WP_lib_entry: [9.6, 0.0, -6.4],
  WP_lib_table_1: [12.2, 0.0, -6.5],
  WP_lib_table_2: [13.8, 0.0, -6.5],
  WP_lib_shelf: [12.6, 0.0, -8.3],
  WP_lib_board: [10.8, 0.0, -8.3],
  WP_lib_newsstand: [8.8, 0.0, -4.9],
  // 24h Convenience Store interior (world space around (-11.0, -0.8, 9.2), indoor floor y = -0.72)
  WP_store_entry: [-8.8, -0.72, 8.9],
  WP_store_counter: [-9.65, -0.72, 8.9],
  WP_store_shelf_1: [-11.5, -0.72, 9.21],
  WP_store_window: [-9.95, -0.72, 10.35],
  // Dynamic templates: standing spots + door, derived from the slot each template stands on
  WP_TOWN_tpl_outdoor_park_door: tplWaypoint('outdoor_park', 'door'),
  WP_tpl_outdoor_park_1: tplWaypoint('outdoor_park', 'spot1'),
  WP_tpl_outdoor_park_2: tplWaypoint('outdoor_park', 'spot2'),
  WP_TOWN_tpl_cozy_shop_door: tplWaypoint('cozy_shop', 'door'),
  WP_tpl_cozy_shop_1: tplWaypoint('cozy_shop', 'spot1'),
  WP_tpl_cozy_shop_2: tplWaypoint('cozy_shop', 'spot2'),
  WP_TOWN_tpl_quiet_corner_door: tplWaypoint('quiet_corner', 'door'),
  WP_tpl_quiet_corner_1: tplWaypoint('quiet_corner', 'spot1'),
  WP_tpl_quiet_corner_2: tplWaypoint('quiet_corner', 'spot2'),
  // Default buildings on the reserved slots (door + standing spots), derived from SLOT_MODULES
  ...slotModuleWaypoints(),
};

export const TOWN_EDGES: Array<[string, string]> = [
  ['WP_entry_out', 'WP_TOWN_porch_e'],
  ['WP_TOWN_porch_e', 'WP_TOWN_apt_stair_top'],
  ['WP_TOWN_apt_stair_top', 'WP_TOWN_apt_stair_mid'],
  ['WP_TOWN_apt_stair_mid', 'WP_TOWN_yard_entry'],
  ['WP_TOWN_yard_entry', 'WP_TOWN_yard_mailbox'],
  ['WP_TOWN_yard_entry', 'WP_TOWN_yard_center'],
  ['WP_TOWN_yard_mailbox', 'WP_TOWN_yard_center'],
  ['WP_TOWN_yard_center', 'WP_TOWN_yard_bench'],
  ['WP_TOWN_yard_center', 'WP_TOWN_alley_stair_top'],
  ['WP_TOWN_alley_stair_top', 'WP_TOWN_alley_stair_bot'],
  ['WP_TOWN_alley_stair_bot', 'WP_TOWN_alley_mid'],
  ['WP_TOWN_alley_mid', 'WP_TOWN_alley_south'],
  ['WP_TOWN_alley_south', 'WP_TOWN_signpost_spot'],
  // Ring road: porch -> north leg -> back lane -> west lane -> south-west stair -> front yard
  ['WP_TOWN_porch_e', 'WP_TOWN_ring_e1'],
  ['WP_TOWN_ring_e1', 'WP_TOWN_ring_ne'],
  ['WP_TOWN_ring_ne', 'WP_TOWN_ring_ne2'],
  ['WP_TOWN_ring_ne2', 'WP_TOWN_ring_n'],
  ['WP_TOWN_ring_n', 'WP_TOWN_ring_nw'],
  ['WP_TOWN_ring_nw', 'WP_TOWN_ring_w1'],
  ['WP_TOWN_ring_w1', 'WP_TOWN_ring_w2'],
  ['WP_TOWN_ring_w2', 'WP_TOWN_ring_w3'],
  ['WP_TOWN_ring_w3', 'WP_TOWN_sw_stair_top'],
  ['WP_TOWN_sw_stair_top', 'WP_TOWN_sw_stair_bot'],
  ['WP_TOWN_sw_stair_bot', 'WP_TOWN_yard_west'],
  ['WP_TOWN_yard_west', 'WP_TOWN_yard_bench'],
  ['WP_TOWN_yard_west', 'WP_TOWN_store_front'],
  // Venue doors
  ['WP_TOWN_ring_ne', 'WP_TOWN_library_door'],
  ['WP_TOWN_ring_w2', 'WP_TOWN_cafe_door'],
  // Reserved slots
  ['WP_TOWN_slot_e1', 'WP_TOWN_apt_stair_top'],
  ['WP_TOWN_slot_n1', 'WP_TOWN_ring_nw'],
  ['WP_TOWN_slot_n2', 'WP_TOWN_ring_n'],
  ['WP_TOWN_slot_ye', 'WP_TOWN_yard_entry'],
  ['WP_TOWN_slot_s1', 'WP_TOWN_alley_mid'],
  ['WP_TOWN_slot_s2', 'WP_TOWN_alley_mid'],
  ['WP_TOWN_slot_s3', 'WP_TOWN_alley_south'],
  // Dynamic templates: each one hangs off the slot it stands on
  ['WP_TOWN_tpl_outdoor_park_door', TOWN_SLOTS[TEMPLATE_SLOT_DEFAULT.outdoor_park].linkWaypoint],
  ['WP_TOWN_tpl_outdoor_park_door', 'WP_tpl_outdoor_park_1'],
  ['WP_tpl_outdoor_park_1', 'WP_tpl_outdoor_park_2'],
  ['WP_TOWN_tpl_cozy_shop_door', TOWN_SLOTS[TEMPLATE_SLOT_DEFAULT.cozy_shop].linkWaypoint],
  ['WP_TOWN_tpl_cozy_shop_door', 'WP_tpl_cozy_shop_1'],
  ['WP_tpl_cozy_shop_1', 'WP_tpl_cozy_shop_2'],
  ['WP_TOWN_tpl_quiet_corner_door', TOWN_SLOTS[TEMPLATE_SLOT_DEFAULT.quiet_corner].linkWaypoint],
  ['WP_TOWN_tpl_quiet_corner_door', 'WP_tpl_quiet_corner_1'],
  ['WP_tpl_quiet_corner_1', 'WP_tpl_quiet_corner_2'],
  // Default slot buildings: door -> slot link waypoint, spots -> door
  ...slotModuleEdges(),
  // Cafe interior links
  ['WP_TOWN_cafe_door', 'WP_cafe_entry'],
  ['WP_cafe_entry', 'WP_cafe_bar_1'],
  ['WP_cafe_entry', 'WP_cafe_booth_1'],
  ['WP_cafe_booth_1', 'WP_cafe_booth_2'],
  ['WP_cafe_bar_1', 'WP_cafe_jukebox'],
  // Library interior links
  ['WP_TOWN_library_door', 'WP_lib_entry'],
  ['WP_TOWN_library_door', 'WP_lib_newsstand'],
  ['WP_lib_entry', 'WP_lib_table_1'],
  ['WP_lib_table_1', 'WP_lib_table_2'],
  ['WP_lib_table_1', 'WP_lib_shelf'],
  ['WP_lib_entry', 'WP_lib_board'],
  // 24h Convenience Store interior links
  ['WP_TOWN_store_front', 'WP_store_entry'],
  ['WP_store_entry', 'WP_store_counter'],
  ['WP_store_entry', 'WP_store_shelf_1'],
  ['WP_store_entry', 'WP_store_window'],
  ['WP_store_counter', 'WP_store_shelf_1'],
];

/** Default standing waypoint for each venue when a resident is assigned to it. */
export const VENUE_SPOT_WAYPOINTS: Record<string, string[]> = {
  front_yard: ['WP_TOWN_yard_center', 'WP_TOWN_yard_bench', 'WP_TOWN_yard_mailbox'],
  cafe_corner: ['WP_cafe_bar_1', 'WP_cafe_booth_1', 'WP_cafe_booth_2', 'WP_cafe_jukebox'],
  community_library: ['WP_lib_table_1', 'WP_lib_table_2', 'WP_lib_shelf', 'WP_lib_board'],
  convenience_store: ['WP_store_counter', 'WP_store_shelf_1', 'WP_store_window'],
  outdoor_park: ['WP_tpl_outdoor_park_1', 'WP_tpl_outdoor_park_2'],
  cozy_shop: ['WP_tpl_cozy_shop_1', 'WP_tpl_cozy_shop_2'],
  quiet_corner: ['WP_tpl_quiet_corner_1', 'WP_tpl_quiet_corner_2'],
  // v2.8 work-site venues on the default slot buildings (backend venue ids -> SLOT_MODULES waypoints)
  parcel_station: ['WP_parcel_lockers', 'WP_parcel_letters', 'WP_parcel_door'],
  flea_market: ['WP_flea_stall', 'WP_flea_board', 'WP_flea_entry'],
  night_stall: ['WP_nightmarket_stove', 'WP_nightmarket_table', 'WP_nightmarket_entry'],
};
