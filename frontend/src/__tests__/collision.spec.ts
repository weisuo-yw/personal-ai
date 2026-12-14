import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import layout from '../../blender/layout.json';
import type { RoomId } from '@/api/types';
import {
  bedAnchor,
  buildCollisionWorld,
  chairSeatAnchor,
  clampToWalkable,
  isWalkable,
  MIN_SEPARATION,
  relaxSeparation,
  seatSurfaceY,
  segmentHitsObstacle,
  setCollisionWorld,
  STAND_CLEARANCE,
  type LayoutBox,
  type SeparationAgent,
} from '@/scene/collision';
import { buildNavGraph, SlotAllocator } from '@/scene/pathfinding';

const nodes = (layout as { nodes: LayoutBox[] }).nodes.filter((n) => n.center && n.size);
const world = buildCollisionWorld(nodes);

function rectOf(name: string) {
  const r = world.obstacles.find((o) => o.name === name);
  if (!r) throw new Error(`missing ${name}`);
  return r;
}

function graphFromLayout() {
  const wps = new Map<string, THREE.Object3D>();
  for (const n of (layout as { nodes: Array<{ name: string; position: number[] }> }).nodes) {
    if (!n.name.startsWith('WP_')) continue;
    const o = new THREE.Object3D();
    o.position.set(n.position[0], n.position[1], n.position[2]);
    o.updateMatrixWorld(true);
    wps.set(n.name, o);
  }
  return buildNavGraph(wps);
}

describe('collision world from blender/layout.json', () => {
  it('collects furniture / walls in the walkable height band and skips rugs and sit-on surfaces', () => {
    const names = new Set(world.obstacles.map((o) => o.name));
    expect(names.has('FURN_sofa_base')).toBe(true);
    expect(names.has('FURN_dining_table')).toBe(true);
    expect(names.has('FURN_coffee_table')).toBe(true); // underside at y≈0.31 is still in the band
    expect(names.has('WALL_east_mid_1')).toBe(true);
    expect(names.has('FURN_rug_living')).toBe(false);
    expect(names.has('FURN_sofa_cushion_l')).toBe(false);
    expect(names.has('FURN_bed_mattress_claude_a')).toBe(false);
    expect(names.has('FURN_bed_blanket_claude_a')).toBe(false);
    expect(world.rooms.size).toBe(8);
  });

  it('pushes a point inside furniture out to the nearest safe edge', () => {
    const table = rectOf('FURN_coffee_table');
    const inside = { x: (table.x0 + table.x1) / 2, z: (table.z0 + table.z1) / 2 - 0.05 };
    expect(isWalkable(inside, 'living_room', 0.32, world)).toBe(false);
    const out = clampToWalkable(inside, 'living_room', 0.32, world);
    expect(isWalkable(out, 'living_room', 0.32, world)).toBe(true);
    // Minimal push: it leaves by the closest side, not across the room
    expect(Math.hypot(out.x - inside.x, out.z - inside.z)).toBeLessThan(0.75);
  });

  it('keeps the standing clearance from the sofa, dining table and kitchen counter', () => {
    const probes: Array<[RoomId, number, number]> = [
      ['living_room', -1.36, 3.3], // inside the sofa
      ['living_room', 1.15, 3.55], // dining table centre
      ['living_room', -1.4, 0.3], // TV console
      ['kitchen', 4.3, 2.4], // counter
      ['study', 3.82, 0.9], // tieba chair
      ['bedroom_claude_a', -4.64, -3.35], // bed frame
    ];
    for (const [room, x, z] of probes) {
      const c = clampToWalkable({ x, z }, room, STAND_CLEARANCE, world);
      expect(isWalkable(c, room, STAND_CLEARANCE, world), `${room} ${x},${z} -> ${c.x},${c.z}`).toBe(true);
      for (const o of world.obstacles) {
        const dx = Math.max(o.x0 - c.x, 0, c.x - o.x1);
        const dz = Math.max(o.z0 - c.z, 0, c.z - o.z1);
        expect(Math.hypot(dx, dz), o.name).toBeGreaterThanOrEqual(STAND_CLEARANCE - 1e-6);
      }
    }
  });

  it('pulls a point outside the walls back into its room', () => {
    const room = world.rooms.get('balcony')!;
    const outside = { x: room.x0 - 1.2, z: room.z1 + 0.8 }; // beyond the west outer wall
    const c = clampToWalkable(outside, 'balcony', 0.32, world);
    expect(c.x).toBeGreaterThanOrEqual(room.x0 + 0.32 - 1e-6);
    expect(c.z).toBeLessThanOrEqual(room.z1 - 0.32 + 1e-6);
    expect(isWalkable(c, 'balcony', 0.32, world)).toBe(true);
  });

  it('detects segments that cut through furniture', () => {
    // Straight across the dining table
    expect(segmentHitsObstacle({ x: 0.3, z: 3.55 }, { x: 2.0, z: 3.55 }, 0, world)).toBe(true);
    // Open floor in front of the whiteboard
    expect(segmentHitsObstacle({ x: 0.45, z: 1.1 }, { x: 1.55, z: 0.85 }, 0, world)).toBe(false);
  });

  it('reads seat and bed heights from the furniture boxes', () => {
    expect(seatSurfaceY({ x: -1.8, z: 3.12 }, 0.46, world)).toBeCloseTo(0.47, 2);
    const bed = bedAnchor('bedroom_gemini_c', world)!;
    expect(bed.y).toBeCloseTo(0.46, 2);
    expect(bed.x).toBeCloseTo(0.85, 1);
  });
});

