import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import layout from '../../blender/layout.json';
import type { DecorationRecord, ResidentState, RoomEvent, RoomId, WsEnvelope } from '@/api/types';
import {
  buildCollisionWorld,
  clampToWalkable,
  isWalkable,
  layoutBoxesFromObject,
  MIN_SEPARATION,
  roomFloorY,
  setCollisionWorld,
  setDynamicObstacles,
  STAND_CLEARANCE,
  type LayoutBox,
} from '@/scene/collision';
import { buildNavGraph, findWaypointPath, SlotAllocator } from '@/scene/pathfinding';
import { buildRooftopTerrace, ROOFTOP_WAYPOINTS, ROOFTOP_Y } from '@/scene/rooftop';
import { DECOR_ITEMS, NON_PLACEABLE_ITEMS, PLACEABLE_ITEM_KEYS, decorSpecFor } from '@/scene/decor/catalog';
import { anchorForSlot, buildSlotAnchors, fitScale, mountedBounds, SLOT_SPECS, SLOT_TYPES } from '@/scene/decor/slots';
import { floorDecorObstacles, planDecorPlacements } from '@/scene/decor/controller';
import {
  activityClip,
  effectiveSessions,
  isAwayFromHome,
  planAdmireSpot,
  planSessionSpots,
  SESSION_LAYOUTS,
} from '@/scene/activities';
import { ResidentAnimator } from '@/scene/avatar/animator';
import type { CanvasBillboardAvatar } from '@/scene/avatar/canvas-billboard';
import { CAT_RADIUS, PATROL, PATROL_BEANBAG } from '@/scene/entities';
import { buildMockDecorations, buildMockShop } from '@/api/mock-decor';
import { normalizeDecorations, normalizeResident, normalizeSnapshot } from '@/api/normalize';
import { upsertFeedEvent } from '@/stores/event-feed';
import { decorFeedCard, type DescribeContext } from '@/stores/decor-events';
import { glbLayoutBoxes } from './helpers/glb-layout';

// ---------------------------------------------------------------------------------------- fixtures

const glb = glbLayoutBoxes();
const rooftopBoxes = layoutBoxesFromObject(buildRooftopTerrace(), /^(FURN_|WALL_|DECO_|ROOM_HIT_)/);
/** Everything the runtime sees: the real GLB + the procedural terrace */
const sceneBoxes: LayoutBox[] = [...glb, ...rooftopBoxes];
const anchors = buildSlotAnchors(sceneBoxes);
const world = buildCollisionWorld(sceneBoxes.filter((b) => /^(FURN_|WALL_|ROOM_HIT_)/.test(b.name)));

function navGraph() {
  const wps = new Map<string, THREE.Object3D>();
  const add = (name: string, p: number[]) => {
    const o = new THREE.Object3D();
    o.position.set(p[0], p[1], p[2]);
    o.updateMatrixWorld(true);
    wps.set(name, o);
  };
  for (const n of (layout as { nodes: Array<{ name: string; position: number[] }> }).nodes) if (n.name.startsWith('WP_')) add(n.name, n.position);
  for (const [name, p] of Object.entries(ROOFTOP_WAYPOINTS)) add(name, p);
  return buildNavGraph(wps);
}
const graph = navGraph();

/** The contract's slot names (backend `snapshot.shop.slots`) */
const CONTRACT_SLOTS: Record<string, string[]> = {
  living_room: ['tv_stand', 'coffee_table', 'shelf_table', 'side_desk', 'wall_left', 'wall_right', 'floor_corner'],
  rooftop_terrace: ['roof_table', 'roof_deck', 'roof_wall'],
  bedroom_claude_a: ['desk', 'desk_2', 'shelf', 'wall', 'floor_corner'],
  bedroom_claude_b: ['desk', 'desk_2', 'shelf', 'wall', 'floor_corner'],
  bedroom_gemini_c: ['desk', 'desk_2', 'shelf', 'wall', 'floor_corner'],
  bedroom_deepseek_d: ['desk', 'desk_2', 'shelf', 'wall', 'floor_corner'],
  // Live backend (2026-11-29 snapshot)
  balcony: ['balcony_rail', 'balcony_table', 'balcony_wall'],
  kitchen: ['counter'],
  study: ['study_desk', 'study_wall', 'study_corner'],
};

