import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGreyboxApartment } from '@/scene/greybox-builder';
import { buildNavGraph, findWaypointPath, SlotAllocator } from '@/scene/pathfinding';

function collectWaypoints(root: THREE.Object3D): Map<string, THREE.Object3D> {
  const map = new Map<string, THREE.Object3D>();
  root.traverse((obj) => {
    if (obj.name.startsWith('WP_')) map.set(obj.name, obj);
  });
  return map;
}

const ROOM_SLOTS: Record<string, string> = {
  living_room: 'WP_living_sofa_1',
  kitchen: 'WP_kitchen_coffee',
  study: 'WP_study_host',
  balcony: 'WP_balcony_plant',
  bedroom_claude_a: 'WP_bed_claude_a',
  bedroom_claude_b: 'WP_bed_claude_b',
  bedroom_gemini_c: 'WP_bed_gemini_c',
  bedroom_deepseek_d: 'WP_bed_deepseek_d',
};

function pathIds(graph: ReturnType<typeof buildNavGraph>, from: string, to: string): string[] {
  const pts = findWaypointPath(graph, from, to);
  return pts.map((p) => [...graph.values()].find((n) => n.position.distanceTo(p) < 1e-6)!.id);
}

describe('floor plan connectivity', () => {
  const root = createGreyboxApartment();
  root.updateMatrixWorld(true);
  const graph = buildNavGraph(collectWaypoints(root));

  it('links every room to every other room through real graph edges', () => {
    const slots = Object.values(ROOM_SLOTS);
    for (const a of slots) {
      for (const b of slots) {
        if (a === b) continue;
        const ids = pathIds(graph, a, b);
        // findWaypointPath falls back to a straight 2-point line when no route exists
        for (let i = 0; i + 1 < ids.length; i++) {
          expect(graph.get(ids[i])!.neighbors.some((n) => n.id === ids[i + 1]), `${a} -> ${b}`).toBe(true);
        }
      }
    }
  });

  it('reaches bedroom D via the corridor, not through the study', () => {
    const ids = pathIds(graph, 'WP_living_sofa_1', 'WP_bed_deepseek_d');
    expect(ids).toContain('WP_door_hall_bed_d');
    expect(ids.some((id) => id.startsWith('WP_study_'))).toBe(false);
  });

  it('seats meals at the dining table and focused work at the bedroom desk', () => {
    const allocator = new SlotAllocator();
    const seats = (['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'] as const).map(
      (id) => allocator.allocate(id, 'living_room', 'eating dinner', graph).waypointId,
    );
    expect(new Set(seats).size).toBe(4);
    expect(seats.every((wp) => wp.startsWith('WP_living_dining_'))).toBe(true);

    const desk = new SlotAllocator().allocate('gemini-c', 'bedroom_gemini_c', 'reading a book', graph);
    expect(desk.waypointId).toBe('WP_desk_gemini_c');
    const bed = new SlotAllocator().allocate('gemini-c', 'bedroom_gemini_c', 'sleeping', graph);
    expect(bed.waypointId).toBe('WP_bed_gemini_c');
  });

  it('keeps bedroom A traffic off the balcony', () => {
    const ids = pathIds(graph, 'WP_bed_claude_a', 'WP_kitchen_coffee');
    expect(ids.some((id) => id.startsWith('WP_balcony_') || id === 'WP_door_living_balcony')).toBe(false);
  });

  it('never routes an edge through a wall or floor-standing furniture', () => {
    const obstacles: Array<{ name: string; box: THREE.Box3 }> = [];
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !/^(WALL_|FURN_)/.test(obj.name)) return;
      const box = new THREE.Box3().setFromObject(obj);
      if (box.max.y - box.min.y < 0.1 || box.min.y > 0.6) return; // rugs, mats, wall-mounted items
      obstacles.push({ name: obj.name, box });
    });
    const inside = (b: THREE.Box3, p: THREE.Vector3) =>
      p.x > b.min.x + 0.02 && p.x < b.max.x - 0.02 && p.z > b.min.z + 0.02 && p.z < b.max.z - 0.02;

    const collisions: string[] = [];
    const seen = new Set<string>();
    for (const node of graph.values()) {
      for (const edge of node.neighbors) {
        const key = [node.id, edge.id].sort().join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        const a = node.position;
        const b = graph.get(edge.id)!.position;
        for (const ob of obstacles) {
          // Seats / furniture the endpoint itself stands on are the destination, not an obstacle
          if (inside(ob.box, a) || inside(ob.box, b)) continue;
          for (let t = 0.05; t < 0.96; t += 0.05) {
            if (inside(ob.box, new THREE.Vector3().lerpVectors(a, b, t))) {
              collisions.push(`${node.id} -> ${edge.id} hits ${ob.name}`);
              break;
            }
          }
        }
      }
    }
    expect(collisions).toEqual([]);
  });
});

describe('pathfinding & slot allocation', () => {
  it('connects any bedroom to kitchen/study/balcony across doors and hall', () => {
    const root = createGreyboxApartment();
    root.updateMatrixWorld(true);
    const graph = buildNavGraph(collectWaypoints(root));

    const path = findWaypointPath(graph, 'WP_bed_claude_a', 'WP_kitchen_coffee');
    expect(path.length).toBeGreaterThanOrEqual(4);
    expect(path[0].x).toBeCloseTo(-3.7, 1);
    expect(path[path.length - 1].x).toBeCloseTo(4.1, 1);
  });

  it('detours around the living room coffee table instead of cutting straight across it', () => {
    const root = createGreyboxApartment();
    root.updateMatrixWorld(true);
    const graph = buildNavGraph(collectWaypoints(root));

    // Sofa is entered from its east end (past the coffee table), so the inner seat goes via the outer one
    const path = findWaypointPath(graph, 'WP_living_sofa_1', 'WP_living_table');
    expect(path.length).toBeGreaterThanOrEqual(3);
    expect(path[1].x).toBeCloseTo(graph.get('WP_living_sofa_2')!.position.x, 3);
    expect(path[0].y).toBeCloseTo(0.46, 2);
    expect(path[path.length - 1].y).toBeCloseTo(0, 2);
  });

  it('allocates distinct slots when 4 residents enter living_room simultaneously', () => {
    const root = createGreyboxApartment();
    root.updateMatrixWorld(true);
    const graph = buildNavGraph(collectWaypoints(root));
    const allocator = new SlotAllocator();

    const a = allocator.allocate('claude-a', 'living_room', 'chatting', graph);
    const b = allocator.allocate('claude-b', 'living_room', 'chatting', graph);
    const c = allocator.allocate('gemini-c', 'living_room', 'chatting', graph);
    const d = allocator.allocate('deepseek-d', 'living_room', 'chatting', graph);

    const uniqueWps = new Set([a.waypointId, b.waypointId, c.waypointId, d.waypointId]);
    expect(uniqueWps.size).toBe(4);
  });
});
