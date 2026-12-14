import * as THREE from 'three';
import type { ResidentId, RoomId } from '@/api/types';
import { chairSeatAnchor, roomFloorY } from './collision';
import { TOWN_EDGES } from './town/town-spec';

export interface NavNode {
  id: string;
  position: THREE.Vector3;
  neighbors: Array<{ id: string; cost: number }>;
}

export type NavGraph = Map<string, NavNode>;

const ROOM_TO_DOOR: Record<RoomId, string> = {
  living_room: 'WP_living_center',
  balcony: 'WP_door_living_balcony',
  study: 'WP_door_hall_study',
  kitchen: 'WP_door_living_kitchen',
  bedroom_claude_a: 'WP_door_hall_bed_a',
  bedroom_claude_b: 'WP_door_hall_bed_b',
  bedroom_gemini_c: 'WP_door_hall_bed_c',
  bedroom_deepseek_d: 'WP_door_hall_bed_d',
  rooftop_terrace: 'WP_roof_entry',
};

const ROOM_PREFIX: Record<RoomId, string[]> = {
  living_room: [
    'WP_living_sofa_1',
    'WP_living_sofa_2',
    'WP_living_table',
    'WP_living_board',
    'WP_living_center',
    'WP_living_dining_n',
    'WP_living_dining_w',
    'WP_living_dining_e',
    'WP_living_dining_s',
  ],
  kitchen: ['WP_kitchen_coffee', 'WP_kitchen_fridge', 'WP_kitchen_center'],
  study: ['WP_study_tieba', 'WP_study_host', 'WP_study_center'],
  balcony: ['WP_balcony_plant', 'WP_balcony_chair'],
  bedroom_claude_a: ['WP_bed_claude_a', 'WP_desk_claude_a'],
  bedroom_claude_b: ['WP_bed_claude_b', 'WP_desk_claude_b'],
  bedroom_gemini_c: ['WP_bed_gemini_c', 'WP_desk_gemini_c'],
  bedroom_deepseek_d: ['WP_bed_deepseek_d', 'WP_desk_deepseek_d'],
  rooftop_terrace: ['WP_roof_bench_1', 'WP_roof_bench_2', 'WP_roof_center', 'WP_roof_grill', 'WP_roof_telescope', 'WP_roof_bench_e'],
};

/** Slot waypoints of a room (seats included). */
export function roomWaypoints(roomId: RoomId): string[] {
  return ROOM_PREFIX[roomId] || [];
}

/** Seats / spots for the activity enums, used when no session plan pins a spot (activities.ts). */
const ACTIVITY_PREFERRED_SLOTS: Record<string, string[] | ((roomId: RoomId) => string[])> = {
  gaming_couch: ['WP_living_sofa_1', 'WP_living_sofa_2'],
  watching_projector: ['WP_living_sofa_2', 'WP_living_sofa_1'],
  playing_board_game: ['WP_living_dining_n', 'WP_living_dining_w', 'WP_living_dining_e', 'WP_living_dining_s'],
  singing_karaoke: ['WP_living_center', 'WP_living_table'],
  rooftop_tea_bbq: ['WP_roof_bench_1', 'WP_roof_bench_2', 'WP_roof_grill', 'WP_roof_bench_e'],
  watering_plants: (roomId) => (roomId === 'balcony' ? ['WP_balcony_plant'] : []),
  // Vinyl on the desk turntable: sit at her desk
  listening_vinyl: (roomId) => (roomId.startsWith('bedroom_') ? [ROOM_PREFIX[roomId][1]] : []),
};

const DINING_SEATS = ['WP_living_dining_n', 'WP_living_dining_w', 'WP_living_dining_e', 'WP_living_dining_s'];

