import * as THREE from 'three';
import type { FaceType, ResidentId, ResidentState, RoomId, SharedDevice, SnatchEventPayload, WeatherType } from '@/api/types';
import {
  bedAnchor,
  clampToWalkable,
  roomAt,
  roomFloorY,
  seatSurfaceY,
  segmentHitsObstacle,
  STAND_CLEARANCE,
  WALK_CLEARANCE,
} from '../collision';
import { isAwayFromHome } from '../activities';
import { findNearestWaypoint, findWaypointPath, type NavGraph, type SlotAllocator } from '../pathfinding';
import type { VfxManager } from '../vfx';
import type { CanvasBillboardAvatar } from './canvas-billboard';
import {
  isSleepActivity,
  resolveActionClip,
  resolveExpression,
  SPRINT_SPEED,
  TRANSIENT_CLIP_MS,
  WALK_SPEED,
  walkPlaybackRate,
  type TransientMoodEvent,
} from './expression';

type TrackKind = 'walk' | 'sprint' | 'hop';

interface MoveTrack {
  kind: TrackKind;
  curve: THREE.CatmullRomCurve3;
  progress: number;
  duration: number;
  startY: number;
  targetPos: THREE.Vector3;
  /** Peak height of a hop arc (m) */
  arc: number;
  onArrive?: () => void;
}

export interface AnimatorFrameContext {
  weather?: WeatherType;
}

/** Above this the resident rests on a seat / bed anchor instead of the floor */
const SEATED_Y = 0.2;
/** Same-room re-slotting walks a bit slower than crossing the flat */
const SHUFFLE_SPEED = 1.0;
/** After a snatch scene: hold position this long, then walk back to a legal slot */
const DRAMA_SETTLE_SEC = 3;
const WAKE_STRETCH_SEC = TRANSIENT_CLIP_MS.stretch / 1000;
/** Outings leave / come back through the front door (WP_entry_out, just outside it) */
export const ENTRY_WAYPOINT = 'WP_entry_out';
const FALLBACK_ENTRY = new THREE.Vector3(6.05, 0, -0.65);
/** Fade at the door (s) */
const OUTING_FADE_SEC = 0.6;

/** home -> leaving (walking to the door) -> fading_out -> hidden ... -> fading_in (at the door) -> home */
export type OutingPhase = 'home' | 'leaving' | 'fading_out' | 'hidden' | 'fading_in';


interface SlotTarget {
  /** Where the resident ends up (bed top, seat surface or safe floor spot) */
  pos: THREE.Vector3;
  waypointId: string;
  /** Bedside floor point to hop up from (sleeping only) */
  approach: THREE.Vector3 | null;
}

export class ResidentAnimator {
  private avatar: CanvasBillboardAvatar;
  readonly residentId: ResidentId;
  private moveTrack: MoveTrack | null = null;
  private transientMood: TransientMoodEvent | null = null;
  private faceHint: { face: FaceType; until: number } | null = null;
  private squashTimer = 0;
  private speakBounceTimer = 0;
  private dustCooldown = 0;
  private walkPhase = Math.random() * 6;
  private breathPhase = Math.random() * 6;
  private currentRoom: RoomId = 'living_room';
  private lastActivity = 'idle';
  /** Activity the current slot was chosen for (same-room re-slotting compares against it) */
  private slotActivity = 'idle';
  private restingY = 0;
  /** Lying on the bed: the floor point to hop back down to */
  private mountPoint: THREE.Vector3 | null = null;
  /** No re-pathing while > 0 (wake-up stretch, post-drama settle) */
  private holdTimer = 0;
  private dramaActive = false;
  private needsSlotCheck = false;
  private faceTarget: THREE.Vector3 | null = null;
  private holdingPhone = false;
  private speedEma = 0;
  private outingPhase: OutingPhase = 'home';
  private fade = 1;
  /** Persistent look-at while idle (session focus, admired decoration) */
  private gaze: THREE.Vector3 | null = null;
  /** Where the current slot put her (soft repulsion may shove her off it; see driftFromSlot) */
  private readonly slotPos = new THREE.Vector3();
  private readonly prevPos = new THREE.Vector3();
  private readonly lastGoodPos = new THREE.Vector3();
  /** Temporary sidestep offset applied while walking so passing residents never stack on a shared spline */
  private readonly avoidOffset = { x: 0, z: 0 };
  /** Unit XZ travel direction of the active spline (used to break head-on walker deadlocks) */
  private readonly moveDir = { x: 0, z: 0 };