describe('soft repulsion between residents', () => {
  const pairwiseMin = (pts: Map<string, { x: number; z: number }>, ids: string[]) => {
    let min = Infinity;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = pts.get(ids[i])!;
        const b = pts.get(ids[j])!;
        min = Math.min(min, Math.hypot(a.x - b.x, a.z - b.z));
      }
    }
    return min;
  };

  it('spreads four residents stacked on one spot to at least 0.68m', () => {
    const agents: SeparationAgent[] = ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      x: 0.45,
      z: 1.1,
      roomId: 'living_room',
      fixed: false,
    }));
    const out = relaxSeparation(agents, { iterations: 80, world });
    expect(pairwiseMin(out, ['a', 'b', 'c', 'd'])).toBeGreaterThanOrEqual(MIN_SEPARATION - 1e-3);
    for (const p of out.values()) expect(isWalkable(p, 'living_room', STAND_CLEARANCE, world)).toBe(true);
  });

  it('never pushes anyone through a wall, even when crowded into a corner', () => {
    const room = world.rooms.get('bedroom_claude_b')!;
    const corner = { x: room.x1 - 0.4, z: room.z1 - 0.4 };
    const agents: SeparationAgent[] = ['a', 'b', 'c'].map((id, i) => ({
      id,
      x: corner.x + i * 0.05,
      z: corner.z,
      roomId: 'bedroom_claude_b',
      fixed: false,
    }));
    const out = relaxSeparation(agents, { iterations: 80, world });
    expect(pairwiseMin(out, ['a', 'b', 'c'])).toBeGreaterThanOrEqual(MIN_SEPARATION - 1e-3);
    for (const p of out.values()) {
      expect(p.x).toBeLessThanOrEqual(room.x1 - STAND_CLEARANCE + 1e-6);
      expect(p.z).toBeLessThanOrEqual(room.z1 - STAND_CLEARANCE + 1e-6);
      expect(isWalkable(p, 'bedroom_claude_b', STAND_CLEARANCE, world)).toBe(true);
    }
  });

  it('leaves seated residents on their anchors and only moves the stander', () => {
    const agents: SeparationAgent[] = [
      { id: 'sofa1', x: -1.8, z: 3.12, roomId: 'living_room', fixed: true },
      { id: 'sofa2', x: -0.85, z: 3.12, roomId: 'living_room', fixed: true },
      { id: 'stand', x: -0.85, z: 2.75, roomId: 'living_room', fixed: false },
    ];
    const out = relaxSeparation(agents, { iterations: 40, world });
    expect(out.get('sofa1')).toEqual({ x: -1.8, z: 3.12 });
    expect(out.get('sofa2')).toEqual({ x: -0.85, z: 3.12 });
    const s = out.get('stand')!;
    expect(Math.hypot(s.x + 0.85, s.z - 3.12)).toBeGreaterThanOrEqual(MIN_SEPARATION - 1e-3);
  });

  it('ignores residents in different rooms', () => {
    const agents: SeparationAgent[] = [
      { id: 'a', x: 2.15, z: 3.3, roomId: 'living_room', fixed: false },
      { id: 'b', x: 2.3, z: 3.3, roomId: 'kitchen', fixed: false },
    ];
    const out = relaxSeparation(agents, { iterations: 10, world: null });
    expect(out.get('a')).toEqual({ x: 2.15, z: 3.3 });
    expect(out.get('b')).toEqual({ x: 2.3, z: 3.3 });
  });
});

describe('SlotAllocator with walkable clamp', () => {
  it('routes overflow offsets and standing slots through clampToWalkable', () => {
    const graph = graphFromLayout();
    const alloc = new SlotAllocator();
    alloc.setWalkableClamp((p, room) => clampToWalkable(p, room, STAND_CLEARANCE, world));
    const ids = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'] as const;
    // Balcony has only two anchors: the other two overflow next to them
    const spots = ids.map((id) => alloc.allocate(id, 'balcony', 'idle', graph).position);
    for (const p of spots) {
      if (p.y > 0.2) continue; // the balcony chair is a seat anchor
      expect(isWalkable(p, 'balcony', STAND_CLEARANCE, world), `${p.x},${p.z}`).toBe(true);
    }
    // Overflow never floats at seat height
    expect(spots.filter((p) => p.y > 0.2).length).toBeLessThanOrEqual(1);
  });

  it('seats browsing/host residents directly onto study chairs instead of pushing them aside', () => {
    const graph = graphFromLayout();
    const alloc = new SlotAllocator();
    setCollisionWorld(world);
    alloc.setWalkableClamp((p, room) => clampToWalkable(p, room, STAND_CLEARANCE, world));
    try {
      const tiebaSeat = chairSeatAnchor('WP_study_tieba', world)!;
      expect(tiebaSeat).not.toBeNull();
      expect(tiebaSeat.x).toBeCloseTo(3.82, 2);
      expect(tiebaSeat.z).toBeCloseTo(0.9, 2);
      expect(tiebaSeat.y).toBeGreaterThanOrEqual(0.4);

      const allocated = alloc.allocate('deepseek-d', 'study', 'browsing', graph);
      expect(allocated.waypointId).toBe('WP_study_tieba');
      expect(allocated.position.x).toBeCloseTo(3.82, 2);
      expect(allocated.position.z).toBeCloseTo(0.9, 2);
      expect(allocated.position.y).toBeGreaterThanOrEqual(0.4);
    } finally {
      setCollisionWorld(null);
    }
  });
});
