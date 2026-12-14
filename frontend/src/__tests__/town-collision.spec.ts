import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  buildCollisionWorld,
  clampToWalkable,
  isWalkable,
  MIN_SEPARATION,
  OUTDOOR_SEPARATION,
  relaxSeparation,
  roomAt,
  setCollisionWorld,
  setDynamicObstacles,
  setOutdoorBounds,
  TOWN_STAND_CLEARANCE,
  WALK_CLEARANCE,
  type SeparationAgent,
} from '@/scene/collision';
import { extractTownObstacles, isBlockingTownNodeName } from '@/scene/town/town-obstacles';
import { planVenueSpots } from '@/scene/activities';
import { buildNavGraph, SlotAllocator } from '@/scene/pathfinding';
import { ResidentAnimator } from '@/scene/avatar/animator';
import type { CanvasBillboardAvatar } from '@/scene/avatar/canvas-billboard';
import type { ResidentId, ResidentState } from '@/api/types';

function makeBoxMesh(name: string, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): THREE.Mesh {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.name = name;
  mesh.position.set(cx, cy, cz);
  return mesh;
}

/** Merges multiple axis-aligned boxes into one non-indexed BufferGeometry (mimicking Blender `Batch` meshes). */
function makeMergedBoxesMesh(
  name: string,
  boxes: Array<{ cx: number; cy: number; cz: number; sx: number; sy: number; sz: number }>,
): THREE.Mesh {
  const positions: number[] = [];
  for (const b of boxes) {
    const g = new THREE.BoxGeometry(b.sx, b.sy, b.sz).toNonIndexed();
    g.translate(b.cx, b.cy, b.cz);
    const attr = g.getAttribute('position');
    for (let i = 0; i < attr.count; i++) {
      positions.push(attr.getX(i), attr.getY(i), attr.getZ(i));
    }
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mesh = new THREE.Mesh(merged, new THREE.MeshBasicMaterial());
  mesh.name = name;
  return mesh;
}

function makeWaypointMap(entries: Record<string, [number, number, number]>): Map<string, THREE.Object3D> {
  const map = new Map<string, THREE.Object3D>();
  for (const [id, [x, y, z]] of Object.entries(entries)) {
    const obj = new THREE.Object3D();
    obj.name = id;
    obj.position.set(x, y, z);
    obj.updateMatrixWorld(true);
    map.set(id, obj);
  }
  return map;
}

describe('town obstacle extraction & mesh decomposition', () => {
  it('includes solid town props and excludes rugs, overhead wires, cutaway facades and seat surfaces', () => {
    expect(isBlockingTownNodeName('FURN_flea_stall')).toBe(true);
    expect(isBlockingTownNodeName('PROP_red_mailbox')).toBe(true);
    expect(isBlockingTownNodeName('TRUNK_yard_tree_e')).toBe(true);
    expect(isBlockingTownNodeName('LAMPPOST_street_yard_e')).toBe(true);
    expect(isBlockingTownNodeName('WALL_FRONT_cafe_corner_e')).toBe(true);

    expect(isBlockingTownNodeName('FURN_flea_rugs')).toBe(false);
    expect(isBlockingTownNodeName('FURN_pendant_cafe_bar')).toBe(false);
    expect(isBlockingTownNodeName('FURN_nightmarket_wires')).toBe(false);
    expect(isBlockingTownNodeName('WALL_FRONT_cafe_corner_e_facade')).toBe(false);
    expect(isBlockingTownNodeName('WALL_FRONT_cafe_corner_e_door')).toBe(false);
    expect(isBlockingTownNodeName('FURN_cafe_booths')).toBe(false);
    expect(isBlockingTownNodeName('FURN_popup_stage')).toBe(false);
  });

  it('skips hidden template modules while keeping faded cutaway walls solid', () => {
    const root = new THREE.Group();
    const visibleMod = new THREE.Group();
    visibleMod.add(makeBoxMesh('FURN_flea_stall', 14.6, 0.5, 3.5, 1.2, 1.0, 2.0));

    const hiddenTpl = new THREE.Group();
    hiddenTpl.visible = false;
    hiddenTpl.add(makeBoxMesh('FURN_tpl_fountain', 8.0, -1.1, 16.0, 1.5, 1.0, 1.5));

    const cutawayWall = makeBoxMesh('WALL_FRONT_cafe_corner_s', -11.4, 1.2, 4.0, 4.0, 2.4, 0.18);
    cutawayWall.visible = false; // faded out visually in L1 cutaway view
    visibleMod.add(cutawayWall);

    root.add(visibleMod, hiddenTpl);
    const obstacles = extractTownObstacles(root, { alwaysSolidMeshes: new Set([cutawayWall]) });

    expect(obstacles.some((o) => o.name.startsWith('FURN_flea_stall'))).toBe(true);
    expect(obstacles.some((o) => o.name.startsWith('FURN_tpl_fountain'))).toBe(false);
    expect(obstacles.some((o) => o.name.startsWith('WALL_FRONT_cafe_corner_s'))).toBe(true);
  });

  it('decomposes merged U-shaped shelves and doored walls without blocking open interiors or doorways', () => {
    const root = new THREE.Group();
    // Merged north + west shelves (single mesh whose combined AABB covers the whole room)
    const shelves = makeMergedBoxesMesh('FURN_lib_shelves', [
      { cx: 12.5, cy: 1.1, cz: -9.0, sx: 5.0, sy: 2.2, sz: 0.5 },
      { cx: 9.5, cy: 1.1, cz: -6.5, sx: 0.5, sy: 2.2, sz: 4.5 },
    ]);
    // Doored wall with a 1.2 m open doorway around z = 1.2 and a lintel above y = 1.9
    const dooredWall = makeMergedBoxesMesh('WALL_FRONT_cafe_corner_e', [
      { cx: -8.1, cy: 1.2, cz: -0.6, sx: 0.2, sy: 2.4, sz: 2.4 }, // north jamb: z[-1.8, 0.6]
      { cx: -8.1, cy: 1.2, cz: 3.0, sx: 0.2, sy: 2.4, sz: 2.4 }, // south jamb: z[1.8, 4.2]
      { cx: -8.1, cy: 2.15, cz: 1.2, sx: 0.2, sy: 0.5, sz: 1.2 }, // overhead lintel: y[1.9, 2.4]
    ]);
    root.add(shelves, dooredWall);

    const world = buildCollisionWorld([], []);
    setDynamicObstacles('town', extractTownObstacles(root), world);

    // Library center is completely open, while shelves on north & west walls block
    expect(isWalkable({ x: 12.5, z: -6.5, y: 0.1 }, null, 0.34, world)).toBe(true);
    expect(isWalkable({ x: 12.5, z: -9.0, y: 0.1 }, null, 0.34, world)).toBe(false);
    expect(isWalkable({ x: 9.5, z: -6.5, y: 0.1 }, null, 0.34, world)).toBe(false);

    // Cafe doorway at z=1.2 stays open, while both solid wall piers block
    expect(isWalkable({ x: -8.1, z: 1.2, y: 0.1 }, null, 0.22, world)).toBe(true);
    expect(isWalkable({ x: -8.1, z: -0.6, y: 0.1 }, null, 0.22, world)).toBe(false);
    expect(isWalkable({ x: -8.1, z: 3.0, y: 0.1 }, null, 0.22, world)).toBe(false);
  });
});

describe('height-aware 2.5D collision and terrace isolation', () => {
  it('isolates obstacles and roomAt across ground floor, rooftop, and lower hillside terraces', () => {
    const world = buildCollisionWorld(
      [
        { name: 'ROOM_HIT_living_room', center: [0, 0.1, 2], size: [5, 0.2, 4] },
        { name: 'ROOM_HIT_rooftop_terrace', center: [0, 2.7, 2], size: [5, 0.2, 4] },
      ],
      [
        { name: 'GROUND_TABLE', x0: -0.5, x1: 0.5, z0: 1.5, z1: 2.5, yMin: 0, yMax: 0.8 },
        { name: 'ROOF_BENCH', x0: 1.0, x1: 2.0, z0: 1.5, z1: 2.5, yMin: 2.6, yMax: 3.4 },
      ],
    );
    setOutdoorBounds({ x0: -15, x1: 16.5, z0: -18, z1: 25 }, world);

    // roomAt picks the floor matching Y
    expect(roomAt({ x: 0, y: 0, z: 2 }, world)).toBe('living_room');
    expect(roomAt({ x: 0, y: 2.6, z: 2 }, world)).toBe('rooftop_terrace');
    expect(roomAt({ x: 13.6, y: 0, z: 4.1 }, world)).toBeNull();

    // Ground table blocks y=0, not y=2.6; roof bench blocks y=2.6, not y=0
    expect(isWalkable({ x: 0, z: 2, y: 0 }, 'living_room', 0.32, world)).toBe(false);
    expect(isWalkable({ x: 0, z: 2, y: 2.6 }, 'rooftop_terrace', 0.32, world)).toBe(true);
    expect(isWalkable({ x: 1.5, z: 2, y: 2.6 }, 'rooftop_terrace', 0.32, world)).toBe(false);
    expect(isWalkable({ x: 1.5, z: 2, y: 0 }, 'living_room', 0.32, world)).toBe(true);

    // Outdoor resident is never snapped indoors by clampToWalkable(roomId = null)
    const outdoor = clampToWalkable({ x: 13.6, z: 4.1, y: 0 }, null, TOWN_STAND_CLEARANCE, world);
    expect(outdoor.x).toBeCloseTo(13.6, 4);
    expect(outdoor.z).toBeCloseTo(4.1, 4);
  });

  it('separates outdoor residents on the same terrace without disturbing agents on a different terrace', () => {
    const world = buildCollisionWorld([], [
      { name: 'FURN_flea_stall', x0: 14.0, x1: 15.2, z0: 1.9, z1: 5.0, yMin: 0, yMax: 2.0 },
    ]);
    setOutdoorBounds({ x0: -15, x1: 16.5, z0: -18, z1: 25 }, world);

    const agents: SeparationAgent[] = [
      { id: 'a', x: 13.5, z: 4.0, y: 0, roomId: null, fixed: false, minDist: OUTDOOR_SEPARATION, radius: TOWN_STAND_CLEARANCE },
      { id: 'b', x: 13.5, z: 4.0, y: 0, roomId: null, fixed: false, minDist: OUTDOOR_SEPARATION, radius: TOWN_STAND_CLEARANCE },
      { id: 'c', x: 13.5, z: 4.0, y: 0, roomId: null, fixed: false, minDist: OUTDOOR_SEPARATION, radius: TOWN_STAND_CLEARANCE },
      { id: 'lower', x: 13.5, z: 4.0, y: -1.6, roomId: null, fixed: false, minDist: OUTDOOR_SEPARATION, radius: TOWN_STAND_CLEARANCE },
    ];
    const out = relaxSeparation(agents, { minDist: OUTDOOR_SEPARATION, iterations: 40, radius: TOWN_STAND_CLEARANCE, world });

    const pts = ['a', 'b', 'c'].map((id) => out.get(id)!);
    for (let i = 0; i < pts.length; i++) {
      expect(isWalkable({ ...pts[i], y: 0 }, null, TOWN_STAND_CLEARANCE, world)).toBe(true);
      for (let j = i + 1; j < pts.length; j++) {
        expect(Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z)).toBeGreaterThanOrEqual(OUTDOOR_SEPARATION - 1e-3);
      }
    }
    // Agent on lower terrace (y=-1.6) was completely unaffected
    expect(out.get('lower')).toEqual({ x: 13.5, z: 4.0 });
  });
});

