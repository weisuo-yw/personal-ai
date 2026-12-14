import * as THREE from 'three';
import type { ActionClipName, ActiveSession, ResidentId, ResidentState, RoomId, TownVenue } from '@/api/types';
import { workSpotWaypoint } from '@/api/v28-work';
import {
  clampToWalkable,
  getCollisionWorld,
  MIN_SEPARATION,
  OUTDOOR_SEPARATION,
  relaxSeparation,
  roomFloorY,
  STAND_CLEARANCE,
  TOWN_STAND_CLEARANCE,
  type CollisionWorld,
  type SeparationAgent,
} from './collision';
import { roomWaypoints, type NavGraph, type PinnedSpot } from './pathfinding';
import { VENUE_SPOT_WAYPOINTS } from './town/town-spec';
import type { PlannedDecor } from './decor/controller';

/**
 * Activity enums from the decorations / sessions backend -> where residents go and what they play.
 *
 * Single: watering_plants / listening_vinyl / admiring_decor. Multi (sessions): gaming_couch,
 * playing_board_game, singing_karaoke, watching_projector, rooftop_tea_bbq. Outings: `outing:<venue>`.
 * Seats are graph waypoints (sofa, dining chairs, terrace bench); floor spots are clamped walkable with
 * standing clearance and relaxed apart by the same soft-repulsion solver the engine runs every frame, so a
 * gathering never stands inside furniture and never fights the repulsion.
 */

export const OUTING_PREFIX = 'outing:';

export function isOutingActivity(activity: string | null | undefined): boolean {
  return String(activity || '').startsWith(OUTING_PREFIX);
}

/** Out of the flat: `outing != null` or an `outing:*` activity. */
export function isAwayFromHome(state: Pick<ResidentState, 'activity'> & { outing?: unknown }): boolean {
  return Boolean(state.outing) || isOutingActivity(state.activity);
}

/** Base activity name (`outing:night_market` -> `outing`, `working:parcel_sorter` -> `working`). */
export function activityBase(activity: string | null | undefined): string {
  const a = String(activity || '').toLowerCase();
  if (a.startsWith(OUTING_PREFIX)) return 'outing';
  return a.startsWith('working:') ? 'working' : a;
}

/** Billboard clip for the new activity enums (null = let the generic keyword rules decide). */
export const ACTIVITY_CLIPS: Record<string, ActionClipName> = {
  watering_plants: 'happy',
  listening_vinyl: 'happy',
  admiring_decor: 'happy',
  // A handheld controller reads like the phone pose
  gaming_couch: 'phone',
  playing_board_game: 'focused',
  singing_karaoke: 'speak',
  watching_projector: 'happy',
  rooftop_tea_bbq: 'eat',
  // v2.8 on shift at a town venue
  working: 'focused',
};

export function activityClip(activity: string | null | undefined): ActionClipName | null {
  return ACTIVITY_CLIPS[activityBase(activity)] ?? null;
}

type XZ = [number, number];

interface SessionLayout {
  room: RoomId;
  /** Graph seat waypoints, filled in order */
  seats: string[];
  /** Extra seat anchors that are not graph nodes: [x, seatY, z, routeWaypoint] */
  extraSeats?: Array<[number, number, number, string]>;
  /** Standing spots for overflow / standing activities (x, z) */
  floor: XZ[];
  /** What participants look at */
  focus: XZ;
}

/** Gathering layouts per session type (living room / terrace coordinates, see blender/floorplan.md). */
export const SESSION_LAYOUTS: Record<string, SessionLayout> = {
  gaming_couch: {
    room: 'living_room',
    seats: ['WP_living_sofa_1', 'WP_living_sofa_2'],
    // Chaise end of the L-sofa
    extraSeats: [[-1.96, 0.46, 2.55, 'WP_living_sofa_1']],
    floor: [
      [-0.2, 2.75],
      [0.15, 1.55],
    ],
    focus: [-1.4, 0.3],
  },
  watching_projector: {
    room: 'living_room',
    seats: ['WP_living_sofa_2', 'WP_living_sofa_1'],
    extraSeats: [[-1.96, 0.46, 2.55, 'WP_living_sofa_1']],
    floor: [
      [-0.2, 2.75],
      [0.15, 1.55],
    ],
    focus: [1.75, 1.95],
  },
  playing_board_game: {
    room: 'living_room',
    seats: ['WP_living_dining_n', 'WP_living_dining_w', 'WP_living_dining_e', 'WP_living_dining_s'],
    floor: [
      [0.2, 3.0],
      [1.95, 2.85],
    ],
    focus: [1.15, 3.55],
  },
  singing_karaoke: {
    room: 'living_room',
    seats: [],
    // A row between the TV console and the coffee table, facing the sofa
    floor: [
      [-1.55, 1.15],
      [-0.85, 1.15],
      [-2.25, 1.2],
      [-0.15, 1.2],
    ],
    focus: [-1.3, 3.2],
  },
  rooftop_tea_bbq: {
    room: 'rooftop_terrace',
    seats: ['WP_roof_bench_1', 'WP_roof_bench_2'],
    floor: [
      [5.05, -5.78],
      [4.32, -6.0],
      [2.75, -5.5],
    ],
    focus: [3.4, -5.95],
  },
};