// Floor plan: blender/floorplan.md. Bedrooms + study open onto the corridor; the living room is open
// to the corridor (no wall), the kitchen is open to the living room, the balcony opens off the living room.
const STATIC_EDGES: Array<[string, string]> = [
  // Corridor spine, west -> east
  ['WP_hall_west', 'WP_hall_north_1'],
  ['WP_hall_north_1', 'WP_hall_center'],
  ['WP_hall_center', 'WP_hall_north_2'],
  ['WP_hall_north_2', 'WP_hall_east'],
  // Bedroom + study doors off the corridor
  ['WP_hall_west', 'WP_door_hall_bed_a'],
  ['WP_hall_north_1', 'WP_door_hall_bed_b'],
  ['WP_hall_center', 'WP_door_hall_bed_b'],
  ['WP_hall_center', 'WP_door_hall_bed_c'],
  ['WP_hall_north_2', 'WP_door_hall_bed_c'],
  ['WP_hall_east', 'WP_door_hall_bed_d'],
  ['WP_hall_north_2', 'WP_door_hall_study'],
  ['WP_hall_east', 'WP_door_hall_study'],
  // Corridor <-> living room: the TV console is a low divider; walk in east of it (between console and
  // whiteboard) or west of it (past the bathroom wall)
  ['WP_hall_center', 'WP_living_center'],
  ['WP_hall_center', 'WP_living_board'],
  ['WP_hall_west', 'WP_living_nw'],
  // Living room: open floor between TV console and coffee table links west and east sides
  ['WP_living_nw', 'WP_living_center'],
  ['WP_living_board', 'WP_living_center'],
  ['WP_living_center', 'WP_living_table'],
  // Sofa is entered from the east, past the coffee table's east end
  ['WP_living_table', 'WP_living_sofa_2'],
  ['WP_living_sofa_2', 'WP_living_sofa_1'],
  // West strip between sofa arm and balcony glass
  ['WP_living_nw', 'WP_living_sw'],
  ['WP_living_nw', 'WP_door_living_balcony'],
  ['WP_living_sw', 'WP_door_living_balcony'],
  // Dining seats, each reached from its open side
  ['WP_living_center', 'WP_living_dining_n'],
  ['WP_living_table', 'WP_living_dining_w'],
  ['WP_living_table', 'WP_living_se'],
  ['WP_living_se', 'WP_living_dining_s'],
  ['WP_door_living_kitchen', 'WP_living_dining_e'],
  // Living room <-> open kitchen
  ['WP_living_center', 'WP_door_living_kitchen'],
  // Study: walk behind the chairs (a direct door->host line would cut through the tieba desk)
  ['WP_door_hall_study', 'WP_study_center'],
  ['WP_study_center', 'WP_study_tieba'],
  ['WP_study_tieba', 'WP_study_host'],
  // Balcony internal
  ['WP_door_living_balcony', 'WP_balcony_chair'],
  ['WP_door_living_balcony', 'WP_balcony_plant'],
  ['WP_balcony_chair', 'WP_balcony_plant'],
  // Entrance: doormat inside, then out of the front door (outings fade out / in there)
  ['WP_hall_east', 'WP_entry_mat'],
  ['WP_entry_mat', 'WP_entry_out'],
  // Roof terrace: outdoor stair along the east side up to the landing (rooftop.ts)
  ['WP_entry_out', 'WP_roof_stair_0'],
  ['WP_roof_stair_0', 'WP_roof_stair_1'],
  ['WP_roof_stair_1', 'WP_roof_landing'],
  ['WP_roof_landing', 'WP_roof_entry'],
  ['WP_roof_entry', 'WP_roof_center'],
  ['WP_roof_entry', 'WP_roof_grill'],
  ['WP_roof_center', 'WP_roof_grill'],
  ['WP_roof_center', 'WP_roof_telescope'],
  ['WP_roof_center', 'WP_roof_bench_e'],
  ['WP_roof_grill', 'WP_roof_bench_e'],
  // The bench is entered from its east end (the tea table blocks the front)
  ['WP_roof_bench_e', 'WP_roof_bench_2'],
  ['WP_roof_bench_2', 'WP_roof_bench_1'],
];

/** Rooms whose internal links are fully described by STATIC_EDGES (furniture in the way of a full mesh). */
const EXPLICIT_ROOMS = new Set<RoomId>(['living_room', 'balcony', 'study', 'rooftop_terrace']);

function link(graph: NavGraph, a: string, b: string): void {
  const na = graph.get(a);
  const nb = graph.get(b);
  if (!na || !nb) return;
  const dist = na.position.distanceTo(nb.position);
  if (!na.neighbors.some((n) => n.id === b)) na.neighbors.push({ id: b, cost: dist });
  if (!nb.neighbors.some((n) => n.id === a)) nb.neighbors.push({ id: a, cost: dist });
}

export function buildNavGraph(waypoints: Map<string, THREE.Object3D>): NavGraph {
  const graph: NavGraph = new Map();
  for (const [id, obj] of waypoints.entries()) {
    const pos = new THREE.Vector3();
    obj.getWorldPosition(pos);
    graph.set(id, { id, position: pos, neighbors: [] });
  }

  for (const [a, b] of STATIC_EDGES) {
    link(graph, a, b);
  }
  for (const [a, b] of TOWN_EDGES) {
    link(graph, a, b);
  }

  for (const [roomId, slots] of Object.entries(ROOM_PREFIX) as Array<[RoomId, string[]]>) {
    // These rooms use explicit obstacle-avoiding STATIC_EDGES
    if (EXPLICIT_ROOMS.has(roomId)) continue;
    const door = ROOM_TO_DOOR[roomId];
    for (const s of slots) {
      if (s !== door) link(graph, door, s);
    }
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        link(graph, slots[i], slots[j]);
      }
    }
  }

  return graph;
}