/** Boxes a mounted decoration must never cut into (rugs / mats / floors / hit boxes excluded). */
const SOLID = [
  ...sceneBoxes.filter(
    (b) => /^(FURN_|DECO_|WALL_|PROP_|LAMP_SHADE_|PLANT_|SCREEN_|BOARD_|CLUTTER_|c_\d)/.test(b.name) && !/rug|doormat|runner|_mat$|seam/.test(b.name),
  ),
  // Procedural decals (wall-decals.ts): cork photo wall on the bathroom partition, fridge sticky note
  { name: 'BOARD_photo_wall_auto', center: [-3.14, 0.76, 0.83], size: [0.03, 0.58, 1.16] },
  { name: 'NOTE_fridge_auto', center: [2.85, 1.2, 2.88], size: [0.3, 0.3, 0.03] },
];

function boxOf(b: LayoutBox) {
  return {
    x0: b.center[0] - b.size[0] / 2,
    x1: b.center[0] + b.size[0] / 2,
    y0: b.center[1] - b.size[1] / 2,
    y1: b.center[1] + b.size[1] / 2,
    z0: b.center[2] - b.size[2] / 2,
    z1: b.center[2] + b.size[2] / 2,
  };
}

const EPS = 0.002;
function overlaps(a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>): boolean {
  return a.x0 < b.x1 - EPS && a.x1 > b.x0 + EPS && a.y0 < b.y1 - EPS && a.y1 > b.y0 + EPS && a.z0 < b.z1 - EPS && a.z1 > b.z0 + EPS;
}

function decor(id: string, item: string, room: string | null, slot: string | null, placed: boolean, owner = 'shared', state?: DecorationRecord['state']): DecorationRecord {
  return { decor_id: id, item_key: item, room_id: room, slot_key: slot, placed, owner_id: owner, state: state ?? { active: true, charges: null } };
}

// ---------------------------------------------------------------------------------------- slots

