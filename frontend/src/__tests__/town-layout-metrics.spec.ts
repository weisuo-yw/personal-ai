import { describe, expect, it } from 'vitest';
import v3Json from '../../scripts/lib/town-layout-v3-baseline.json';
import layoutJson from '../../blender/town_layout.json';
import { ROOFTOP_WAYPOINTS } from '@/scene/rooftop';
import {
  APARTMENT_DOOR_POS,
  APARTMENT_DOOR_WP,
  APARTMENT_STAIR,
  BUILDING_KEYS,
  currentLayout,
  footprintOverlaps,
  maxSafeHeight,
  occlusionReport,
  outdoorCutPoints,
  outdoorLoopCount,
  rayHitsAabb,
  shortestPath,
  stairEdges,
  summarize,
  tripTable,
  vistaWidth,
  type LayoutInput,
  type ModuleBox,
  type Vec3,
} from '@/scene/town/layout-metrics';
import {
  SLOT_DEFAULT_MODULE,
  SLOT_MODULES,
  TEMPLATE_SLOT_DEFAULT,
  TEMPLATE_TO_MODULE,
  TOWN_BASE_BOX,
  TOWN_EDGES,
  TOWN_MODULES,
  TOWN_RING_LANES,
  TOWN_SLOTS,
  TOWN_WAYPOINTS,
  VENUE_SPOT_WAYPOINTS,
  resolveSlotOccupancy,
  type TownSlotId,
  type TownSlotModuleKey,
  type TownTemplateKind,
} from '@/scene/town/town-spec';

/** The v3 layout (all venues south of the apartment), frozen before the ring re-arrangement. */
const v3 = v3Json as unknown as LayoutInput;
const live = currentLayout();

/** Box of the cutaway town base (town_base.glb): the plinth every slot and building must stand inside. */
const BASE = TOWN_BASE_BOX;

const VENUES = ['cafe_corner', 'community_library', 'convenience_store'] as const;

describe('layout metrics: v3 baseline (regression record)', () => {
  const trips = tripTable(v3);
  it('keeps the measured v3 walking distances from the apartment door', () => {
    expect(trips.front_yard.length).toBeCloseTo(16.0, 0);
    expect(trips.cafe_corner.length).toBeCloseTo(26.9, 0);
    expect(trips.community_library.length).toBeCloseTo(26.9, 0);
    expect(trips.convenience_store.length).toBeCloseTo(33.4, 0);
  });

  it('was a tree: one yard loop and single points of failure on the way to every venue', () => {
    expect(outdoorLoopCount(v3)).toBe(1);
    expect(outdoorCutPoints(v3).length).toBeGreaterThanOrEqual(8);
  });
});