export function findWaypointPath(graph: NavGraph, startId: string, goalId: string): THREE.Vector3[] {
  if (startId === goalId) {
    const n = graph.get(goalId);
    return n ? [n.position.clone()] : [];
  }
  const startNode = graph.get(startId);
  const goalNode = graph.get(goalId);
  if (!startNode || !goalNode) return [];

  const open = new Set<string>([startId]);
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>([[startId, 0]]);
  const fScore = new Map<string, number>([[startId, startNode.position.distanceTo(goalNode.position)]]);

  while (open.size > 0) {
    let current = '';
    let bestF = Infinity;
    for (const id of open) {
      const f = fScore.get(id) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        current = id;
      }
    }

    if (current === goalId) {
      const pathIds: string[] = [current];
      while (cameFrom.has(current)) {
        current = cameFrom.get(current)!;
        pathIds.unshift(current);
      }
      return pathIds.map((id) => graph.get(id)!.position.clone());
    }

    open.delete(current);
    const curNode = graph.get(current)!;
    for (const edge of curNode.neighbors) {
      const tentativeG = (gScore.get(current) ?? Infinity) + edge.cost;
      if (tentativeG < (gScore.get(edge.id) ?? Infinity)) {
        cameFrom.set(edge.id, current);
        gScore.set(edge.id, tentativeG);
        const nbNode = graph.get(edge.id)!;
        fScore.set(edge.id, tentativeG + nbNode.position.distanceTo(goalNode.position));
        open.add(edge.id);
      }
    }
  }

  return [startNode.position.clone(), goalNode.position.clone()];
}

export function findNearestWaypoint(graph: NavGraph, pos: THREE.Vector3): string {
  let bestId = 'WP_living_center';
  let bestDist = Infinity;
  for (const [id, node] of graph.entries()) {
    const d = node.position.distanceToSquared(pos);
    if (d < bestDist) {
      bestDist = d;
      bestId = id;
    }
  }
  return bestId;
}

/** Projects a floor point onto the safe walkable area of a room (collision.ts clampToWalkable). */
export type WalkableClamp = (pos: { x: number; z: number }, roomId: RoomId) => { x: number; z: number };

/** Anchors above this height are seats / beds and are used as-is */
const SEAT_ANCHOR_Y = 0.2;

/**
 * A spot reserved for one resident by an activity planner (session gathering, admiring a decoration).
 * `waypointId` is the graph node to route to, `key` the occupancy key (unique per spot).
 */
export interface PinnedSpot {
  roomId: RoomId;
  waypointId: string;
  position: THREE.Vector3;
  key: string;
}

export interface AllocatedSlot {
  waypointId: string;
  position: THREE.Vector3;
  /** Occupancy key (= waypointId for graph slots, the pin key for planner spots) */
  slotKey?: string;
}

export class SlotAllocator {
  private assigned = new Map<ResidentId, string>();
  private clamp: WalkableClamp | null = null;
  private pins = new Map<ResidentId, PinnedSpot>();

  /** Reserve (or clear) a planner spot; returns true when it actually changed. */
  setPinnedSpot(residentId: ResidentId, spot: PinnedSpot | null): boolean {
    const prev = this.pins.get(residentId);
    if (!spot) {
      if (!prev) return false;
      this.pins.delete(residentId);
      return true;
    }
    if (prev && prev.key === spot.key && prev.roomId === spot.roomId && prev.position.distanceTo(spot.position) < 0.05) return false;
    this.pins.set(residentId, { ...spot, position: spot.position.clone() });
    return true;
  }

  getPinnedSpot(residentId: ResidentId): PinnedSpot | undefined {
    return this.pins.get(residentId);
  }

  /** Free her slot (she left the flat): others may take it. */
  release(residentId: ResidentId): void {
    this.assigned.delete(residentId);
  }

  /** Every standing (floor) result, overflow offsets included, goes through this clamp. */
  setWalkableClamp(clamp: WalkableClamp | null): void {
    this.clamp = clamp;
  }

  getAssigned(residentId: ResidentId): string | undefined {
    return this.assigned.get(residentId);
  }

  /** Residents (other than the pin owners) currently holding a slot someone's pin now reserves. */
  displacedByPins(): ResidentId[] {
    const out: ResidentId[] = [];
    for (const [id, key] of this.assigned.entries()) {
      for (const [owner, pin] of this.pins.entries()) {
        if (owner !== id && pin.key === key) out.push(id);
      }
    }
    return out;
  }

  private safeFloor(pos: THREE.Vector3, roomId: RoomId): THREE.Vector3 {
    if (pos.y - roomFloorY(roomId) > SEAT_ANCHOR_Y || !this.clamp) return pos;
    const c = this.clamp(pos, roomId);
    pos.x = c.x;
    pos.z = c.z;
    return pos;
  }