export function isSessionActivity(activity: string | null | undefined): boolean {
  return activityBase(activity) in SESSION_LAYOUTS;
}

/** A planned spot plus what to look at once there. */
export interface PlannedSpot extends PinnedSpot {
  focus: THREE.Vector3 | null;
  seated: boolean;
}

function nearestRoomWaypoint(graph: NavGraph, roomId: RoomId, x: number, z: number): string {
  let best = '';
  let bestD = Infinity;
  for (const id of roomWaypoints(roomId)) {
    const n = graph.get(id);
    if (!n) continue;
    const d = (n.position.x - x) ** 2 + (n.position.z - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best || roomWaypoints(roomId).find((id) => graph.has(id)) || 'WP_living_center';
}

function roomCentre(roomId: RoomId, world: CollisionWorld | null): XZ {
  const r = world?.rooms.get(roomId);
  return r ? [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2] : [0.45, 1.1];
}

/**
 * Spots for every participant of one session, all in the session room: seats first, then standing spots
 * (clamped clear of furniture, relaxed >= MIN_SEPARATION apart and away from the seated ones).
 * Participants keep the order given (the backend's order), so plans are stable between frames.
 */
export function planSessionSpots(
  session: Pick<ActiveSession, 'type' | 'room_id' | 'participants'> & { session_id?: string | number },
  graph: NavGraph,
  world: CollisionWorld | null = getCollisionWorld(),
): Map<ResidentId, PlannedSpot> {
  const out = new Map<ResidentId, PlannedSpot>();
  const type = activityBase(session.type);
  const people = [...new Set((session.participants || []).map(String))] as ResidentId[];
  if (!people.length) return out;
  const layout = SESSION_LAYOUTS[type];
  const roomId = ((layout && session.room_id !== layout.room ? session.room_id : layout?.room) || session.room_id || 'living_room') as RoomId;
  const useLayout = layout && layout.room === roomId;
  const floorY = roomFloorY(roomId, world);
  const focusXZ: XZ = useLayout ? layout.focus : roomCentre(roomId, world);
  const focus = new THREE.Vector3(focusXZ[0], floorY + 0.6, focusXZ[1]);
  const keyBase = `session:${session.session_id ?? type}`;

  let i = 0;
  // Graph seats occupy their waypoint (so the allocator keeps everybody else off them)
  const seats: Array<{ x: number; y: number; z: number; route: string; key: string }> = [];
  if (useLayout) {
    for (const wp of layout.seats) {
      const n = graph.get(wp);
      if (n) seats.push({ x: n.position.x, y: n.position.y, z: n.position.z, route: wp, key: wp });
    }
    for (const [x, y, z, route] of layout.extraSeats || []) seats.push({ x, y, z, route, key: `seat:${type}:${x},${z}` });
  }
  for (; i < people.length && i < seats.length; i++) {
    const s = seats[i];
    out.set(people[i], {
      roomId,
      waypointId: s.route,
      position: new THREE.Vector3(s.x, s.y, s.z),
      key: s.key,
      focus,
      seated: true,
    });
  }
  if (i >= people.length) return out;

  // Standing participants: layout spots, then a ring around the focus for anything unexpected
  const floorPts: XZ[] = useLayout ? [...layout.floor] : [];
  const [cx, cz] = focusXZ;
  for (let k = floorPts.length; k < people.length - i; k++) {
    const a = (k / Math.max(1, people.length - i)) * Math.PI * 2 + 0.7;
    floorPts.push([cx + Math.cos(a) * 0.9, cz + Math.sin(a) * 0.9]);
  }
  const standers = people.slice(i);
  const agents: SeparationAgent[] = standers.map((id, k) => {
    const c = clampToWalkable({ x: floorPts[k][0], z: floorPts[k][1] }, roomId, STAND_CLEARANCE, world);
    return { id, x: c.x, z: c.z, roomId, fixed: false };
  });
  // Seated participants push standers away (fixed anchors)
  out.forEach((s, id) => agents.push({ id: `seat:${id}`, x: s.position.x, z: s.position.z, roomId, fixed: true }));
  const relaxed = relaxSeparation(agents, { minDist: MIN_SEPARATION, iterations: 40, radius: STAND_CLEARANCE, world });
  standers.forEach((id, k) => {
    const p = relaxed.get(id)!;
    out.set(id, {
      roomId,
      waypointId: nearestRoomWaypoint(graph, roomId, p.x, p.z),
      position: new THREE.Vector3(p.x, floorY, p.z),
      key: `${keyBase}:${i + k}`,
      focus,
      seated: false,
    });
  });
  return out;
}

/** Standing spot in front of a placed decoration (admiring_decor), clamped walkable. */
export function planAdmireSpot(
  residentId: ResidentId,
  roomId: RoomId,
  decor: PlannedDecor[],
  graph: NavGraph,
  world: CollisionWorld | null = getCollisionWorld(),
): PlannedSpot | null {
  const inRoom = decor.filter((d) => d.roomId === roomId);
  if (!inRoom.length) return null;
  // Her own pieces first, then shared ones; stable by id
  inRoom.sort((a, b) => Number(b.ownerId === residentId) - Number(a.ownerId === residentId) || a.id.localeCompare(b.id));
  const target = inRoom[0];
  const a = target.anchor;
  const fx = Math.sin(a.rotY);
  const fz = Math.cos(a.rotY);
  const floorY = roomFloorY(roomId, world);
  const c = clampToWalkable({ x: a.x + fx * 0.65, z: a.z + fz * 0.65 }, roomId, STAND_CLEARANCE, world);
  return {
    roomId,
    waypointId: nearestRoomWaypoint(graph, roomId, c.x, c.z),
    position: new THREE.Vector3(c.x, floorY, c.z),
    key: `admire:${residentId}`,
    focus: new THREE.Vector3(a.x, a.y, a.z),
    seated: false,
  };
}

/**
 * Sessions to honour this frame: the backend's `active_sessions`, plus ad-hoc gatherings for residents who
 * share a session activity in one room when the backend sent no session block (older backends).
 */
export function effectiveSessions(
  residents: Array<Pick<ResidentState, 'resident_id' | 'room_id' | 'activity' | 'enabled'> & { outing?: unknown }>,
  sessions: ActiveSession[] | null | undefined,
): ActiveSession[] {
  const out: ActiveSession[] = [];
  const covered = new Set<string>();
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s || !Array.isArray(s.participants)) continue;
    // Only participants who are actually home and in the session room gather there
    const here = s.participants.filter((p) => {
      const r = residents.find((x) => x.resident_id === p);
      return r && r.enabled && !isAwayFromHome(r) && r.room_id === s.room_id;
    });
    if (!here.length) continue;
    here.forEach((p) => covered.add(p));
    out.push({ ...s, participants: here });
  }
  const groups = new Map<string, string[]>();
  for (const r of residents) {
    if (!r.enabled || covered.has(r.resident_id) || isAwayFromHome(r)) continue;
    const base = activityBase(r.activity);
    if (!(base in SESSION_LAYOUTS)) continue;
    const k = `${r.room_id}|${base}`;
    groups.set(k, [...(groups.get(k) || []), r.resident_id]);
  }
  for (const [k, ids] of groups) {
    const [room, type] = k.split('|');
    out.push({ session_id: `adhoc:${k}`, type, mode: ids.length > 1 ? 'multi' : 'solo', room_id: room, participants: ids.sort() });
  }
  return out;
}