describe('layout metrics: live ring layout', () => {
  const trips = tripTable(live);
  const mean = (l: LayoutInput) => VENUES.reduce((s, k) => s + tripTable(l)[k].length, 0) / VENUES.length;

  it('puts every venue within reach of the apartment door', () => {
    expect(trips.community_library.length).toBeLessThanOrEqual(10);
    expect(trips.convenience_store.length).toBeLessThanOrEqual(25);
    // The cafe sits on the far (west) side of the apartment: it must not get worse than v3 by more than 15 %
    expect(trips.cafe_corner.length).toBeLessThanOrEqual(tripTable(v3).cafe_corner.length * 1.15);
  });

  it('cuts the mean venue trip by at least 25 % against v3', () => {
    expect(mean(live)).toBeLessThanOrEqual(mean(v3) * 0.75);
  });

  it('keeps every venue door inside the ~25 m "faces are readable" distance (Gehl, soft target)', () => {
    for (const k of VENUES) expect(trips[k].straight).toBeLessThanOrEqual(25);
  });

  it('has an outdoor ring (>= 2 loops) and fewer single points of failure than v3', () => {
    expect(outdoorLoopCount(live)).toBeGreaterThanOrEqual(2);
    expect(outdoorCutPoints(live).length).toBeLessThan(outdoorCutPoints(v3).length);
  });

  it('never blocks the camera view of the apartment cut-away or the porch, and hides no venue', () => {
    const rep = occlusionReport(live);
    expect(rep.apartmentBlocked).toBe(0);
    expect(rep.porchBlocked).toBe(0);
    for (const [k, share] of Object.entries(rep.buildingHidden)) expect(share, k).toBeLessThanOrEqual(0.2);
  });

  it('keeps the central street vista >= 6.8 m, also with every street slot built', () => {
    expect(vistaWidth(live, 11.2, 25.5)).toBeGreaterThanOrEqual(6.8);
    const streetSlots = Object.values(TOWN_SLOTS).filter((s) => s.ring === 'street');
    const modules = { ...live.modules };
    for (const s of streetSlots) modules[`slot_${s.id}`] = { position: s.origin, footprint: s.footprint, maxHeight: s.maxHeight };
    const probe: LayoutInput = { ...live, modules };
    const width = vistaWidth(probe, 11.2, 25.5, [...BUILDING_KEYS, ...streetSlots.map((s) => `slot_${s.id}`)]);
    expect(Number.isFinite(width)).toBe(true); // the street slots really are measured
    expect(width).toBeGreaterThanOrEqual(6.8);
  });

  it('has no footprint collisions between the apartment, the venues and the slots (0.8 m clearance)', () => {
    const modules = { ...live.modules };
    for (const s of Object.values(TOWN_SLOTS)) modules[`slot_${s.id}`] = { position: s.origin, footprint: s.footprint, maxHeight: s.maxHeight };
    const probe: LayoutInput = { ...live, modules };
    const keys = ['apartment', 'venue_cafe', 'venue_library', 'venue_store', ...Object.keys(TOWN_SLOTS).map((id) => `slot_${id}`)];
    expect(footprintOverlaps(probe, keys, 0.8)).toEqual([]);
  });

  it('keeps the paved ring lanes (>= 1.4 m wide) clear of every building and slot', () => {
    const rects = [
      ...(['venue_cafe', 'venue_library', 'venue_store'] as const).map((k) => TOWN_MODULES[k]),
      ...Object.values(TOWN_SLOTS).map((s) => ({ position: s.origin, footprint: s.footprint })),
    ];
    for (const [id, [x0, x1, z0, z1]] of Object.entries(TOWN_RING_LANES)) {
      expect(Math.min(x1 - x0, z1 - z0), id).toBeGreaterThanOrEqual(1.4);
      for (const r of rects) {
        const ox = r.position[0] - r.footprint[0] / 2 < x1 && r.position[0] + r.footprint[0] / 2 > x0;
        const oz = r.position[2] - r.footprint[1] / 2 < z1 && r.position[2] + r.footprint[1] / 2 > z0;
        expect(ox && oz, `lane ${id} vs ${JSON.stringify(r.position)}`).toBe(false);
      }
    }
  });

  it('keeps every building and slot inside the base box', () => {
    const boxes = [
      ...(['venue_cafe', 'venue_library', 'venue_store'] as const).map((k) => TOWN_MODULES[k]),
      ...Object.values(TOWN_SLOTS).map((s) => ({ position: s.origin, footprint: s.footprint })),
    ];
    for (const b of boxes) {
      expect(b.position[0] - b.footprint[0] / 2).toBeGreaterThanOrEqual(BASE.x[0]);
      expect(b.position[0] + b.footprint[0] / 2).toBeLessThanOrEqual(BASE.x[1]);
      expect(b.position[2] - b.footprint[1] / 2).toBeGreaterThanOrEqual(BASE.z[0]);
      expect(b.position[2] + b.footprint[1] / 2).toBeLessThanOrEqual(BASE.z[1]);
    }
  });

  it('sees the apartment in the footprint check (it is not a TOWN_MODULES entry)', () => {
    const bad: ModuleBox = { position: [0, 0, 0], footprint: [3, 3], maxHeight: 2 };
    const probe: LayoutInput = { ...live, modules: { ...live.modules, bad } };
    expect(footprintOverlaps(probe, ['apartment', 'bad'], 0)).toEqual([['apartment', 'bad']]);
  });

  it('keeps the apartment door / stair waypoints in sync with rooftop.ts', () => {
    expect(APARTMENT_DOOR_POS).toEqual(ROOFTOP_WAYPOINTS[APARTMENT_DOOR_WP]);
    for (const [id, pos] of Object.entries(APARTMENT_STAIR)) expect(pos, id).toEqual(ROOFTOP_WAYPOINTS[id]);
  });

  it('keeps every stair edge walkable (<= 30 degrees)', () => {
    for (const e of stairEdges(live)) expect(e.slope, `${e.from}->${e.to}`).toBeLessThanOrEqual(30);
  });

  it('summarizes the layout in one call', () => {
    const s = summarize(live);
    expect(s.meanVenueTrip).toBeCloseTo(mean(live), 5);
    expect(s.trips.front_yard.length).toBeLessThan(20);
  });
});