describe('decoration slot anchors', () => {
  it('maps every contract / live slot name and every slot type to a 3D anchor', () => {
    for (const [room, slots] of Object.entries(CONTRACT_SLOTS)) {
      for (const key of slots) {
        const a = anchors.get(room as RoomId)?.get(key);
        expect(a, `${room}/${key}`).toBeTruthy();
        expect(Number.isFinite(a!.x) && Number.isFinite(a!.y) && Number.isFinite(a!.z)).toBe(true);
      }
    }
    const types = new Set<string>();
    for (const room of anchors.values()) for (const a of room.values()) types.add(a.type);
    for (const t of SLOT_TYPES) expect(types.has(t), t).toBe(true);
    // Mock shop table == live shape: every advertised slot resolves exactly
    const shop = buildMockShop([], true, Date.now());
    for (const [room, slots] of Object.entries(shop.slots!)) {
      for (const [key, st] of Object.entries(slots)) expect(anchors.get(room as RoomId)?.get(key)?.type, `${room}/${key}`).toBe(st.type);
    }
  });

  it('puts surface slots exactly on the supporting furniture top (GLB Box3.max.y) and inside its footprint', () => {
    const byName = new Map(sceneBoxes.map((b) => [b.name, b]));
    for (const room of anchors.values()) {
      for (const a of room.values()) {
        if (a.mount !== 'surface') continue;
        expect(a.support?.length, `${a.roomId}/${a.slotKey} support`).toBe(1);
        const s = boxOf(byName.get(a.support![0])!);
        expect(Math.abs(a.y - s.y1), `${a.roomId}/${a.slotKey} y`).toBeLessThan(1e-6);
        expect(a.x - a.ex / 2).toBeGreaterThanOrEqual(s.x0 - EPS);
        expect(a.x + a.ex / 2).toBeLessThanOrEqual(s.x1 + EPS);
        expect(a.z - a.ez / 2).toBeGreaterThanOrEqual(s.z0 - EPS);
        expect(a.z + a.ez / 2).toBeLessThanOrEqual(s.z1 + EPS);
      }
    }
  });

  it('hangs wall slots flush on the wall face, within the wall', () => {
    const byName = new Map(sceneBoxes.map((b) => [b.name, b]));
    for (const room of anchors.values()) {
      for (const a of room.values()) {
        if (a.mount !== 'wall') continue;
        expect(a.support?.length, `${a.roomId}/${a.slotKey}`).toBeGreaterThan(0);
        const wall = boxOf(byName.get(a.support![0])!);
        const axis = a.normal![0] === 'x' ? 'x' : 'z';
        const faces = a.support!.map((n) => boxOf(byName.get(n)!)).map((b) => (a.normal![1] === '+' ? (axis === 'x' ? b.x1 : b.z1) : axis === 'x' ? b.x0 : b.z0));
        const face = a.normal![1] === '+' ? Math.max(...faces) : Math.min(...faces);
        const pos = axis === 'x' ? a.x : a.z;
        // Off the face by a few mm, never inside the wall
        expect(Math.abs(pos - face)).toBeLessThan(0.01);
        expect(a.normal![1] === '+' ? pos >= face : pos <= face).toBe(true);
        // Garland within the wall's length and height
        const along = axis === 'x' ? a.z : a.x;
        const [lo, hi] = axis === 'x' ? [wall.z0, wall.z1] : [wall.x0, wall.x1];
        expect(along - (a.span ?? 0) / 2).toBeGreaterThanOrEqual(lo - EPS);
        expect(along + (a.span ?? 0) / 2).toBeLessThanOrEqual(hi + EPS);
        expect(a.y).toBeLessThanOrEqual(wall.y1 + EPS);
        expect(a.y - 0.14).toBeGreaterThanOrEqual(wall.y0 - EPS);
      }
    }
  });

  it('never intersects furniture: every compatible model in every slot', () => {
    const problems: string[] = [];
    for (const room of anchors.values()) {
      for (const a of room.values()) {
        for (const key of PLACEABLE_ITEM_KEYS) {
          const spec = DECOR_ITEMS[key];
          if (spec.mount !== a.mount) continue;
          const scale = fitScale(a, spec.w, spec.d, spec.h);
          // Items of the slot's own type keep a readable size
          if (spec.slotType === a.type) expect(scale, `${key} in ${a.roomId}/${a.slotKey}`).toBeGreaterThanOrEqual(0.5);
          const m = mountedBounds(a, spec.w, spec.d, spec.h, scale);
          const item = { x0: m.x0, x1: m.x1, y0: m.y0, y1: m.y1, z0: m.z0, z1: m.z1 };
          for (const b of SOLID) {
            if (a.support?.includes(b.name)) continue;
            if (overlaps(item, boxOf(b))) problems.push(`${key} @ ${a.roomId}/${a.slotKey} hits ${b.name}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('keeps floor slots off standing spots and the e-cat patrol', () => {
    for (const room of anchors.values()) {
      for (const a of room.values()) {
        if (a.mount !== 'floor') continue;
        const r = { x0: a.x - a.ex / 2, x1: a.x + a.ex / 2, z0: a.z - a.ez / 2, z1: a.z + a.ez / 2 };
        for (const [id, node] of graph) {
          if (!id.startsWith('WP_') || node.position.y - roomFloorY(a.roomId, world) > 0.2) continue;
          if (Math.abs(node.position.y - (a.y ?? 0)) > 0.5) continue;
          const dx = Math.max(r.x0 - node.position.x, 0, node.position.x - r.x1);
          const dz = Math.max(r.z0 - node.position.z, 0, node.position.z - r.z1);
          expect(Math.hypot(dx, dz), `${a.roomId}/${a.slotKey} vs ${id}`).toBeGreaterThanOrEqual(STAND_CLEARANCE);
        }
        if (a.roomId === 'living_room') {
          for (const [x, z] of [...PATROL, ...PATROL_BEANBAG]) {
            const dx = Math.max(r.x0 - x, 0, x - r.x1);
            const dz = Math.max(r.z0 - z, 0, z - r.z1);
            expect(Math.hypot(dx, dz)).toBeGreaterThan(CAT_RADIUS + 0.1);
          }
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------------------- placement plan

describe('decoration placement plan', () => {
  it('renders only placed === true', () => {
    const plan = planDecorPlacements(
      [
        decor('1', 'mini_cactus', 'bedroom_claude_a', 'desk', true, 'claude-a'),
        decor('2', 'pixel_clock', 'bedroom_claude_a', 'desk_2', false, 'claude-a'),
        decor('3', 'figure_case', null, null, false, 'claude-a'),
        { ...decor('4', 'switch_console', 'living_room', 'tv_stand', true), placed: 1 as unknown as boolean },
      ],
      anchors,
    );
    expect(plan.map((p) => p.id)).toEqual(['1']);
    // The normalizer turns 0/1 flags into booleans, so a live 1 still renders after normalisation
    const norm = normalizeDecorations([{ decor_id: 9, item_key: 'switch_console', room_id: 'living_room', slot_key: 'tv_stand', placed: 1, state: '{"active":1}' }]);
    expect(planDecorPlacements(norm, anchors).map((p) => p.id)).toEqual(['9']);
  });

  it('never renders the four inventory-only items, even if flagged placed', () => {
    expect([...NON_PLACEABLE_ITEMS].sort()).toEqual(['craft_soda_pack', 'gacha_capsule', 'pour_over_giftbox', 'scented_candle_refill']);
    const rows = [...NON_PLACEABLE_ITEMS].map((k, i) => decor(`n${i}`, k, 'living_room', 'coffee_table', true));
    expect(planDecorPlacements(rows, anchors)).toEqual([]);
    for (const k of NON_PLACEABLE_ITEMS) {
      expect(decorSpecFor(k)).toBeNull();
      expect(decorSpecFor(`DECOR_${k}`)).toBeNull();
    }
  });

  it('has a model for all 16 + 2 (learning) placeable DECOR_* items with the contract slot types', () => {
    const expected: Record<string, string> = {
      switch_console: 'tv_stand',
      board_game_box: 'table',
      fairy_string_lights: 'wall',
      balcony_camping_chair: 'balcony',
      karaoke_mic: 'table',
      mini_turntable: 'desk',
      aroma_diffuser: 'desk',
      figure_case: 'desk',
      pixel_clock: 'desk',
      mini_cactus: 'desk',
      gacha_desk_cat: 'desk',
      gacha_mini_robot: 'desk',
      gacha_star_lamp: 'desk',
      gacha_pocket_cactus: 'desk',
      gacha_golden_crab: 'desk',
      claw_plush_toy: 'floor_corner',
      study_poster: 'wall',
      honor_plaque: 'wall',
      ceramic_mug: 'desk',
      clay_vase: 'desk',
      knit_cushion: 'table',
      wood_frame: 'wall',
      plush_doll: 'desk',
      scented_candle: 'desk',
    };
    expect(Object.keys(DECOR_ITEMS).sort()).toEqual(Object.keys(expected).sort());
    for (const [k, t] of Object.entries(expected)) {
      expect(DECOR_ITEMS[k].slotType).toBe(t);
      const model = DECOR_ITEMS[k].build();
      let meshes = 0;
      model.root.traverse((o) => {
        if (o instanceof THREE.Mesh) meshes++;
      });
      expect(meshes, k).toBeGreaterThan(2);
    }
  });

  it('falls back to a compatible free slot for unknown / taken slots, and skips unknown rooms', () => {
    const plan = planDecorPlacements(
      [
        decor('a', 'gacha_desk_cat', 'bedroom_gemini_c', 'desk', true, 'gemini-c'),
        decor('b', 'gacha_mini_robot', 'bedroom_gemini_c', 'desk', true, 'gemini-c'),
        decor('c', 'mini_cactus', 'bedroom_gemini_c', 'windowsill_new', true, 'gemini-c'),
        decor('d', 'mini_cactus', 'loft', 'desk', true, 'gemini-c'),
        decor('e', 'fairy_string_lights', 'living_room', 'coffee_table', true),
      ],
      anchors,
    );
    const slotOf = Object.fromEntries(plan.map((p) => [p.id, `${p.roomId}/${p.anchor.slotKey}`]));
    expect(slotOf.a).toBe('bedroom_gemini_c/desk');
    expect(slotOf.b).toBe('bedroom_gemini_c/desk_2');
    expect(slotOf.c).toBe('bedroom_gemini_c/shelf');
    expect(slotOf.d).toBeUndefined();
    // A garland sent to a table slot hangs on a wall of that room instead of lying on the table
    expect(plan.find((p) => p.id === 'e')?.anchor.mount).toBe('wall');
    expect(anchorForSlot(anchors, 'nowhere', 'desk', 'desk')).toBeNull();
  });

  it('turns placed floor decorations into obstacles that standing spots avoid', () => {
    const w = buildCollisionWorld(sceneBoxes.filter((b) => /^(FURN_|WALL_|ROOM_HIT_)/.test(b.name)));
    const plan = planDecorPlacements([decor('c', 'balcony_camping_chair', 'balcony', 'balcony_rail', true)], anchors);
    const rects = floorDecorObstacles(plan);
    expect(rects).toHaveLength(1);
    setDynamicObstacles('decor', rects, w);
    const r = rects[0];
    const centre = { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 };
    // A thin probe: blocked only by the chair itself
    expect(isWalkable(centre, 'balcony', 0.05, w)).toBe(false);
    const c = clampToWalkable(centre, 'balcony', STAND_CLEARANCE, w);
    expect(isWalkable(c, 'balcony', STAND_CLEARANCE, w)).toBe(true);
    expect(c.x < r.x0 - STAND_CLEARANCE + 1e-6 || c.x > r.x1 + STAND_CLEARANCE - 1e-6 || c.z < r.z0 - STAND_CLEARANCE + 1e-6 || c.z > r.z1 + STAND_CLEARANCE - 1e-6).toBe(true);
    setDynamicObstacles('decor', [], w);
    expect(isWalkable(centre, 'balcony', 0.05, w)).toBe(true);
  });

  it('places the whole mock inventory without slot clashes', () => {
    const list = buildMockDecorations(Date.now());
    const plan = planDecorPlacements(list, anchors);
    expect(plan.map((p) => p.id).sort()).toEqual(list.filter((d) => d.placed).map((d) => String(d.decor_id)).sort());
    const used = plan.map((p) => `${p.roomId}/${p.anchor.slotKey}`);
    expect(new Set(used).size).toBe(used.length);
  });
});

// ---------------------------------------------------------------------------------------- sessions

describe('activity sessions gather without clipping', () => {
  setCollisionWorld(world);
  const people = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'];

  for (const type of Object.keys(SESSION_LAYOUTS)) {
    it(`${type}: four participants, one room, clear of furniture and apart`, () => {
      const room = SESSION_LAYOUTS[type].room;
      const spots = planSessionSpots({ session_id: 's1', type, room_id: room, participants: people }, graph, world);
      expect(spots.size).toBe(4);
      const all = [...spots.values()];
      const cx = all.reduce((a, s) => a + s.position.x, 0) / all.length;
      const cz = all.reduce((a, s) => a + s.position.z, 0) / all.length;
      for (const s of all) {
        expect(s.roomId).toBe(room);
        expect(graph.has(s.waypointId)).toBe(true);
        // Gathered: everybody close to the group's centre
        expect(Math.hypot(s.position.x - cx, s.position.z - cz), `${type} ${s.key}`).toBeLessThan(2.0);
        if (!s.seated) {
          expect(isWalkable({ x: s.position.x, z: s.position.z }, room, STAND_CLEARANCE - 1e-3, world), `${type} ${s.key}`).toBe(true);
          expect(Math.abs(s.position.y - roomFloorY(room, world))).toBeLessThan(1e-6);
        }
      }
      for (let i = 0; i < all.length; i++) {
        for (let j = i + 1; j < all.length; j++) {
          expect(all[i].key).not.toBe(all[j].key);
          if (all[i].seated && all[j].seated) continue;
          expect(Math.hypot(all[i].position.x - all[j].position.x, all[i].position.z - all[j].position.z)).toBeGreaterThanOrEqual(MIN_SEPARATION - 1e-3);
        }
      }
    });
  }

  it('pins reach the allocator, and nobody else is seated on a pinned seat', () => {
    const alloc = new SlotAllocator();
    alloc.setWalkableClamp((p, r) => clampToWalkable(p, r, STAND_CLEARANCE, world));
    const spots = planSessionSpots({ session_id: 's2', type: 'gaming_couch', room_id: 'living_room', participants: ['claude-a', 'claude-b'] }, graph, world);
    for (const [id, s] of spots) alloc.setPinnedSpot(id, s);
    const a = alloc.allocate('claude-a', 'living_room', 'gaming_couch', graph);
    expect(a.position.distanceTo(spots.get('claude-a')!.position)).toBeLessThan(1e-6);
    // gemini-c wants the sofa too ("douyin") but both sofa seats are reserved for the session
    const g = alloc.allocate('gemini-c', 'living_room', 'douyin', graph);
    expect(['WP_living_sofa_1', 'WP_living_sofa_2']).not.toContain(g.waypointId);
  });

  it('ad-hoc gathering from activities alone (older backend without active_sessions)', () => {
    const res = [
      { resident_id: 'claude-a', room_id: 'living_room', activity: 'singing_karaoke', enabled: true },
      { resident_id: 'gemini-c', room_id: 'living_room', activity: 'singing_karaoke', enabled: true },
      { resident_id: 'claude-b', room_id: 'kitchen', activity: 'eating', enabled: true },
    ] as Array<Pick<ResidentState, 'resident_id' | 'room_id' | 'activity' | 'enabled'>>;
    const eff = effectiveSessions(res, undefined);
    expect(eff).toHaveLength(1);
    expect(eff[0].participants).toEqual(['claude-a', 'gemini-c']);
    // A backend session only gathers participants who are home and in its room
    const withSession = effectiveSessions(
      [...res, { resident_id: 'deepseek-d', room_id: 'living_room', activity: 'outing:night_market', enabled: true }] as typeof res,
      [{ session_id: 9, type: 'playing_board_game', mode: 'multi', room_id: 'living_room', participants: ['claude-a', 'deepseek-d'] }],
    );
    expect(withSession.find((s) => s.session_id === 9)?.participants).toEqual(['claude-a']);
  });

  it('admiring_decor walks up to a decoration in her room and looks at it', () => {
    const plan = planDecorPlacements([decor('x', 'figure_case', 'bedroom_claude_a', 'desk', true, 'claude-a')], anchors);
    const spot = planAdmireSpot('claude-a', 'bedroom_claude_a', plan, graph, world)!;
    expect(spot).toBeTruthy();
    expect(isWalkable({ x: spot.position.x, z: spot.position.z }, 'bedroom_claude_a', STAND_CLEARANCE - 1e-3, world)).toBe(true);
    expect(spot.position.distanceTo(new THREE.Vector3(plan[0].anchor.x, 0, plan[0].anchor.z))).toBeLessThan(1.4);
    expect(planAdmireSpot('claude-a', 'kitchen', plan, graph, world)).toBeNull();
  });

  it('maps the new activity enums to billboard clips', () => {
    expect(activityClip('gaming_couch')).toBe('phone');
    expect(activityClip('singing_karaoke')).toBe('speak');
    expect(activityClip('playing_board_game')).toBe('focused');
    expect(activityClip('rooftop_tea_bbq')).toBe('eat');
    expect(activityClip('listening_vinyl')).toBe('happy');
    expect(activityClip('random_free_text')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------- outings

function stubAvatar(id: string): CanvasBillboardAvatar {
  let fade = 1;
  const noop = () => {};
  return {
    residentId: id,
    group: new THREE.Group(),
    setFade: (f: number) => {
      fade = f;
    },
    getFade: () => fade,
    setProp: noop,
    setFacing: noop,
    setPlaybackRate: noop,
    setSquash: noop,
    setPose: noop,
    setFace: noop,
    setAction: noop,
    update: noop,
  } as unknown as CanvasBillboardAvatar;
}

function resident(over: Partial<ResidentState>): ResidentState {
  return {
    resident_id: 'claude-a',
    name: 'A',
    model_kind: 'claude_bridge',
    enabled: true,
    room_id: 'living_room',
    activity: 'chatting',
    energy: 80,
    hunger: 80,
    social: 70,
    boredom: 20,
    mood: 10,
    pocket_money: 50,
    ...over,
  };
}

describe('outings', () => {
  setCollisionWorld(world);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(12, 11, 15);
  camera.lookAt(0, 0.7, 0.2);
  camera.updateMatrixWorld();

  function run(anim: ResidentAnimator, state: ResidentState, alloc: SlotAllocator, seconds: number) {
    for (let t = 0; t < seconds; t += 0.05) {
      anim.syncState(state, [], graph, alloc);
      anim.update(0.05, state, camera, { spawnDust: () => {} } as never);
    }
  }

  it('detects outings from outing != null or an outing:* activity', () => {
    expect(isAwayFromHome({ activity: 'outing:street_cafe' })).toBe(true);
    expect(isAwayFromHome({ activity: 'idle', outing: { venueId: 'arcade_plaza' } })).toBe(true);
    expect(isAwayFromHome({ activity: 'idle', outing: null })).toBe(false);
    // Normalizer keeps outing only when the backend sends the key
    expect('outing' in normalizeResident({ resident_id: 'claude-a' })).toBe(false);
    expect(normalizeResident({ resident_id: 'claude-a', outing: { venueId: 'night_market', companionId: 'claude-b' } }).outing?.venueId).toBe('night_market');
  });

  it('walks to the front door, fades out and leaves collision; fades back in and walks to room_id', () => {
    const alloc = new SlotAllocator();
    alloc.setWalkableClamp((p, r) => clampToWalkable(p, r, STAND_CLEARANCE, world));
    const av = stubAvatar('claude-a');
    const anim = new ResidentAnimator(av, 'living_room', graph, alloc, 'chatting');
    const home = resident({});
    run(anim, home, alloc, 1);
    expect(av.group.visible).toBe(true);

    const away = resident({ activity: 'outing:night_market', outing: { venueId: 'night_market', companionId: 'claude-b' } });
    run(anim, away, alloc, 20);
    const door = graph.get('WP_entry_out')!.position;
    expect(anim.isHidden()).toBe(true);
    expect(av.group.visible).toBe(false);
    expect(Math.hypot(av.group.position.x - door.x, av.group.position.z - door.z)).toBeLessThan(0.05);
    // Her slot is free for others while she is out
    expect(alloc.getAssigned('claude-a')).toBeUndefined();

    const back = resident({ room_id: 'kitchen', activity: 'idle', outing: null });
    anim.syncState(back, [], graph, alloc);
    expect(av.group.visible).toBe(true);
    expect(anim.outing).toBe('fading_in');
    expect(Math.hypot(av.group.position.x - door.x, av.group.position.z - door.z)).toBeLessThan(0.05);
    run(anim, back, alloc, 20);
    expect(anim.outing).toBe('home');
    expect(av.getFade()).toBe(1);
    const k = world.rooms.get('kitchen')!;
    const p = av.group.position;
    expect(p.x >= k.x0 && p.x <= k.x1 && p.z >= k.z0 && p.z <= k.z1).toBe(true);
  });

  it('starts hidden at the door when already out on load', () => {
    const alloc = new SlotAllocator();
    const av = stubAvatar('gemini-c');
    const anim = new ResidentAnimator(av, 'living_room', graph, alloc, 'outing:arcade_plaza');
    anim.startAway(graph);
    expect(anim.isHidden()).toBe(true);
    run(anim, resident({ resident_id: 'gemini-c', activity: 'outing:arcade_plaza' }), alloc, 1);
    expect(av.group.visible).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------- rooftop

describe('rooftop terrace', () => {
  it('is a clickable, walkable room on top of the north wall with obstacles for its furniture', () => {
    const r = world.rooms.get('rooftop_terrace')!;
    expect(r).toBeTruthy();
    expect(r.floorY).toBeCloseTo(ROOFTOP_Y, 5);
    const names = new Set(world.obstacles.map((o) => o.name));
    for (const n of ['FURN_roof_bench', 'FURN_roof_bbq_grill', 'FURN_roof_telescope', 'FURN_roof_tea_table_group']) expect(names.has(n), n).toBe(true);
    const root = buildRooftopTerrace();
    for (const n of ['ROOM_HIT_rooftop_terrace', 'UPGRADE_rooftop_terrace', 'WP_roof_bench_1', 'WP_roof_grill', 'WP_roof_telescope']) {
      expect(root.getObjectByName(n), n).toBeTruthy();
    }
    // Ground-floor rooms keep their 0 floor; furniture up there does not leak into them
    expect(roomFloorY('living_room', world)).toBe(0);
  });

  it('is reachable on the nav graph: through the front door and up the outdoor stair', () => {
    const path = findWaypointPath(graph, 'WP_living_center', 'WP_roof_bench_1');
    expect(path.length).toBeGreaterThan(5);
    const ids = path.map((p) => [...graph.entries()].find(([, n]) => n.position.distanceTo(p) < 1e-6)?.[0]);
    expect(ids).toContain('WP_entry_out');
    expect(ids).toContain('WP_roof_stair_1');
    expect(path[path.length - 1].y).toBeCloseTo(ROOFTOP_Y + 0.46, 5);
  });

  it('allocates terrace spots on the deck, clear of the bench / grill / telescope', () => {
    setCollisionWorld(world);
    const alloc = new SlotAllocator();
    alloc.setWalkableClamp((p, r) => clampToWalkable(p, r, STAND_CLEARANCE, world));
    const ids = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'] as const;
    const got = ids.map((id) => alloc.allocate(id, 'rooftop_terrace', 'rooftop_tea_bbq', graph));
    for (const g of got) {
      expect(g.position.y).toBeGreaterThanOrEqual(ROOFTOP_Y - 1e-6);
      if (g.position.y - ROOFTOP_Y < 0.2) expect(isWalkable(g.position, 'rooftop_terrace', STAND_CLEARANCE - 1e-3, world)).toBe(true);
    }
    expect(new Set(got.map((g) => g.waypointId)).size).toBe(4);
  });
});

// ---------------------------------------------------------------------------------------- feed + snapshot

describe('decoration / outing / session events in the feed', () => {
  const ctx: DescribeContext = {
    residentName: (id) => ({ 'claude-a': '克劳德A', 'claude-b': '克劳德B' })[id] || id,
    venueName: (id) => (id === 'night_market' ? '夜市小吃街' : id),
    decorName: (d) => String(d?.name || d?.item_key || '摆件'),
    residentRoom: () => 'living_room',
  };
  const env = (seq: number, type: string, payload: Record<string, unknown>, ts = 1_800_000_000_000): WsEnvelope => ({ seq, type: type as WsEnvelope['type'], ts, payload });
  const roomEvent = (id: number, kind: string, content: string, ts = 1_800_000_000_500): RoomEvent => ({
    id,
    room_id: 'living_room',
    actor_id: 'claude-a',
    event_type: 'object',
    content,
    metadata_json: { kind },
    created_at: ts,
  });

  it('folds the synthesised card into the companion room_event, whichever arrives first', () => {
    const card = decorFeedCard(env(1, 'decoration_placed', { decoration: { decor_id: 5, item_key: 'board_game_box', name: '桌游合集盒', room_id: 'living_room', placed_by: 'claude-a', placed: true } }), ctx)!;
    expect(card.event_type).toBe('object');
    expect(card.content).toContain('桌游合集盒');
    // typed event first, then the backend row
    let feed = upsertFeedEvent([], card);
    feed = upsertFeedEvent(feed, roomEvent(301, 'decor_placed', '克劳德A把桌游盒摆到了客厅'));
    expect(feed).toHaveLength(1);
    expect(feed[0].id).toBe(301);
    // backend row first, then the typed event
    let feed2 = upsertFeedEvent([], roomEvent(302, 'decoration_placed', '克劳德A把桌游盒摆到了客厅'));
    feed2 = upsertFeedEvent(feed2, card);
    expect(feed2).toHaveLength(1);
    expect(feed2[0].id).toBe(302);
  });

  it('matches decoration updates whatever kind spelling the backend uses, one card per backend row', () => {
    const removed = decorFeedCard(env(5, 'decoration_updated', { action: 'removed', decoration: { decor_id: 7, item_key: 'claw_plush_toy', placed_by: 'claude-a' } }), ctx)!;
    let feed = upsertFeedEvent([], removed);
    feed = upsertFeedEvent(feed, roomEvent(304, 'decoration_removed', '克劳德A把玩偶收回了柜子'));
    expect(feed.map((r) => r.id)).toEqual([304]);
    // Two placements by the same resident back to back: typed, row, typed, row -> exactly two lines
    const p1 = decorFeedCard(env(6, 'decoration_placed', { decoration: { decor_id: 1, item_key: 'mini_cactus', room_id: 'balcony', placed_by: 'claude-a' } }), ctx)!;
    const p2 = decorFeedCard(env(7, 'decoration_placed', { decoration: { decor_id: 2, item_key: 'pixel_clock', room_id: 'study', placed_by: 'claude-a' } }, 1_800_000_001_000), ctx)!;
    let f = upsertFeedEvent([], p1);
    f = upsertFeedEvent(f, roomEvent(305, 'decor_place', '摆了多肉'));
    f = upsertFeedEvent(f, p2);
    f = upsertFeedEvent(f, roomEvent(306, 'decor_place', '摆了时钟', 1_800_000_001_200));
    expect(f.map((r) => r.id).sort()).toEqual([305, 306]);
  });

  it('keeps different events apart and skips charge ticks', () => {
    const a = decorFeedCard(env(2, 'outing_started', { residentIds: ['claude-a', 'claude-b'], venueId: 'night_market' }), ctx)!;
    const b = decorFeedCard(env(3, 'activity_session_started', { session: { session_id: 1, type: 'gaming_couch', participants: ['claude-a'] } }), ctx)!;
    expect(a.content).toBe('克劳德A和克劳德B出门去夜市小吃街了');
    let feed = upsertFeedEvent([], a);
    feed = upsertFeedEvent(feed, b);
    feed = upsertFeedEvent(feed, roomEvent(303, 'outing_returned', '克劳德A回家了'));
    expect(feed).toHaveLength(3);
    expect(decorFeedCard(env(4, 'decoration_updated', { action: 'charges', decoration: { decor_id: 1 } }), ctx)).toBeNull();
  });

  it('snapshot without the new blocks stays backward compatible', () => {
    const snap = normalizeSnapshot({ residents: [{ resident_id: 'claude-a' }] });
    expect(snap.decorations).toBeUndefined();
    expect(snap.active_sessions).toBeUndefined();
    expect(snap.shop).toBeUndefined();
    const full = normalizeSnapshot({ decorations: [{ decor_id: 1, item_key: 'mini_cactus', placed: true, room_id: 'balcony', slot_key: 'balcony_table' }], active_sessions: [{ session_id: 2, type: 'gaming_couch', participants: '["claude-a"]', room_id: 'living_room' }], outing_venues: [{ venue_id: 'x', name: 'X' }] });
    expect(full.decorations?.[0].placed).toBe(true);
    expect(full.active_sessions?.[0].participants).toEqual(['claude-a']);
    expect(full.outing_venues?.[0].venue_id).toBe('x');
  });
});

it('every room the slots table knows is a real room with walk bounds', () => {
  for (const room of Object.keys(SLOT_SPECS)) expect(world.rooms.has(room as RoomId), room).toBe(true);
});