  constructor(
    avatar: CanvasBillboardAvatar,
    initialRoom: RoomId,
    graph: NavGraph,
    allocator: SlotAllocator,
    initialActivity = 'idle',
  ) {
    this.avatar = avatar;
    this.residentId = avatar.residentId;
    this.currentRoom = initialRoom || 'living_room';
    this.lastActivity = initialActivity || 'idle';
    this.slotActivity = this.lastActivity;
    const slot = allocator.allocate(this.residentId, this.currentRoom, this.slotActivity, graph);
    const target = this.resolveTarget(slot, this.currentRoom, this.slotActivity);
    this.restingY = target.pos.y;
    this.mountPoint = target.approach;
    this.avatar.group.position.copy(target.pos);
    this.slotPos.copy(target.pos);
    this.prevPos.copy(target.pos);
    this.lastGoodPos.copy(target.pos);
  }

  get room(): RoomId {
    return this.currentRoom;
  }

  isMoving(): boolean {
    return this.moveTrack !== null;
  }

  /** Mid-hop onto or off a bed: fixed anchor during the short parabolic arc */
  isHopping(): boolean {
    return this.moveTrack?.kind === 'hop';
  }

  /** Unit XZ heading while walking/sprinting, or null when idle/hopping. */
  getMoveHeading(): { x: number; z: number } | null {
    if (!this.moveTrack || this.moveTrack.kind === 'hop') return null;
    if (Math.hypot(this.moveDir.x, this.moveDir.z) < 1e-4) return null;
    return { x: this.moveDir.x, z: this.moveDir.z };
  }