describe('town slots', () => {
  it('only reference waypoints that exist, and every link waypoint is reachable from the apartment door', () => {
    for (const s of Object.values(TOWN_SLOTS)) {
      expect(TOWN_WAYPOINTS[s.linkWaypoint], `${s.id} link waypoint`).toBeDefined();
      expect(Number.isFinite(shortestPath(live, APARTMENT_DOOR_WP, s.linkWaypoint).length), s.id).toBe(true);
    }
  });

  it('never exceeds the height the camera can tolerate (apartment cut-away, porch, other venues stay visible)', () => {
    for (const s of Object.values(TOWN_SLOTS)) {
      const safe = maxSafeHeight(live, { position: s.origin, footprint: s.footprint }, 6);
      expect(s.maxHeight, `${s.id}: design ${s.maxHeight} m vs safe ${safe} m`).toBeLessThanOrEqual(safe);
    }
  });

  it('puts the tall enclosed slots north/west and keeps the camera-side slots low (SE camera rule)', () => {
    // The rule is about tall closed buildings; open-air slots (trees, terraces) are only held to the occlusion check
    const enclosed = (s: (typeof TOWN_SLOTS)[keyof typeof TOWN_SLOTS]) => s.accepts.some((a) => a === 'venue' || a === 'cozy_shop');
    const tall = Object.values(TOWN_SLOTS).filter((s) => s.maxHeight > 3.0 && enclosed(s));
    for (const s of tall) expect(s.origin[2], s.id).toBeLessThan(0); // north of the apartment centre line
    for (const s of Object.values(TOWN_SLOTS).filter((x) => x.origin[0] > 8 && x.origin[2] > -2)) {
      expect(s.maxHeight, s.id).toBeLessThanOrEqual(2.4);
    }
  });

  it('keeps the apartment, porch and existing venues visible with every slot built at its design height at once', () => {
    const modules = { ...live.modules };
    for (const s of Object.values(TOWN_SLOTS)) modules[`slot_${s.id}`] = { position: s.origin, footprint: s.footprint, maxHeight: s.maxHeight };
    const probe: LayoutInput = { ...live, modules };
    const rep = occlusionReport(probe, [...BUILDING_KEYS, ...Object.keys(TOWN_SLOTS).map((id) => `slot_${id}`)]);
    expect(rep.apartmentBlocked).toBe(0);
    expect(rep.porchBlocked).toBe(0);
    for (const k of BUILDING_KEYS) expect(rep.buildingHidden[k], k).toBeLessThanOrEqual(0.2);
  });

  it('stands each dynamic template on an accepting slot and moves its module there', () => {
    const used = new Set<string>();
    for (const [kind, slotId] of Object.entries(TEMPLATE_SLOT_DEFAULT)) {
      const slot = TOWN_SLOTS[slotId];
      const mod = TOWN_MODULES[TEMPLATE_TO_MODULE[kind]];
      expect(slot.accepts, `${kind} on ${slotId}`).toContain(kind);
      expect(mod.position).toEqual(slot.origin);
      // the template's own footprint fits the slot
      expect(mod.footprint[0]).toBeLessThanOrEqual(slot.footprint[0] + 1e-6);
      expect(mod.footprint[1]).toBeLessThanOrEqual(slot.footprint[1] + 1e-6);
      expect(mod.maxHeight).toBeLessThanOrEqual(slot.maxHeight);
      expect(used.has(slotId), `slot ${slotId} used twice`).toBe(false);
      used.add(slotId);
    }
  });

  it('makes the template standing spots walkable from the door (they used to be unlinked)', () => {
    for (const [kind, wps] of Object.entries(VENUE_SPOT_WAYPOINTS)) {
      if (!(kind in TEMPLATE_SLOT_DEFAULT)) continue;
      for (const wp of wps) {
        expect(Number.isFinite(shortestPath(live, APARTMENT_DOOR_WP, wp).length), wp).toBe(true);
      }
    }
  });
});