  allocate(
    residentId: ResidentId,
    roomId: RoomId,
    activity: string,
    graph: NavGraph,
  ): AllocatedSlot {
    // Live snapshots can briefly carry a resident without a known room / activity: treat as living room
    roomId ||= 'living_room';
    activity ||= '';
    const pin = this.pins.get(residentId);
    if (pin && pin.roomId === roomId && graph.has(pin.waypointId)) {
      this.assigned.set(residentId, pin.key);
      // Town outdoor/venue pins sit outside the apartment collision bounds and must not be clamped indoors
      const pos = pin.key.startsWith('venue:') ? pin.position.clone() : this.safeFloor(pin.position.clone(), roomId);
      return { waypointId: pin.waypointId, position: pos, slotKey: pin.key };
    }
    const candidates = this.rankSlots(roomId, activity);
    const usedByOthers = new Set<string>();
    for (const [otherId, wp] of this.assigned.entries()) {
      if (otherId !== residentId) usedByOthers.add(wp);
    }
    // Spots reserved for someone else's session count as taken even before she walks there
    for (const [otherId, p] of this.pins.entries()) {
      if (otherId !== residentId) usedByOthers.add(p.key);
    }

    const freeSlot = candidates.find((wp) => !usedByOthers.has(wp) && graph.has(wp));
    if (freeSlot) {
      this.assigned.set(residentId, freeSlot);
      const seat = chairSeatAnchor(freeSlot);
      if (seat) {
        return { waypointId: freeSlot, position: new THREE.Vector3(seat.x, seat.y, seat.z) };
      }
      return { waypointId: freeSlot, position: this.safeFloor(graph.get(freeSlot)!.position.clone(), roomId) };
    }

    const fallback = candidates.find((wp) => graph.has(wp)) || 'WP_living_center';
    this.assigned.set(residentId, fallback);
    const basePos = graph.get(fallback)?.position.clone() || new THREE.Vector3();
    const order = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'].indexOf(residentId);
    const angle = ((order >= 0 ? order : 0) * Math.PI) / 2 + Math.PI / 4;
    basePos.x += Math.cos(angle) * 0.78;
    basePos.z += Math.sin(angle) * 0.78;
    // Overflow stands beside the anchor on the floor (never mid-air next to a sofa seat), clamped clear
    // of furniture and walls
    basePos.y = roomFloorY(roomId);
    return { waypointId: fallback, position: this.safeFloor(basePos, roomId) };
  }

  private rankSlots(roomId: RoomId, activity: string): string[] {
    const all = ROOM_PREFIX[roomId] || ['WP_living_center'];
    const act = activity.toLowerCase();
    const preferred: string[] = [];

    // Activity enums (shop decorations / sessions) first: "playing_board_game" must not hit the whiteboard
    const special = ACTIVITY_PREFERRED_SLOTS[act.split(':')[0]];
    if (special) {
      preferred.push(...(typeof special === 'function' ? special(roomId) : special));
    } else if (roomId === 'living_room') {
      if (act.includes('coffee') || act.includes('sit') || act.includes('douyin')) {
        preferred.push('WP_living_sofa_1', 'WP_living_sofa_2');
      } else if (act.includes('board') || act.includes('rule')) {
        preferred.push('WP_living_board');
      } else if (act.includes('qq') || act.includes('phone') || act.includes('chat')) {
        preferred.push('WP_living_table', 'WP_living_sofa_2', 'WP_living_center');
      } else if (/eat|meal|dinner|lunch|breakfast|food|dine/.test(act)) {
        preferred.push(...DINING_SEATS);
      }
    } else if (roomId === 'kitchen') {
      if (act.includes('coffee')) preferred.push('WP_kitchen_coffee');
      else if (act.includes('eat') || act.includes('snack')) preferred.push('WP_kitchen_fridge');
    } else if (roomId === 'study') {
      if (act.includes('tieba') || act.includes('brows')) preferred.push('WP_study_tieba');
      else if (act.includes('host')) preferred.push('WP_study_host');
    } else if (roomId === 'balcony') {
      if (act.includes('plant') || act.includes('water')) preferred.push('WP_balcony_plant');
    } else if (roomId === 'rooftop_terrace') {
      if (/telescope|star|望远镜|星/.test(act)) preferred.push('WP_roof_telescope');
      else if (/bbq|grill|烧烤/.test(act)) preferred.push('WP_roof_grill');
      else preferred.push('WP_roof_bench_1', 'WP_roof_bench_2');
    } else if (roomId.startsWith('bedroom_')) {
      // Desk corner for focused solo activities, bedside for resting
      if (/read|writ|study|code|work|desk|draw|diary|journal/.test(act)) preferred.push(all[1]);
      else preferred.push(all[0]);
    }

    return [...new Set([...preferred, ...all])];
  }
}