  /**
   * Applies a collision-separation push from `separateResidents()`.
   * For standing residents this shifts their floor position directly; for walkers/sprinters it accumulates
   * into `avoidOffset` (clamped to keep them near their route) and shifts the current frame position immediately
   * so moving residents curve around each other and around standers instead of overlapping.
   */
  applySeparationDelta(dx: number, dz: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dz)) return;
    if (Math.abs(dx) < 1e-7 && Math.abs(dz) < 1e-7) return;
    if (this.moveTrack && this.moveTrack.kind !== 'hop') {
      const prevX = this.avoidOffset.x;
      const prevZ = this.avoidOffset.z;
      let nx = prevX + dx;
      let nz = prevZ + dz;
      const mag = Math.hypot(nx, nz);
      const maxAvoid = 1.15;
      if (mag > maxAvoid) {
        nx = (nx / mag) * maxAvoid;
        nz = (nz / mag) * maxAvoid;
      }
      this.avoidOffset.x = nx;
      this.avoidOffset.z = nz;
      this.avatar.group.position.x += nx - prevX;
      this.avatar.group.position.z += nz - prevZ;
    } else if (!this.moveTrack) {
      this.avatar.group.position.x += dx;
      this.avatar.group.position.z += dz;
    }
  }

  /** On a fixed seat / bed anchor: never pushed around by soft repulsion */
  isSeated(): boolean {
    return !this.moveTrack && (this.aboveFloor(this.restingY) > SEATED_Y || this.mountPoint !== null);
  }

  isInDrama(): boolean {
    return this.dramaActive;
  }

  get outing(): OutingPhase {
    return this.outingPhase;
  }

  /** Out of the flat and faded away: no collision, no soft repulsion, not clickable */
  isHidden(): boolean {
    return this.outingPhase === 'hidden';
  }

  /** Re-evaluate the slot on the next sync (a planner pinned / released a spot). */
  requestSlotCheck(): void {
    this.needsSlotCheck = true;
  }

  /** Look at this point while standing / sitting still (null = free). */
  setGaze(target: THREE.Vector3 | null): void {
    this.gaze = target ? target.clone() : null;
  }

  /** Created while already out: wait hidden at the front door. */
  startAway(graph: NavGraph): void {
    const door = graph.get(ENTRY_WAYPOINT)?.position || FALLBACK_ENTRY;
    this.moveTrack = null;
    this.mountPoint = null;
    this.avoidOffset.x = 0;
    this.avoidOffset.z = 0;
    this.avatar.group.position.copy(door);
    this.restingY = door.y;
    this.prevPos.copy(door);
    this.lastGoodPos.copy(door);
    this.outingPhase = 'hidden';
    this.fade = 0;
    this.avatar.setFade(0);
    this.avatar.group.visible = false;
  }

  /** Height above the floor of the room she is in (the roof terrace floor is ~2.6 m up). */
  private aboveFloor(y: number, roomId: RoomId = this.currentRoom): number {
    return y - roomFloorY(roomId);
  }

  private leaveHome(graph: NavGraph, allocator: SlotAllocator): void {
    this.outingPhase = 'leaving';
    this.gaze = null;
    allocator.release(this.residentId);
    const door = graph.get(ENTRY_WAYPOINT)?.position.clone() || FALLBACK_ENTRY.clone();
    const go = () =>
      this.startPathTo(door, ENTRY_WAYPOINT, graph, WALK_SPEED, () => {
        if (this.outingPhase === 'leaving') this.outingPhase = 'fading_out';
      });
    if (this.mountPoint) {
      const down = this.mountPoint.clone();
      this.mountPoint = null;
      this.hopTo(down, 0.42, 0.22, go);
    } else {
      go();
    }
  }

  /** Back from the outing: fade in at the front door, then walk to a slot in `room`. */
  private comeHome(room: RoomId, activity: string, graph: NavGraph, allocator: SlotAllocator): void {
    const door = graph.get(ENTRY_WAYPOINT)?.position || FALLBACK_ENTRY;
    if (this.outingPhase === 'hidden') {
      this.avatar.group.position.copy(door);
      this.prevPos.copy(door);
      this.restingY = door.y;
      this.moveTrack = null;
      this.avoidOffset.x = 0;
      this.avoidOffset.z = 0;
    }
    this.mountPoint = null;
    this.outingPhase = 'fading_in';
    this.avatar.group.visible = true;
    this.currentRoom = room;
    this.slotActivity = activity;
    this.needsSlotCheck = false;
    const slot = allocator.allocate(this.residentId, room, activity, graph);
    this.goToSlot(this.resolveTarget(slot, room, activity), graph, WALK_SPEED, false);
  }

  /** Seat / bed / safe floor spot for an allocated waypoint. */
  private resolveTarget(slot: { waypointId: string; position: THREE.Vector3 }, roomId: RoomId, activity: string): SlotTarget {
    const pos = slot.position.clone();
    if (isSleepActivity(activity) && roomId.startsWith('bedroom_') && slot.waypointId.startsWith('WP_bed_')) {
      const bed = bedAnchor(roomId);
      if (bed) {
        return { pos: new THREE.Vector3(bed.x, bed.y, bed.z), waypointId: slot.waypointId, approach: pos };
      }
    }
    if (pos.y - roomFloorY(roomId) > SEATED_Y) {
      // Sit flush on the real cushion / seat top of the loaded model
      pos.y = seatSurfaceY(pos, pos.y);
    }
    return { pos, waypointId: slot.waypointId, approach: null };
  }

  syncState(
    state: ResidentState,
    devices: SharedDevice[],
    graph: NavGraph,
    allocator: SlotAllocator,
  ): void {
    this.avatar.group.visible = state.enabled && this.outingPhase !== 'hidden';
    const activity = state.activity || 'idle';
    const room = state.room_id || 'living_room';

    // Waking up: stretch in place before anything else moves her off the bed
    if (isSleepActivity(this.lastActivity) && !isSleepActivity(activity)) {
      this.triggerTransient('stretch');
      this.holdTimer = Math.max(this.holdTimer, WAKE_STRETCH_SEC);
    }
    this.lastActivity = activity;

    const heldDevice = devices.find((d) => d.holder_id === this.residentId);
    this.holdingPhone = heldDevice?.device_id === 'shared_qq_phone' || heldDevice?.device_id === 'sofa_douyin_pad';
    if (heldDevice?.device_id === 'shared_qq_phone') {
      this.avatar.setProp(heldDevice.phase === 'throttled' ? 'phone_hot' : 'phone');
    } else if (heldDevice?.device_id === 'sofa_douyin_pad') {
      this.avatar.setProp('pad');
    } else if (activity.includes('coffee')) {
      this.avatar.setProp('coffee');
    } else if (activity.includes('eat') || activity.includes('snack')) {
      this.avatar.setProp('snack');
    } else if (activity.includes('clean')) {
      this.avatar.setProp('broom');
    } else {
      this.avatar.setProp('none');
    }

    if (!state.enabled || this.holdTimer > 0 || this.dramaActive) return;

    // Outings: walk to the front door and fade out; on return fade in there and walk back to the room
    if (isAwayFromHome(state)) {
      if (this.outingPhase === 'home' || this.outingPhase === 'fading_in') this.leaveHome(graph, allocator);
      return;
    }
    if (this.outingPhase === 'fading_out' || this.outingPhase === 'hidden') {
      this.comeHome(room, activity, graph, allocator);
      return;
    }
    if (this.outingPhase === 'leaving') {
      // Changed her mind before reaching the door
      this.outingPhase = 'home';
      this.needsSlotCheck = true;
    }

    if (room !== this.currentRoom) {
      this.currentRoom = room;
      this.slotActivity = activity;
      this.needsSlotCheck = false;
      const slot = allocator.allocate(this.residentId, room, activity, graph);
      this.goToSlot(this.resolveTarget(slot, room, activity), graph, WALK_SPEED, false);
      return;
    }

    // Same room: a new activity may want a different spot (sofa -> dining table, bedside -> bed...)
    if (activity !== this.slotActivity || this.needsSlotCheck) {
      const force = this.needsSlotCheck;
      this.needsSlotCheck = false;
      this.slotActivity = activity;
      const before = allocator.getAssigned(this.residentId);
      const slot = allocator.allocate(this.residentId, room, activity, graph);
      const target = this.resolveTarget(slot, room, activity);
      const here = this.avatar.group.position;
      const away = Math.hypot(here.x - target.pos.x, here.z - target.pos.z) > 0.25 || Math.abs(here.y - target.pos.y) > 0.12;
      const changed =
        force || (slot.slotKey ?? slot.waypointId) !== before || (target.approach !== null) !== (this.mountPoint !== null);
      if (changed && away) {
        const isTownVenue = Boolean(slot.slotKey?.startsWith('venue:'));
        this.goToSlot(target, graph, isTownVenue ? WALK_SPEED : SHUFFLE_SPEED, !isTownVenue);
      }
    }
  }

  /**
   * Walk to a slot: hop off the bed first if lying on it, walk straight when the line is clear (short
   * same-room shuffles), otherwise follow the waypoint graph; sleeping ends with a hop onto the bed.
   */
  /**
   * How far (XZ) a standing, idle resident has been pushed off her slot by soft repulsion (0 while walking,
   * seated, in a scene or out of the flat).
   */
  driftFromSlot(): number {
    if (this.moveTrack || this.dramaActive || this.holdTimer > 0 || this.outingPhase !== 'home' || this.isSeated()) return 0;
    const p = this.avatar.group.position;
    return Math.hypot(p.x - this.slotPos.x, p.z - this.slotPos.z);
  }

  private goToSlot(target: SlotTarget, graph: NavGraph, speed: number, sameRoom: boolean): void {
    this.slotPos.copy(target.pos);
    const walk = () => {
      const floorGoal = target.approach ?? target.pos;
      const onArrive = target.approach
        ? () => {
            this.hopTo(target.pos, 0.5, 0.3, () => {
              this.mountPoint = target.approach!.clone();
            });
          }
        : undefined;
      const here = this.avatar.group.position;
      const direct =
        sameRoom &&
        this.aboveFloor(here.y) < SEATED_Y &&
        this.aboveFloor(floorGoal.y) < SEATED_Y &&
        here.distanceTo(floorGoal) < 3.2 &&
        !segmentHitsObstacle(here, floorGoal, 0.16);
      if (direct) this.walkStraight(floorGoal, speed, onArrive);
      else this.startPathTo(floorGoal, target.waypointId, graph, speed, onArrive);
    };

    if (this.mountPoint) {
      const down = this.mountPoint.clone();
      this.mountPoint = null;
      this.hopTo(down, 0.42, 0.22, walk);
    } else {
      walk();
    }
  }

  startPathTo(
    destination: THREE.Vector3,
    destWaypointId: string,
    graph: NavGraph,
    speed = WALK_SPEED,
    onArrive?: () => void,
    kind: TrackKind = 'walk',
  ): void {
    this.mountPoint = null;
    const startWp = findNearestWaypoint(graph, this.avatar.group.position);
    const pts = findWaypointPath(graph, startWp, destWaypointId);
    const fullPts = [this.avatar.group.position.clone(), ...pts];
    if (fullPts[fullPts.length - 1].distanceTo(destination) > 0.08) {
      fullPts.push(destination.clone());
    }
    const cleaned: THREE.Vector3[] = [];
    for (const p of fullPts) {
      if (cleaned.length === 0 || cleaned[cleaned.length - 1].distanceTo(p) > 0.05) {
        cleaned.push(p);
      }
    }
    if (cleaned.length < 2) {
      this.restingY = destination.y;
      this.avatar.group.position.copy(destination);
      this.squashTimer = 0.22;
      onArrive?.();
      return;
    }

    const curve = new THREE.CatmullRomCurve3(cleaned, false, 'catmullrom', 0.08);
    const len = Math.max(0.2, curve.getLength());
    this.moveTrack = {
      kind,
      curve,
      progress: 0,
      duration: len / speed,
      startY: this.avatar.group.position.y,
      targetPos: destination.clone(),
      arc: 0,
      onArrive,
    };
  }

  /**
   * Two-point track. A zero-length CatmullRomCurve3 has arc length 0 and getPointAt() returns NaN (0/0),
   * which would wipe the resident off screen for good, so a (near) zero move just lands in place.
   */
  private straightTrack(kind: TrackKind, destination: THREE.Vector3, duration: number, arc: number, onArrive?: () => void): void {
    const start = this.avatar.group.position.clone();
    if (start.distanceTo(destination) < 0.01) {
      this.moveTrack = null;
      this.restingY = destination.y;
      this.avatar.group.position.copy(destination);
      onArrive?.();
      return;
    }
    this.moveTrack = {
      kind,
      curve: new THREE.CatmullRomCurve3([start, destination.clone()]),
      progress: 0,
      duration: Math.max(0.05, duration),
      startY: start.y,
      targetPos: destination.clone(),
      arc,
      onArrive,
    };
  }

  private walkStraight(destination: THREE.Vector3, speed: number, onArrive?: () => void, kind: TrackKind = 'walk'): void {
    this.mountPoint = null;
    const dist = Math.max(0.15, this.avatar.group.position.distanceTo(destination));
    this.straightTrack(kind, destination, dist / speed, 0, onArrive);
  }

  /** Short parabolic hop (onto / off the bed). */
  private hopTo(destination: THREE.Vector3, duration: number, arc: number, onArrive?: () => void): void {
    this.avoidOffset.x = 0;
    this.avoidOffset.z = 0;
    this.straightTrack('hop', destination, duration, arc, onArrive);
  }

  /** Straight sprint when the line is clear, otherwise the same speed along the waypoint graph. */
  sprintTo(destination: THREE.Vector3, speed = SPRINT_SPEED, onArrive?: () => void, graph?: NavGraph): void {
    const here = this.avatar.group.position;
    if (graph && segmentHitsObstacle(here, destination, 0.16)) {
      this.startPathTo(destination, findNearestWaypoint(graph, destination), graph, speed, onArrive, 'sprint');
      return;
    }
    this.walkStraight(destination, speed, onArrive, 'sprint');
  }

  /** Snatch scene in progress: room changes / re-slotting wait until it settles. */
  beginDrama(): void {
    this.dramaActive = true;
    this.mountPoint = null;
  }

  /** Scene over: hold the pose for a beat, then walk back to a legal slot if not on one. */
  endDrama(settleSec = DRAMA_SETTLE_SEC): void {
    this.dramaActive = false;
    this.holdTimer = Math.max(this.holdTimer, settleSec);
    this.needsSlotCheck = true;
  }

  /**
   * Backend `expression` tag of a spoken line (resident_speak / npc.dialogue): overrides only the face for a few
   * seconds, then falls back to the activity / vitals driven face by itself (no clip or pose change).
   */
  hintFace(face: FaceType, ms = 5000): void {
    this.faceHint = { face, until: Date.now() + Math.max(500, ms) };
  }

  triggerTransient(kind: TransientMoodEvent['kind']): void {
    this.transientMood = { kind, triggeredAt: Date.now() };
    if (kind === 'speak' || kind === 'clicked') {
      this.speakBounceTimer = 0.28;
    }
  }

  /** Turn (paper flip) toward a point, e.g. the resident being spoken to. */
  faceToward(target: THREE.Vector3): void {
    this.faceTarget = target.clone();
  }

  update(
    dt: number,
    state: ResidentState,
    camera: THREE.Camera,
    vfx: VfxManager,
    ctx: AnimatorFrameContext = {},
  ): void {
    if (!state.enabled) return;
    if (this.holdTimer > 0) this.holdTimer = Math.max(0, this.holdTimer - dt);

    // Front-door fade for outings
    if (this.outingPhase === 'fading_out') {
      this.fade = Math.max(0, this.fade - dt / OUTING_FADE_SEC);
      if (this.fade <= 0) {
        this.outingPhase = 'hidden';
        this.avatar.group.visible = false;
      }
    } else if (this.outingPhase === 'fading_in') {
      this.fade = Math.min(1, this.fade + dt / OUTING_FADE_SEC);
      if (this.fade >= 1) this.outingPhase = 'home';
    } else if (this.outingPhase !== 'hidden' && this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / OUTING_FADE_SEC);
    }
    this.avatar.setFade(this.fade);
    if (this.outingPhase === 'hidden') return;

    let jumpOffsetY = 0;
    const isMoving = this.moveTrack !== null;
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    camRight.y = 0;
    camRight.normalize();

    const pos = this.avatar.group.position;
    // Self-heal: a non-finite position (bad track / external push) would hide her permanently
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
      pos.copy(this.lastGoodPos);
      this.moveTrack = null;
      this.needsSlotCheck = true;
    } else {
      this.lastGoodPos.copy(pos);
    }
    if (!Number.isFinite(this.speedEma)) this.speedEma = 0;

    // Real ground speed drives the walk cadence: 1.0x at a stroll, 1.45x at a sprint
    const groundSpeed = dt > 0 ? Math.hypot(pos.x - this.prevPos.x, pos.z - this.prevPos.z) / dt : 0;
    this.prevPos.copy(pos);
    this.speedEma += (groundSpeed - this.speedEma) * Math.min(1, dt * 10);
    const cadence = isMoving && this.moveTrack!.kind !== 'hop' ? walkPlaybackRate(this.speedEma) : 1;
    this.avatar.setPlaybackRate(cadence);

    if (this.moveTrack) {
      const track = this.moveTrack;
      track.progress += dt / track.duration;
      const t = Math.min(1, track.progress);
      const nextPos = track.curve.getPointAt(t);
      const tangent = track.curve.getTangentAt(t);
      const tLen = Math.hypot(tangent.x, tangent.z);
      if (tLen > 1e-4) {
        this.moveDir.x = tangent.x / tLen;
        this.moveDir.z = tangent.z / tLen;
      }

      if (track.kind === 'hop') {
        this.avoidOffset.x = 0;
        this.avoidOffset.z = 0;
      } else {
        // Gently relax sidestep avoidance back toward the spline once clear of other residents
        const decay = Math.exp(-2.8 * dt);
        this.avoidOffset.x *= decay;
        this.avoidOffset.z *= decay;
      }

      let targetX = nextPos.x + this.avoidOffset.x;
      let targetZ = nextPos.z + this.avoidOffset.z;
      if (track.kind !== 'hop' && Math.hypot(this.avoidOffset.x, this.avoidOffset.z) > 0.01) {
        const physRoom = roomAt({ x: targetX, y: nextPos.y, z: targetZ });
        const clamped = clampToWalkable({ x: targetX, z: targetZ, y: nextPos.y }, physRoom, WALK_CLEARANCE, undefined, nextPos.y);
        if (Math.hypot(clamped.x - nextPos.x, clamped.z - nextPos.z) <= 1.25) {
          this.avoidOffset.x = clamped.x - nextPos.x;
          this.avoidOffset.z = clamped.z - nextPos.z;
          targetX = clamped.x;
          targetZ = clamped.z;
        }
      }

      const proj = (targetX - pos.x) * camRight.x + (targetZ - pos.z) * camRight.z;
      if (Math.abs(proj) > 0.002) {
        this.avatar.setFacing(proj >= 0 ? 1 : -1);
      }

      pos.x = targetX;
      pos.z = targetZ;

      if (track.kind === 'hop') {
        // Smooth arc: eased height blend plus a parabola on top
        const e = t * t * (3 - 2 * t);
        pos.y = THREE.MathUtils.lerp(track.startY, track.targetPos.y, e) + Math.sin(t * Math.PI) * track.arc;
        jumpOffsetY = Math.sin(t * Math.PI) * track.arc;
      } else {
        this.walkPhase += dt * 10 * cadence;
        const stepArc = Math.abs(track.targetPos.y - track.startY) > 0.1 ? Math.sin(t * Math.PI) * 0.16 : 0;
        jumpOffsetY = Math.abs(Math.sin(this.walkPhase)) * 0.085 + stepArc;
        pos.y = nextPos.y + jumpOffsetY;

        this.dustCooldown -= dt;
        if (this.dustCooldown <= 0 && nextPos.y < 0.08) {
          this.dustCooldown = track.kind === 'sprint' ? 0.12 : 0.22;
          vfx.spawnDust(pos);
        }
      }

      if (t >= 1) {
        this.restingY = track.targetPos.y;
        if (track.kind === 'hop') {
          pos.copy(track.targetPos);
        } else {
          // Keep any active sidestep offset on arrival so she never snaps onto someone occupying the goal
          pos.set(targetX, track.targetPos.y, targetZ);
        }
        this.avoidOffset.x = 0;
        this.avoidOffset.z = 0;
        this.moveDir.x = 0;
        this.moveDir.z = 0;
        this.moveTrack = null;
        this.squashTimer = 0.22;
        track.onArrive?.();
      }
    } else {
      if (this.faceTarget) {
        const proj = (this.faceTarget.x - pos.x) * camRight.x + (this.faceTarget.z - pos.z) * camRight.z;
        if (Math.abs(proj) > 0.03) this.avatar.setFacing(proj >= 0 ? 1 : -1);
        this.faceTarget = null;
      } else if (this.gaze && !this.speakBounceTimer) {
        const proj = (this.gaze.x - pos.x) * camRight.x + (this.gaze.z - pos.z) * camRight.z;
        if (Math.abs(proj) > 0.08) this.avatar.setFacing(proj >= 0 ? 1 : -1);
      }
      if (this.speakBounceTimer > 0) {
        this.speakBounceTimer = Math.max(0, this.speakBounceTimer - dt);
        const p = 1 - this.speakBounceTimer / 0.28;
        jumpOffsetY = Math.sin(p * Math.PI) * 0.075;
      }
      pos.y = this.restingY + jumpOffsetY;
    }

    this.breathPhase += dt * 2.2;
    let sx = 1;
    let sy = 1;
    if (this.squashTimer > 0) {
      this.squashTimer = Math.max(0, this.squashTimer - dt);
      const p = 1 - this.squashTimer / 0.22;
      const wave = Math.sin(p * Math.PI);
      sx = 1 + wave * 0.12;
      sy = 1 - wave * 0.12;
    } else if (!isMoving) {
      sy = 1 + Math.sin(this.breathPhase) * 0.015;
      sx = 1 / Math.sqrt(sy);
    }
    this.avatar.setSquash(sx, sy);

    const lying = this.mountPoint !== null && isSleepActivity(this.lastActivity);
    const pose =
      state.pose || (lying || isSleepActivity(this.lastActivity) ? 'sleep' : this.aboveFloor(this.restingY) > SEATED_Y ? 'sit' : 'stand');
    let face = resolveExpression(state, this.transientMood);
    if (this.faceHint) {
      if (Date.now() < this.faceHint.until) face = this.faceHint.face;
      else this.faceHint = null;
    }
    const clip = resolveActionClip({
      moving: this.moveTrack !== null,
      pose,
      face,
      activity: this.lastActivity,
      transient: this.transientMood,
      holdingPhone: this.holdingPhone,
      weather: ctx.weather,
      roomId: this.currentRoom,
    });
    this.avatar.setPose(pose);
    this.avatar.setFace(face);
    this.avatar.setAction(clip);
    this.avatar.update(dt, camera, jumpOffsetY);
  }
}