describe('default buildings on the reserved slots', () => {
  const entries = Object.entries(SLOT_MODULES) as Array<[TownSlotModuleKey, (typeof SLOT_MODULES)[TownSlotModuleKey]]>;

  it('stand one per slot, on the slot origin, at least 0.3 m inside the slot edge and under its height limit', () => {
    const slots = new Set<string>();
    for (const [key, m] of entries) {
      const slot = TOWN_SLOTS[m.slot];
      expect(slots.has(m.slot), `slot ${m.slot} has two default buildings`).toBe(false);
      slots.add(m.slot);
      expect(SLOT_DEFAULT_MODULE[m.slot]).toBe(key);
      expect(TOWN_MODULES[key].position, key).toEqual(slot.origin);
      expect(m.footprint[0], key).toBeLessThanOrEqual(slot.footprint[0] - 0.6 + 1e-6);
      expect(m.footprint[1], key).toBeLessThanOrEqual(slot.footprint[1] - 0.6 + 1e-6);
      expect(m.maxHeight, key).toBeLessThanOrEqual(slot.maxHeight);
      // a closed building only goes where the slot accepts one (open-air slots keep the SE camera rule)
      if (m.enclosed) expect(slot.accepts, key).toContain('venue');
    }
  });

  it('keep the apartment, porch and existing venues visible with every default building standing at once', () => {
    const keys = entries.map(([k]) => k);
    const rep = occlusionReport(live, [...BUILDING_KEYS, ...keys]);
    expect(rep.apartmentBlocked).toBe(0);
    expect(rep.porchBlocked).toBe(0);
    for (const k of BUILDING_KEYS) expect(rep.buildingHidden[k], k).toBeLessThanOrEqual(0.2);
    expect(footprintOverlaps(live, ['apartment', 'venue_cafe', 'venue_library', 'venue_store', ...keys], 0.8)).toEqual([]);
  });

  it('put every waypoint inside the footprint, link the door to the slot and make all of them walkable', () => {
    for (const [key, m] of entries) {
      const ids = Object.keys(m.waypoints);
      expect(ids.length, key).toBeGreaterThan(0);
      for (const [id, [x, , z]] of Object.entries(m.waypoints)) {
        expect(Math.abs(x), `${id} x`).toBeLessThanOrEqual(m.footprint[0] / 2);
        expect(Math.abs(z), `${id} z`).toBeLessThanOrEqual(m.footprint[1] / 2);
        expect(TOWN_WAYPOINTS[id], id).toBeDefined();
        expect(Number.isFinite(shortestPath(live, APARTMENT_DOOR_WP, id).length), id).toBe(true);
      }
      const link = TOWN_SLOTS[m.slot].linkWaypoint;
      expect(TOWN_EDGES.some(([a, b]) => (a === link && b === ids[0]) || (b === link && a === ids[0])), `${ids[0]} <-> ${link}`).toBe(true);
    }
  });
});