describe('town venue spot planning without stacking', () => {
  it('assigns unique keys and non-overlapping spots clear of stalls & NPCs when 3 residents share a 2-spot venue', () => {
    const world = buildCollisionWorld([], [
      { name: 'FURN_flea_stall', x0: 14.0, x1: 15.2, z0: 1.9, z1: 5.0, yMin: 0, yMax: 1.8 },
    ]);
    setOutdoorBounds({ x0: -15, x1: 16.5, z0: -18, z1: 25 }, world);

    const graph = buildNavGraph(
      makeWaypointMap({
        WP_flea_entry: [11.3, 0.04, 3.9],
        WP_flea_stall: [13.5, 0.04, 4.1],
        WP_flea_board: [12.4, 0.04, 2.5],
      }),
    );

    const residents = [
      {
        resident_id: 'claude-a' as ResidentId,
        room_id: 'living_room' as const,
        venue_id: 'flea_market',
        activity: 'working',
        enabled: true,
        work: { job_id: 'flea_clerk', job_name: '跳蚤市场摊主', venue_id: 'flea_market', started_at: 1000, ends_at: 2000 },
      },
      { resident_id: 'claude-b' as ResidentId, room_id: 'living_room' as const, venue_id: 'flea_market', activity: 'idle', enabled: true },
      { resident_id: 'gemini-c' as ResidentId, room_id: 'living_room' as const, venue_id: 'flea_market', activity: 'idle', enabled: true },
    ];
    const npcAgents: SeparationAgent[] = [
      { id: 'npc:stall_keeper', x: 12.4, z: 2.5, y: 0.04, roomId: null, fixed: true, minDist: OUTDOOR_SEPARATION },
    ];

    const pins = planVenueSpots(residents, [{ venue_id: 'flea_market' }], graph, world, npcAgents);
    expect(pins.size).toBe(3);

    const keys = new Set([...pins.values()].map((p) => p.key));
    expect(keys.size).toBe(3);

    const list = [...pins.values()];
    for (let i = 0; i < list.length; i++) {
      const p = list[i].position;
      expect(p.y).toBeCloseTo(0.04, 4);
      expect(isWalkable({ x: p.x, z: p.z, y: p.y }, null, TOWN_STAND_CLEARANCE, world)).toBe(true);
      expect(Math.hypot(p.x - 12.4, p.z - 2.5)).toBeGreaterThanOrEqual(OUTDOOR_SEPARATION - 1e-3);
      for (let j = i + 1; j < list.length; j++) {
        const q = list[j].position;
        expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThanOrEqual(OUTDOOR_SEPARATION - 1e-3);
      }
    }
  });
});