/** Clamp a floor point into `roomId`'s walkable area with standing clearance. */
function safeFloorPoint(p: THREE.Vector3, roomId: RoomId): THREE.Vector3 {
  const c = clampToWalkable(p, roomId, STAND_CLEARANCE);
  return new THREE.Vector3(c.x, 0, c.z);
}

export function playSnatchDrama(options: {
  payload: SnatchEventPayload;
  animators: Map<ResidentId, ResidentAnimator>;
  avatars: Map<ResidentId, CanvasBillboardAvatar>;
  vfx: VfxManager;
  graph: NavGraph;
  onCameraShake: () => void;
}): void {
  const { payload, animators, avatars, vfx, graph, onCameraShake } = options;
  const attackerAnim = animators.get(payload.attackerId);
  const defenderAvatar = avatars.get(payload.defenderId);
  const attackerAvatar = avatars.get(payload.attackerId);
  const defenderAnim = animators.get(payload.defenderId);
  if (!attackerAnim || !defenderAvatar || !attackerAvatar || !defenderAnim) return;

  const roomId = defenderAnim.room;
  const defPos = defenderAvatar.group.position.clone();
  const dir = attackerAvatar.group.position.clone().sub(defPos);
  dir.y = 0;
  if (dir.lengthSq() < 0.01) dir.set(1, 0, 0);
  dir.normalize();
  // Clash spot beside the defender, but never inside the sofa / table / a wall
  const clashPos = safeFloorPoint(defPos.clone().addScaledVector(dir, 0.56), roomId);

  attackerAnim.beginDrama();
  attackerAnim.sprintTo(
    clashPos,
    SPRINT_SPEED,
    () => {
      const mid = clashPos.clone().lerp(defPos, 0.5);
      vfx.spawnSnatchClash(mid);
      onCameraShake();

      if (payload.succeeded) {
        vfx.spawnFlyingPhone(defPos, clashPos);
        attackerAnim.triggerTransient('snatch_won');
        defenderAnim.triggerTransient('snatch_lost');
        vfx.setGraceShield(payload.attackerId, payload.graceUntil, payload.graceSec || 95);
        attackerAnim.endDrama();
      } else {
        const away = clashPos.clone().sub(defPos);
        away.y = 0;
        if (away.lengthSq() < 1e-4) away.copy(dir);
        away.normalize();
        const knockback = safeFloorPoint(clashPos.clone().addScaledVector(away, 0.35), roomId);
        attackerAnim.sprintTo(knockback, 1.8, () => attackerAnim.endDrama());
        attackerAnim.triggerTransient('snatch_failed');
        defenderAnim.triggerTransient('snatch_won');
        vfx.setGraceShield(payload.defenderId, payload.graceUntil, payload.graceSec || 60);
      }
    },
    graph,
  );
}