describe('slot occupancy (default building vs dynamic template)', () => {
  const NONE: Record<TownTemplateKind, boolean> = { outdoor_park: false, cozy_shop: false, quiet_corner: false };
  const ALL_LOADED = new Set(Object.keys(SLOT_MODULES) as TownSlotModuleKey[]);

  it('shows every default building and hides its pad while no template venue exists', () => {
    const s = resolveSlotOccupancy(NONE, ALL_LOADED);
    for (const [key, m] of Object.entries(SLOT_MODULES)) {
      expect(s.modules[key as TownSlotModuleKey], key).toBe(true);
      expect(s.pads[m.slot], m.slot).toBe(false);
    }
    // a slot with neither a template venue nor a default building keeps its pad + sign
    for (const id of Object.keys(TOWN_SLOTS) as TownSlotId[]) {
      if (!SLOT_DEFAULT_MODULE[id]) expect(s.pads[id], id).toBe(true);
    }
    for (const kind of Object.keys(NONE) as TownTemplateKind[]) expect(s.templates[kind]).toBe(false);
  });

  it('lets an approved template venue take its slot: template shown, default building and pad hidden', () => {
    for (const kind of Object.keys(NONE) as TownTemplateKind[]) {
      const s = resolveSlotOccupancy({ ...NONE, [kind]: true }, ALL_LOADED);
      const slot = TEMPLATE_SLOT_DEFAULT[kind];
      expect(s.templates[kind]).toBe(true);
      expect(s.pads[slot], slot).toBe(false);
      const key = SLOT_DEFAULT_MODULE[slot];
      if (key) expect(s.modules[key], key).toBe(false);
      // the other slots keep their buildings
      for (const [other, m] of Object.entries(SLOT_MODULES)) if (m.slot !== slot) expect(s.modules[other as TownSlotModuleKey], other).toBe(true);
    }
  });

  it('keeps the pad + sign when a default building failed to load (no empty hole on the slot)', () => {
    const s = resolveSlotOccupancy(NONE, new Set());
    for (const m of Object.values(SLOT_MODULES)) expect(s.pads[m.slot], m.slot).toBe(true);
  });
});

describe('blender/town_layout.json (single source of truth for build_town.py)', () => {
  it('is in sync with town-spec.ts: re-run `npm run export:town-layout` after changing slots, lanes or modules', () => {
    const j = layoutJson as unknown as Record<string, unknown>;
    const round = (v: unknown) => JSON.parse(JSON.stringify(v));
    expect(j.slots).toEqual(round(TOWN_SLOTS));
    expect(j.lanes).toEqual(round(TOWN_RING_LANES));
    expect(j.templateSlots).toEqual(round(TEMPLATE_SLOT_DEFAULT));
    expect(j.slotModules).toEqual(round(SLOT_MODULES));
    expect(j.base).toEqual(round(TOWN_BASE_BOX));
    const mods = j.modules as Record<string, { position: number[] }>;
    for (const [k, m] of Object.entries(TOWN_MODULES)) expect(mods[k].position, k).toEqual(m.position);
  });
});

describe('town edges', () => {
  it('only connect waypoints that exist', () => {
    const known = new Set(Object.keys(live.waypoints));
    for (const [a, b] of TOWN_EDGES) {
      expect(known.has(a), a).toBe(true);
      expect(known.has(b), b).toBe(true);
    }
  });

  it('keeps every outdoor waypoint reachable from the apartment door', () => {
    for (const id of Object.keys(TOWN_WAYPOINTS)) {
      expect(Number.isFinite(shortestPath(live, APARTMENT_DOOR_WP, id).length), id).toBe(true);
    }
  });
});

describe('ray / box primitive', () => {
  const box = { min: [0, 0, 0] as Vec3, max: [1, 1, 1] as Vec3 };
  it('hits a box in front and misses one behind or beside', () => {
    expect(rayHitsAabb([-2, 0.5, 0.5], [1, 0, 0], box)).toBe(true);
    expect(rayHitsAabb([3, 0.5, 0.5], [1, 0, 0], box)).toBe(false);
    expect(rayHitsAabb([-2, 2, 0.5], [1, 0, 0], box)).toBe(false);
  });
});