describe('walking avoidance and walker-stander collision separation', () => {
  it('separates two walkers on the same path and gives walkers larger yield weight around standers', () => {
    const world = buildCollisionWorld([], []);
    setOutdoorBounds({ x0: -15, x1: 16.5, z0: -18, z1: 25 }, world);

    // Two oncoming walkers sharing the exact same X line
    const pair: SeparationAgent[] = [
      { id: 'w1', x: 0, z: 5, y: 0, roomId: null, fixed: false, moving: true, dirX: 1, dirZ: 0, radius: WALK_CLEARANCE, minDist: OUTDOOR_SEPARATION },
      { id: 'w2', x: 0, z: 5, y: 0, roomId: null, fixed: false, moving: true, dirX: -1, dirZ: 0, radius: WALK_CLEARANCE, minDist: OUTDOOR_SEPARATION },
    ];
    const separated = relaxSeparation(pair, { iterations: 20, world });
    const p1 = separated.get('w1')!;
    const p2 = separated.get('w2')!;
    expect(Math.hypot(p1.x - p2.x, p1.z - p2.z)).toBeGreaterThanOrEqual(OUTDOOR_SEPARATION - 1e-3);

    // Walker passing a stander: walker yields ~72%, stander ~28%
    const mix: SeparationAgent[] = [
      { id: 'walker', x: 0, z: 5, y: 0, roomId: null, fixed: false, moving: true, radius: WALK_CLEARANCE, minDist: MIN_SEPARATION },
      { id: 'stander', x: 0.2, z: 5, y: 0, roomId: null, fixed: false, moving: false, radius: TOWN_STAND_CLEARANCE, minDist: MIN_SEPARATION },
    ];
    const mixOut = relaxSeparation(mix, { iterations: 10, world });
    const walkerShift = Math.hypot(mixOut.get('walker')!.x - 0, mixOut.get('walker')!.z - 5);
    const standerShift = Math.hypot(mixOut.get('stander')!.x - 0.2, mixOut.get('stander')!.z - 5);
    expect(walkerShift).toBeGreaterThan(standerShift * 2);
  });

  it('ResidentAnimator preserves lateral avoidance offset across update frames while walking', () => {
    const world = buildCollisionWorld([], []);
    setOutdoorBounds({ x0: -15, x1: 16.5, z0: -18, z1: 25 }, world);
    setCollisionWorld(world);

    const graph = buildNavGraph(
      makeWaypointMap({
        WP_living_center: [0, 0, 0],
        WP_entry_out: [6, 0, 0],
      }),
    );
    const group = new THREE.Group();
    const fakeAvatar = {
      residentId: 'claude-b' as ResidentId,
      group,
      setFacing: () => {},
      setPlaybackRate: () => {},
      setSquash: () => {},
      setPose: () => {},
      setFace: () => {},
      setAction: () => {},
      setFade: () => {},
      setProp: () => {},
      update: () => {},
    } as unknown as CanvasBillboardAvatar;

    const allocator = new SlotAllocator();
    const anim = new ResidentAnimator(fakeAvatar, 'living_room', graph, allocator, 'idle');
    anim.startPathTo(new THREE.Vector3(6, 0, 0), 'WP_entry_out', graph, 1.5);
    expect(anim.isMoving()).toBe(true);

    const camera = new THREE.PerspectiveCamera();
    camera.position.set(10, 10, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    const fakeVfx = { spawnDust: () => {} } as unknown as Parameters<ResidentAnimator['update']>[3];
    const state = {
      resident_id: 'claude-b',
      name: 'claude-b',
      room_id: 'living_room',
      activity: 'idle',
      enabled: true,
    } as unknown as ResidentState;

    // Step forward once, then apply a lateral Z avoidance push and step again: Z offset must persist (not snap back to 0)
    anim.update(0.1, state, camera, fakeVfx);
    anim.applySeparationDelta(0, 0.65);
    expect(group.position.z).toBeCloseTo(0.65, 3);

    anim.update(0.05, state, camera, fakeVfx);
    expect(group.position.z).toBeGreaterThan(0.5);

    setCollisionWorld(null);
  });
});