/**
 * Plans non-overlapping standing spots for every non-away resident currently at a town venue (`venue_id !== 'apartment'`).
 *
 * Workers claim their job's station waypoint first when free; visitors claim remaining distinct spots in the venue.
 * Any additional residents sharing a venue or station spread on an obstacle-clamped ring around the anchor and relax
 * to at least `OUTDOOR_SEPARATION` apart (also staying clear of visible town NPCs and solid town obstacles).
 * Every pin carries a unique per-resident key so two residents in one venue never overwrite or displace each other.
 */
export function planVenueSpots(
  residents: ReadonlyArray<Pick<ResidentState, 'resident_id' | 'room_id' | 'venue_id' | 'activity' | 'enabled'> & { outing?: unknown; work?: ResidentState['work'] }>,
  venues: ReadonlyArray<Pick<TownVenue, 'venue_id' | 'scene_template'>>,
  graph: NavGraph,
  world: CollisionWorld | null = getCollisionWorld(),
  npcAgents: ReadonlyArray<SeparationAgent> = [],
): Map<ResidentId, PlannedSpot> {
  const out = new Map<ResidentId, PlannedSpot>();
  const byVenue = new Map<string, Array<(typeof residents)[number]>>();
  for (const r of residents) {
    if (!r.enabled || isAwayFromHome(r) || !r.venue_id || r.venue_id === 'apartment') continue;
    const arr = byVenue.get(r.venue_id) || [];
    arr.push(r);
    byVenue.set(r.venue_id, arr);
  }

  for (const [venueId, group] of byVenue.entries()) {
    const vObj = venues.find((v) => v.venue_id === venueId);
    const rawSpots =
      VENUE_SPOT_WAYPOINTS[venueId] ||
      (vObj?.scene_template ? VENUE_SPOT_WAYPOINTS[vObj.scene_template] : undefined) ||
      [];
    const spotList = rawSpots.filter((wp) => graph.has(wp));
    if (!spotList.length) continue;

    // Workers with an explicit station waypoint claim first so a visitor never steals the shift station
    const ordered = [...group].sort((a, b) => {
      const aw = workSpotWaypoint(a);
      const bw = workSpotWaypoint(b);
      const aHas = aw && graph.has(aw) ? 1 : 0;
      const bHas = bw && graph.has(bw) ? 1 : 0;
      return bHas - aHas || a.resident_id.localeCompare(b.resident_id);
    });

    const usedWaypoints = new Set<string>();
    const overflowCounts = new Map<string, number>();
    const initial: Array<{
      resident: (typeof residents)[number];
      wpId: string;
      x: number;
      y: number;
      z: number;
    }> = [];

    for (const r of ordered) {
      const workWp = workSpotWaypoint(r);
      let wpId: string | undefined;
      let isOverflow = false;
      if (workWp && graph.has(workWp) && !usedWaypoints.has(workWp)) {
        wpId = workWp;
      } else {
        wpId = spotList.find((wp) => !usedWaypoints.has(wp));
        if (!wpId) {
          isOverflow = true;
          wpId = workWp && graph.has(workWp) ? workWp : spotList[initial.length % spotList.length];
        }
      }
      usedWaypoints.add(wpId);
      const node = graph.get(wpId)!;
      let x = node.position.x;
      const y = node.position.y;
      let z = node.position.z;

      if (isOverflow) {
        const k = overflowCounts.get(wpId) ?? 0;
        overflowCounts.set(wpId, k + 1);
        const angle = (k * Math.PI * 2) / 3 + Math.PI / 5;
        const ringR = OUTDOOR_SEPARATION + 0.12;
        x += Math.cos(angle) * ringR;
        z += Math.sin(angle) * ringR;
      }

      const clamped = clampToWalkable({ x, z, y }, null, TOWN_STAND_CLEARANCE, world, y);
      initial.push({ resident: r, wpId, x: clamped.x, y, z: clamped.z });
    }

    const agents: SeparationAgent[] = initial.map((item) => ({
      id: item.resident.resident_id,
      x: item.x,
      z: item.z,
      y: item.y,
      roomId: null,
      fixed: false,
      radius: TOWN_STAND_CLEARANCE,
      minDist: OUTDOOR_SEPARATION,
    }));
    // Include fixed town NPCs near this venue so planned spots never land on top of an NPC
    for (const npc of npcAgents) agents.push(npc);

    const relaxed = relaxSeparation(agents, {
      minDist: OUTDOOR_SEPARATION,
      iterations: 40,
      radius: TOWN_STAND_CLEARANCE,
      world,
    });

    for (const item of initial) {
      const p = relaxed.get(item.resident.resident_id) ?? { x: item.x, z: item.z };
      out.set(item.resident.resident_id, {
        roomId: item.resident.room_id,
        waypointId: item.wpId,
        position: new THREE.Vector3(p.x, item.y, p.z),
        key: `venue:${venueId}:${item.resident.resident_id}:${item.wpId}`,
        focus: null,
        seated: false,
      });
    }
  }

  return out;
}
