import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ResidentId, RoomId, SnatchEventPayload } from '@/api/types';
import type { SceneBusEvent, useWorldStore } from '@/stores/world';
import { SceneAnchorRegistry } from './apartment';
import { playSnatchDrama, ResidentAnimator } from './avatar/animator';
import { CanvasBillboardAvatar } from './avatar/canvas-billboard';
import { isSleepActivity } from './avatar/expression';
import { isQuietNow, stressGlowLevel, ThoughtBubbleTracker } from './avatar/inner-life';
import { EnvironmentController } from './environment';
import { buildNavGraph, SlotAllocator, type NavGraph } from './pathfinding';
import {
  buildCollisionWorld,
  clampToWalkable,
  getCollisionWorld,
  layoutBoxesFromObject,
  MIN_SEPARATION,
  OUTDOOR_SEPARATION,
  relaxSeparation,
  roomAt,
  setCollisionWorld,
  setDynamicObstacles,
  setOutdoorBounds,
  STAND_CLEARANCE,
  TOWN_STAND_CLEARANCE,
  WALK_CLEARANCE,
  type SeparationAgent,
} from './collision';
import { capShadowMaps, preferSinglePassTransparency, RenderBudgetController } from './render-budget';
import { PerfMonitor } from './perf-monitor';
import { StaticBatcher } from './static-batcher';
import { AmbientOcclusion } from './ambient-occlusion';
import { disposeCachedTextures } from './textures';
import { VfxManager } from './vfx';
import { OcclusionFader } from './occlusion-fade';
import { DynamicSurfaceController } from './whiteboard';
import { EntityController } from './entities';
import { resolveHostGlowMode, resolveTiebaGlowMode } from './screen-glow';
import { UpgradeController } from './upgrades';
import { WallDecalController } from './wall-decals';
import { getAppMode, type AppMode } from '@/utils/app-mode';
import { DecorController } from './decor/controller';
import { RooftopController } from './rooftop';
import { EntranceDoor } from './entrance-door';
import { activityBase, effectiveSessions, isAwayFromHome, planAdmireSpot, planSessionSpots, planVenueSpots } from './activities';
import { eventTimeMs } from '@/stores/event-feed';
import { useWardrobeStore } from '@/stores/wardrobe';
import { activeListenerIds, roomsWithListeners } from '@/stores/music-learning';
import { TownController, type TownHoverInfo } from './town/town-controller';
import { TOWN_BASE_BOX, TOWN_CAMERA_PRESETS } from './town/town-spec';
import { NpcController, type NpcProjection } from './npc/npc-controller';
import { getLive2DManager } from '@/live2d/manager';
import { mapExpressionToFace } from '@/api/normalize';
import { normalizeExpression } from '@/api/v24-normalize';
import { ColorGrade } from './color-grade';

export type { TownHoverInfo, NpcProjection };

export interface BubbleProjection {
  residentId: ResidentId;
  screenX: number;
  screenY: number;
  visible: boolean;
}

interface FlyToAnim {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  progress: number;
  duration: number;
}

const DEG = Math.PI / 180;
/** Shadow map refresh period (see updateShadowCadence) */
const SHADOW_INTERVAL_MS = 1000 / 60;
/** OrbitControls inertia per 60 Hz frame; rescaled by dt so a flick glides the same time at 30 / 60 / 144 fps */
const ORBIT_DAMPING_60HZ = 0.08;
/** How far (m) the orbit target may be panned beyond the town base before it is held back */
const PAN_MARGIN = 2.5;
const PAN_Y_RANGE: readonly [number, number] = [-3.5, 10];
/** Long-lens diorama look: 28° instead of the original 40° */
export const CAMERA_FOV = 28;
const LEGACY_FOV = 40;
/** Same framing at the narrower FOV: distance scales by tan(20°) / tan(14°) ≈ 1.46 */
export const FOV_DISTANCE_SCALE = Math.tan((LEGACY_FOV / 2) * DEG) / Math.tan((CAMERA_FOV / 2) * DEG);
const HOME_TARGET = new THREE.Vector3(0, 0.7, 0.2);
const HOME_POSITION = HOME_TARGET.clone().add(new THREE.Vector3(8.6, 7.5, 10.4).multiplyScalar(FOV_DISTANCE_SCALE));
/** Resident close-up: distance from the chest point and elevation above the horizon */
const RESIDENT_CLOSEUP_DIST = 5.6;
const RESIDENT_CLOSEUP_ELEV = 24 * DEG;

/** Live-tunable view settings (Wallpaper Engine properties, desk mode). */
export interface EngineViewSettings {
  /** Horizontal framing shift as a fraction of the width (+ moves the house right) */
  camOffsetX: number;
  /** Vertical framing shift as a fraction of the height (+ moves the house up) */
  camOffsetY: number;
  /** Mouse parallax amplitude in degrees (0 = off) */
  parallaxDeg: number;
  fpsCap: number;
  renderScale: number;
  audioReactive: boolean;
  /** Wallpaper default camera view: 'apartment' | 'L0_HUB' */
  defaultView?: 'apartment' | 'L0_HUB';
  /** Wallpaper director auto-cutaway on NPC dialogue / cafe music changes */
  directorAutoCam?: boolean;
}

export interface EngineOptions {
  mode?: AppMode;
  /** Wallpaper single-tap on a billboard (no drawers there) */
  onResidentTap?: (residentId: ResidentId, screenX: number, screenY: number) => void;
  /** Live L0 hover tooltip over town buildings */
  onTownHover?: (hover: TownHoverInfo | null) => void;
  /** Projected 2D anchors for town NPCs (e.g. Qwen cafe barista) */
  onNpcProjections?: (projections: NpcProjection[]) => void;
}

const ROOM_CAMERA_OFFSETS: Record<RoomId, { target: [number, number, number]; offset: [number, number, number] }> = {
  living_room: { target: [-0.6, 0.7, 2.2], offset: [5.5, 5.2, 6.2] },
  kitchen: { target: [3.9, 0.7, 3.3], offset: [4.2, 4.4, 4.8] },
  study: { target: [3.9, 0.7, 0.9], offset: [4.4, 4.4, 4.8] },
  balcony: { target: [-4.3, 0.7, 3.0], offset: [4.5, 4.4, 5.2] },
  bedroom_claude_a: { target: [-4.12, 0.6, -2.9], offset: [3.2, 4.2, 4.2] },
  bedroom_claude_b: { target: [-1.37, 0.6, -2.9], offset: [3.2, 4.2, 4.2] },
  bedroom_gemini_c: { target: [1.37, 0.6, -2.9], offset: [3.2, 4.2, 4.2] },
  bedroom_deepseek_d: { target: [4.12, 0.6, -2.9], offset: [3.2, 4.2, 4.2] },
  rooftop_terrace: { target: [3.6, 3.1, -5.8], offset: [3.8, 4.2, 5.0] },
};

/** Visible including every ancestor (raycasts do not check .visible themselves). */
function isShownInScene(obj: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = obj; o; o = o.parent) if (!o.visible) return false;
  return true;
}

export class TerrariumSceneEngine {
  private container: HTMLElement;
  private store: ReturnType<typeof useWorldStore>;
  /** Local wardrobe + outfit index (null outside a Pinia app, e.g. some unit tests) */
  private wardrobe: ReturnType<typeof useWardrobeStore> | null = null;
  private renderer: THREE.WebGLRenderer;
  /** Frame-time probe (`?perf=1` HUD, `window.__terrariumPerf.measure()`) */
  private perf: PerfMonitor;
  /** GLB scenery drawn as a few BatchedMeshes (sources stay in the graph for picking / collision / fading) */
  private batcher: StaticBatcher | null = null;
  /** Re-applies preferSinglePassTransparency to meshes added later (avatars, decor, VFX) */
  private materialTuneTimer = 0;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private budget = new RenderBudgetController();
  private registry = new SceneAnchorRegistry();
  private environment: EnvironmentController;
  private surfaces = new DynamicSurfaceController();
  private vfx = new VfxManager();
  private navGraph: NavGraph = new Map();
  private allocator = new SlotAllocator();

  private avatars = new Map<ResidentId, CanvasBillboardAvatar>();
  private animators = new Map<ResidentId, ResidentAnimator>();
  private raycaster = new THREE.Raycaster();
  private ao: AmbientOcclusion;
  /** Screen grade + vignette multiplied over the finished frame (`?grade=0` turns it and the haze off) */
  private grade = new ColorGrade();
  private pointerDownPos = { x: 0, y: 0 };
  /** Last seen wallet per resident: big swings trigger the rich / sigh clips */
  private lastWallet = new Map<ResidentId, number>();
  /** Fades walls / tall furniture standing between the camera and a resident */
  private occlusion = new OcclusionFader();
  /** Head thought bubble lifecycle (12-18 s bubble -> 💭 badge -> gone after 15 min) */
  private thoughts = new ThoughtBubbleTracker();

  private rafId = 0;
  private lastTickMs = performance.now();
  private resizeObserver: ResizeObserver;
  private flyToAnim: FlyToAnim | null = null;
  private shakeTimer = 0;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private unsubStoreBus: () => void;
  private onBubbleProjections?: (projections: BubbleProjection[]) => void;
  private decals = new WallDecalController();
  private upgrades: UpgradeController;
  private entities = new EntityController();
  /** Placed shop decorations on their semantic slots */
  private decor = new DecorController();
  /** Roof terrace (procedural until the GLB ships one), shown once the rooftop_terrace upgrade unlocks */
  private rooftop = new RooftopController();
  private door = new EntranceDoor();
  /** Inputs of the last session / admire plan (re-planned only when they change) */
  private planSig = '';
  private driftCooldown = new Map<ResidentId, number>();
  private readonly mode: AppMode;
  private onResidentTap?: EngineOptions['onResidentTap'];
  private onTownHover?: EngineOptions['onTownHover'];
  private onNpcProjections?: EngineOptions['onNpcProjections'];
  private town = new TownController();
  private npcs = new NpcController();
  private live2d = getLive2DManager();
  private jukeboxNoteTimer = 0;
  private directorReturnTimer = 0;
  private lastFlownResident: ResidentId | null = null;
  private view: EngineViewSettings = {
    camOffsetX: 0,
    camOffsetY: 0,
    parallaxDeg: 0,
    fpsCap: 30,
    renderScale: 0.85,
    audioReactive: false,
    defaultView: 'apartment',
    directorAutoCam: false,
  };
  private audioLevel = 0;
  private wePaused = false;
  private parallaxTarget = new THREE.Vector2();
  private parallaxCurrent = new THREE.Vector2();
  private viewOffsetSig = '';

  constructor(
    container: HTMLElement,
    store: ReturnType<typeof useWorldStore>,
    onBubbleProjections?: (projections: BubbleProjection[]) => void,
    options: EngineOptions = {},
  ) {
    this.container = container;
    this.store = store;
    try {
      this.wardrobe = useWardrobeStore();
    } catch {
      this.wardrobe = null;
    }
    this.onBubbleProjections = onBubbleProjections;
    this.mode = options.mode ?? getAppMode();
    this.onResidentTap = options.onResidentTap;
    this.onTownHover = options.onTownHover;
    this.onNpcProjections = options.onNpcProjections;
    this.upgrades = new UpgradeController(() => this.decals.placeFridgeNote(this.registry.root));

    // Wallpaper: no MSAA (pixel ratio follows render_scale instead)
    this.renderer = new THREE.WebGLRenderer({
      antialias: this.mode !== 'wallpaper',
      powerPreference: this.mode === 'wallpaper' ? 'low-power' : 'high-performance',
    });
    this.renderer.setSize(container.clientWidth || 1280, container.clientHeight || 720);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.perf = new PerfMonitor(this.renderer);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe6eff7);

    // Subtle studio IBL reflections on wood, glass, fridge & screens
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.34;
    roomEnv.dispose();
    pmrem.dispose();

    const aspect = (container.clientWidth || 1280) / Math.max(1, container.clientHeight || 720);
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, aspect, 0.3, 180);
    this.camera.position.copy(HOME_POSITION);
    this.ao = new AmbientOcclusion(this.renderer, this.scene, this.camera);
    // AO splits rendering across camera layers; picking must still see every layer
    this.raycaster.layers.enableAll();
    if (import.meta.env.DEV) {
      // Dev-only tuning hook: window.__terrariumAO.forceOff = true / .blendIntensity etc.
      (window as unknown as { __terrariumAO?: AmbientOcclusion }).__terrariumAO = this.ao;
      (window as unknown as { __terrariumEngine?: TerrariumSceneEngine }).__terrariumEngine = this;
    }

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.copy(HOME_TARGET);
    this.controls.minDistance = 3.2;
    this.controls.maxDistance = 48 * FOV_DISTANCE_SCALE;
    // The wallpaper sits under desktop icons: no orbit / zoom, only gentle mouse parallax
    this.controls.enabled = this.mode !== 'wallpaper';
    this.controls.minPolarAngle = 0.28;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.08;
    // Map-style navigation: wheel / pinch zooms toward the pointer, right-drag pans along the ground (not up into the sky)
    this.controls.zoomToCursor = this.mode !== 'wallpaper';
    this.controls.screenSpacePanning = false;
    this.controls.addEventListener('change', () => this.budget.markActivity());

    this.environment = new EnvironmentController(this.scene);
    // Session-only overrides for checking the light: ?hour=18.5 pins the day/night clock, ?grade=0 drops haze + grade
    try {
      const params = new URLSearchParams(window.location.search);
      const hourParam = params.get('hour');
      if (hourParam !== null && hourParam !== '' && Number.isFinite(Number(hourParam)) && this.store.simulatedHour === null) {
        this.store.simulatedHour = ((Number(hourParam) % 24) + 24) % 24;
      }
      if (params.get('grade') === '0') {
        this.grade.enabled = false;
        this.environment.atmosphereEnabled = false;
      }
    } catch {
      /* no window.location (tests) */
    }
    this.scene.add(this.registry.root);
    this.scene.add(this.town.root);
    this.scene.add(this.npcs.group);
    this.scene.add(this.vfx.group);
    this.scene.add(this.decals.group, this.upgrades.group, this.entities.group, this.decor.group);
    this.budget.setWallpaper(this.mode === 'wallpaper', this.view.renderScale);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.addEventListener('pointerleave', this.onPointerLeave);
    this.renderer.domElement.addEventListener('dblclick', this.onDoubleClick);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pointermove', this.onWindowPointerMove);

    this.unsubStoreBus = this.store.onSceneEvent(this.handleSceneEvent);
    void this.initScene();
  }

  private async initScene(): Promise<void> {
    await Promise.all([this.registry.load(), this.town.load()]);
    // Collision model from the apartment (FURN_/WALL_/ROOM_HIT_) + active town props/stalls/walls + outdoor bounds
    const world = buildCollisionWorld(layoutBoxesFromObject(this.registry.root));
    setOutdoorBounds(
      {
        x0: TOWN_BASE_BOX.x[0],
        x1: TOWN_BASE_BOX.x[1],
        z0: TOWN_BASE_BOX.z[0],
        z1: TOWN_BASE_BOX.z[1],
      },
      world,
    );
    setDynamicObstacles('town', this.town.getCollisionObstacles(), world);
    setCollisionWorld(world);
    this.allocator.setWalkableClamp((p, roomId) => clampToWalkable(p, roomId, STAND_CLEARANCE));
    const mergedWaypoints = new Map<string, THREE.Object3D>([...this.registry.waypoints, ...this.town.waypoints]);
    this.navGraph = buildNavGraph(mergedWaypoints);
    this.npcs.mountFromAnchors(this.town.npcAnchors);
    this.decor.attach(this.registry.root);
    this.rooftop.attach(this.registry.root);
    this.door.attach(this.registry.root);
    this.occlusion.attach(this.registry.root);
    this.surfaces.attachToMeshes(this.registry.boardLiving, this.registry.screens);
    this.decals.attach(this.registry.root);
    this.upgrades.attach(this.registry.root);
    this.entities.attach(this.registry.root, this.registry.plantStages);
    this.environment.placeAccentLights(
      this.registry.getWorldPos('PROP_shared_qq_phone'),
      this.registry.screens.get('SCREEN_host_pc') || null,
      this.registry.screens.get('SCREEN_tieba_pc') || null,
    );
    capShadowMaps(this.scene);
    preferSinglePassTransparency(this.scene);
    // Static batching last, once every controller has attached to / indexed the GLB nodes
    // `?batch=0` keeps the per-mesh draw path (A/B checks of the batched picture and frame time)
    if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('batch') !== '0') {
      this.batcher = new StaticBatcher(this.scene);
      this.batcher.add(this.town.root, { dedupeMaterials: true });
      this.batcher.add(this.registry.root);
      this.scene.add(this.batcher.group);
    }

    this.ensureAvatarsSynced();

    this.lastTickMs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private ensureAvatarsSynced(): void {
    if (this.navGraph.size === 0) return;
    for (const res of this.store.residents) {
      if (this.avatars.has(res.resident_id)) continue;
      const accent =
        res.resident_id === 'claude-a'
          ? '#e8834a'
          : res.resident_id === 'claude-b'
            ? '#7c6ee6'
            : res.resident_id === 'gemini-c'
              ? '#4c9aff'
              : '#36c2a8';
      const avatar = new CanvasBillboardAvatar(res.resident_id, res.name, accent);
      const animator = new ResidentAnimator(avatar, res.room_id, this.navGraph, this.allocator, res.activity);
      if (isAwayFromHome(res)) {
        // Already out when the page loaded: wait (hidden) at the front door
        animator.startAway(this.navGraph);
        this.allocator.release(res.resident_id);
      }
      this.avatars.set(res.resident_id, avatar);
      this.animators.set(res.resident_id, animator);
      this.scene.add(avatar.group);
    }
  }

  private handleSceneEvent = (ev: SceneBusEvent): void => {
    this.budget.markDrama(4500);
    if (ev.type === 'snatch') {
      const payload = ev.payload as unknown as SnatchEventPayload;
      playSnatchDrama({
        payload,
        animators: this.animators,
        avatars: this.avatars,
        vfx: this.vfx,
        graph: this.navGraph,
        onCameraShake: () => {
          this.shakeTimer = 0.16;
        },
      });
    } else if (ev.type === 'speak') {
      const resId = ev.payload.residentId as ResidentId;
      this.animators.get(resId)?.triggerTransient('speak');
      // v2.4: the six backend expression tags drive the face for ~5 s, then it falls back on its own
      const expr = normalizeExpression(ev.payload.expression);
      if (expr) this.animators.get(resId)?.hintFace(mapExpressionToFace(expr), 5000);
      // Live2D mouth (text rhythm; a P4 audio_url AnalyserNode can replace it later, see live2d/audio.ts)
      if (typeof ev.payload.text === 'string' && ev.payload.text) this.avatars.get(resId)?.speak(ev.payload.text);
      // Speaking out loud: the inner-thought cloud steps aside (shrinks to its corner badge)
      this.thoughts.collapse(resId, Date.now());
      this.turnSpeakerToListener(resId, (ev.payload.targetId || ev.payload.target_id) as ResidentId | undefined);
    } else if (ev.type === 'phone_ring') {
      const pos = this.registry.getWorldPos('PROP_shared_qq_phone');
      this.vfx.spawnPhoneRing(pos);
    } else if (ev.type === 'inventory_alert') {
      const resId = (ev.payload.residentId || ev.payload.resident_id) as ResidentId | undefined;
      if (resId && ev.payload.isSteal) this.animators.get(resId)?.triggerTransient('caught_stealing');
    } else if (ev.type === 'resident_mood') {
      const resId = ev.payload.residentId as ResidentId;
      this.animators.get(resId)?.triggerTransient(ev.payload.mood === 'rage' ? 'rage' : 'caught_stealing');
    } else if (ev.type === 'chore') {
      const resId = ev.payload.residentId as ResidentId;
      this.animators.get(resId)?.triggerTransient('chore');
      const avatar = this.avatars.get(resId);
      if (avatar) {
        this.vfx.spawnChoreSparkles(avatar.group.position);
      }
    } else if (ev.type === 'npc_dialogue') {
      const npcId = String(ev.payload.npc_id || 'barista_01');
      const venueId = String(ev.payload.venue_id || 'cafe_corner');
      this.npcs.markTalking(npcId, 5000, typeof ev.payload.text === 'string' ? ev.payload.text : undefined);
      if (this.mode === 'wallpaper' && this.view.directorAutoCam) {
        this.flyToTownPreset(venueId, 0.55);
        this.town.setActiveCutaway(venueId);
        this.directorReturnTimer = 9.0;
      }
    } else if (ev.type === 'camera_focus') {
      const level = String(ev.payload.level || 'L0_HUB');
      const venueId = String(ev.payload.venueId || 'apartment');
      const template = String(ev.payload.template || 'builtin');
      if (level === 'L0_HUB') {
        this.town.setActiveCutaway(null);
        this.flyToTownPreset('L0_HUB', 0.45);
      } else if (level === 'L1_DYNAMIC_TEMPLATE') {
        const venueObj = this.store.venues.find((v) => v.venue_id === venueId);
        if (venueObj) this.town.applyDynamicVenue(venueObj);
        this.town.setActiveCutaway(null);
        this.flyToTownPreset(template, 0.35);
      } else {
        this.town.setActiveCutaway(
          venueId === 'cafe_corner' || venueId === 'community_library' || venueId === 'convenience_store'
            ? venueId
            : null,
        );
        this.flyToTownPreset(venueId, 0.32);
      }
    }
  };

  /** Smooth 300-450ms fly-to transition for L0 Hub / L1 Venue / Dynamic Template presets with shadow frustum retargeting. */
  flyToTownPreset(presetKey: string, duration = 0.32): void {
    // Hand-tuned preset first; venues without one (default slot buildings, v2.8 work sites) get one fitted to their hitbox
    const preset = TOWN_CAMERA_PRESETS[presetKey] || this.town.getFocusPreset(presetKey) || TOWN_CAMERA_PRESETS.L0_HUB;
    this.budget.markDrama(1200);
    const toTarget = new THREE.Vector3(...preset.target);
    const toPos = toTarget.clone().add(new THREE.Vector3(...preset.offset).multiplyScalar(FOV_DISTANCE_SCALE));
    this.environment.setShadowBounds(preset.shadowHalfExtent, toTarget);
    this.flyToAnim = {
      fromPos: this.camera.position.clone(),
      toPos,
      fromTarget: this.controls.target.clone(),
      toTarget,
      progress: 0,
      duration,
    };
  }

  /**
   * resident_speak: flip the speaker toward whoever she addresses (targetId), or the nearest roommate.
   * The sign of the horizontal offset projected on the camera right vector picks the side.
   */
  private turnSpeakerToListener(speakerId: ResidentId, targetId?: ResidentId): void {
    const speaker = this.avatars.get(speakerId);
    const anim = this.animators.get(speakerId);
    if (!speaker || !anim) return;
    let target = targetId && targetId !== speakerId ? this.avatars.get(targetId) : undefined;
    if (!target) {
      const room = this.store.residents.find((r) => r.resident_id === speakerId)?.room_id;
      let best = Infinity;
      for (const r of this.store.residents) {
        if (r.resident_id === speakerId || !r.enabled || r.room_id !== room) continue;
        const av = this.avatars.get(r.resident_id);
        if (!av) continue;
        const d = av.group.position.distanceToSquared(speaker.group.position);
        if (d < best) {
          best = d;
          target = av;
        }
      }
    }
    if (target) anim.faceToward(target.group.position);
  }

  /** Wallet swings: a tip / payday plays the money-bag clip, a big spend or running dry plays the sigh. */
  private reactToWallet(id: ResidentId, wallet: number, anim: ResidentAnimator): void {
    if (typeof wallet !== 'number' || Number.isNaN(wallet)) return;
    const prev = this.lastWallet.get(id);
    this.lastWallet.set(id, wallet);
    if (prev === undefined) return;
    const delta = wallet - prev;
    if (delta >= 5) anim.triggerTransient('rich');
    else if (delta <= -15 || (wallet <= 2 && prev > 2)) anim.triggerTransient('sigh');
  }

  /**
   * Soft repulsion across both the apartment and town venues: standing and walking residents keep
   * MIN_SEPARATION (0.68 m indoors) / OUTDOOR_SEPARATION (0.80 m outdoors) between centres, and stay
   * clear of seated/lying anchors, town NPCs, and solid furniture/stalls/walls at their current elevation.
   * Walkers curve around standers and oncoming walkers via `ResidentAnimator.applySeparationDelta`.
   */
  private separateResidents(dt: number): void {
    const agents: SeparationAgent[] = [];
    for (const res of this.store.residents) {
      const anim = this.animators.get(res.resident_id);
      const av = this.avatars.get(res.resident_id);
      if (!anim || !av || !res.enabled || !av.group.visible) continue;
      if (anim.isInDrama()) continue;
      const pos = av.group.position;
      const physRoom = roomAt(pos);
      const moving = anim.isMoving();
      const heading = anim.getMoveHeading();
      agents.push({
        id: res.resident_id,
        x: pos.x,
        z: pos.z,
        y: pos.y,
        roomId: physRoom,
        fixed: anim.isSeated() || anim.isHopping(),
        moving,
        radius: moving ? WALK_CLEARANCE : physRoom ? STAND_CLEARANCE : TOWN_STAND_CLEARANCE,
        minDist: physRoom ? MIN_SEPARATION : OUTDOOR_SEPARATION,
        maxStep: moving ? 4.5 * dt : 2.4 * dt,
        dirX: heading?.x,
        dirZ: heading?.z,
      });
    }
    for (const npc of this.npcs.getCollisionAgents()) {
      agents.push(npc);
    }
    if (agents.length < 2) return;
    const out = relaxSeparation(agents, { minDist: MIN_SEPARATION, iterations: 4, maxStep: 2.4 * dt });
    for (const a of agents) {
      if (a.fixed) continue;
      const anim = this.animators.get(a.id as ResidentId);
      const p = out.get(a.id);
      if (!anim || !p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
      anim.applySeparationDelta(p.x - a.x, p.z - a.z);
    }
  }

  /**
   * Session gatherings + admiring_decor: pin each participant's spot in the SlotAllocator (seats first, then
   * standing spots clamped walkable and relaxed apart) and make her look at the session focus. Re-planned
   * only when sessions / rooms / activities / placed decorations change. Returns the sessions in effect.
   */
  private updateActivityPlans() {
    const now = Date.now();
    const live = this.store.activeSessions.filter((s) => {
      const end = s.ends_at === undefined || s.ends_at === null ? NaN : eventTimeMs(s.ends_at);
      return !Number.isFinite(end) || end > now;
    });
    const sessions = effectiveSessions(this.store.residents, live);
    if (this.navGraph.size === 0) return sessions;
    const placed = this.decor.getPlaced();
    const sig = JSON.stringify([
      sessions.map((s) => [s.session_id, s.type, s.room_id, s.participants]),
      this.store.residents.map((r) => [r.resident_id, r.room_id, r.venue_id || '', r.activity, r.work?.job_id || '', isAwayFromHome(r)]),
      placed.map((p) => [p.id, p.roomId, p.anchor.slotKey]),
      this.animators.size,
    ]);
    if (sig === this.planSig) return sessions;
    this.planSig = sig;

    const pins = planVenueSpots(
      this.store.residents,
      this.store.venues,
      this.navGraph,
      getCollisionWorld(),
      this.npcs.getCollisionAgents(),
    );
    for (const s of sessions) {
      for (const [id, spot] of planSessionSpots(s, this.navGraph)) {
        if (!pins.has(id)) pins.set(id, spot);
      }
    }
    for (const r of this.store.residents) {
      if (pins.has(r.resident_id) || isAwayFromHome(r) || activityBase(r.activity) !== 'admiring_decor') continue;
      const spot = planAdmireSpot(r.resident_id, r.room_id, placed, this.navGraph);
      if (spot) pins.set(r.resident_id, spot);
    }
    for (const r of this.store.residents) {
      const anim = this.animators.get(r.resident_id);
      if (!anim) continue;
      const spot = pins.get(r.resident_id) ?? null;
      if (this.allocator.setPinnedSpot(r.resident_id, spot)) anim.requestSlotCheck();
      anim.setGaze(spot?.focus ?? null);
    }
    // Whoever sits where a session now needs her (a sofa seat) shuffles to another slot
    for (const id of this.allocator.displacedByPins()) this.animators.get(id)?.requestSlotCheck();
    return sessions;
  }

  /**
   * Walkers shove standing residents aside (soft repulsion treats walkers as fixed). Once nobody is walking
   * close by, a resident left > 0.55 m off her slot walks back to it (gatherings stay gathered).
   */
  private returnDriftersToSlots(dt: number): void {
    for (const [id, cd] of this.driftCooldown) this.driftCooldown.set(id, cd - dt);
    const walkers = [...this.animators.values()].filter((a) => a.isMoving()).map((a) => this.avatars.get(a.residentId)!.group.position);
    for (const [id, anim] of this.animators) {
      if ((this.driftCooldown.get(id) ?? 0) > 0 || anim.driftFromSlot() < 0.55) continue;
      const here = this.avatars.get(id)?.group.position;
      if (!here || walkers.some((w) => Math.hypot(w.x - here.x, w.z - here.z) < 1.2)) continue;
      anim.requestSlotCheck();
      this.driftCooldown.set(id, 2.5);
    }
  }

  /** Smooth push-in on a resident, keeping the current azimuth. */
  flyToResident(residentId: ResidentId): void {
    const avatar = this.avatars.get(residentId);
    if (!avatar || this.mode === 'wallpaper') return;
    this.lastFlownResident = residentId;
    this.budget.markDrama(1400);
    const toTarget = avatar.group.position.clone().add(new THREE.Vector3(0, 0.72, 0));
    const horiz = this.camera.position.clone().sub(this.controls.target);
    horiz.y = 0;
    if (horiz.lengthSq() < 1e-4) horiz.set(0.6, 0, 0.8);
    horiz.normalize();
    const dir = horiz
      .multiplyScalar(Math.cos(RESIDENT_CLOSEUP_ELEV))
      .add(new THREE.Vector3(0, Math.sin(RESIDENT_CLOSEUP_ELEV), 0));
    const toPos = toTarget.clone().addScaledVector(dir, RESIDENT_CLOSEUP_DIST);
    this.flyToAnim = {
      fromPos: this.camera.position.clone(),
      toPos,
      fromTarget: this.controls.target.clone(),
      toTarget,
      progress: 0,
      duration: 0.8,
    };
  }

  setViewSettings(settings: Partial<EngineViewSettings>): void {
    const prevView = this.view.defaultView;
    this.view = { ...this.view, ...settings };
    this.budget.setFpsCap(this.view.fpsCap);
    this.budget.setWallpaper(this.mode === 'wallpaper', this.view.renderScale);
    if (this.mode === 'wallpaper' && this.view.defaultView && this.view.defaultView !== prevView) {
      this.town.setActiveCutaway(null);
      this.flyToTownPreset(this.view.defaultView, 0.6);
    }
    this.budget.markActivity();
  }

  /** Wallpaper Engine setPaused (covered by a fullscreen app): stop rendering entirely */
  setPaused(paused: boolean): void {
    this.wePaused = paused;
    this.budget.setHidden(paused || document.hidden);
    if (!paused) {
      this.lastTickMs = performance.now();
      this.budget.markActivity();
    }
  }

  /** Smoothed low-frequency energy 0..1 from Wallpaper Engine's audio listener */
  setAudioLevel(level: number): void {
    this.audioLevel = Math.max(0, Math.min(1, level));
  }

  flyToRoom(roomId: RoomId): void {
    const spec = ROOM_CAMERA_OFFSETS[roomId];
    if (!spec) return;
    this.budget.markDrama(1200);
    const toTarget = new THREE.Vector3(...spec.target);
    const toPos = toTarget.clone().add(new THREE.Vector3(...spec.offset).multiplyScalar(FOV_DISTANCE_SCALE));
    this.flyToAnim = {
      fromPos: this.camera.position.clone(),
      toPos,
      fromTarget: this.controls.target.clone(),
      toTarget,
      progress: 0,
      duration: 0.65,
    };
  }

  resetCamera(): void {
    this.budget.markDrama(1200);
    this.flyToAnim = {
      fromPos: this.camera.position.clone(),
      toPos: HOME_POSITION.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: HOME_TARGET.clone(),
      progress: 0,
      duration: 0.65,
    };
  }

  private decorHoverAt = 0;

  private onPointerLeave = (): void => {
    if (this.store.hoveredDecor) this.store.hoveredDecor = null;
    this.clearTownHover();
  };

  private clearTownHover(): void {
    this.renderer.domElement.style.cursor = '';
    if (this.town.getHoveredVenue()) {
      this.town.setHoveredVenue(null);
      this.onTownHover?.(null);
    }
  }

  /**
   * Double-click on empty ground / sky: inside a venue -> back to the town overview (same as ESC); on the overview ->
   * re-frame it after panning around. Residents, venues and rooms keep their single-click meaning.
   */
  private onDoubleClick = (e: MouseEvent): void => {
    if (this.mode === 'wallpaper') return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const targets: THREE.Object3D[] = [
      ...Array.from(this.avatars.values())
        .filter((a) => a.group.visible)
        .map((a) => a.getHitMesh()),
      ...this.registry.roomHitboxes.filter(isShownInScene),
    ];
    if (this.store.activeViewLevel === 'L0_HUB') targets.push(...this.town.pickableVenueHitboxes());
    if (this.raycaster.intersectObjects(targets, false).length > 0) return;
    if (this.store.activeViewLevel === 'L0_HUB') this.flyToTownPreset('L0_HUB', 0.45);
    else this.store.enterTownHub();
  };

  /** Keep the orbit target over the town (pan / zoom-to-cursor can otherwise drift it into the void). */
  private clampOrbitTarget(): void {
    const t = this.controls.target;
    const x = THREE.MathUtils.clamp(t.x, TOWN_BASE_BOX.x[0] - PAN_MARGIN, TOWN_BASE_BOX.x[1] + PAN_MARGIN);
    const y = THREE.MathUtils.clamp(t.y, PAN_Y_RANGE[0], PAN_Y_RANGE[1]);
    const z = THREE.MathUtils.clamp(t.z, TOWN_BASE_BOX.z[0] - PAN_MARGIN, TOWN_BASE_BOX.z[1] + PAN_MARGIN);
    if (x === t.x && y === t.y && z === t.z) return;
    this.camera.position.x += x - t.x;
    this.camera.position.y += y - t.y;
    this.camera.position.z += z - t.z;
    t.set(x, y, z);
  }

  /** Hover card over a placed decoration (name / colour / charges); throttled raycast against decor roots only. */
  private updateDecorHover(e: PointerEvent): void {
    const now = performance.now();
    if (now - this.decorHoverAt < 70) return;
    this.decorHoverAt = now;
    const roots = this.decor.getHitRoots();
    let found: { id: string; x: number; y: number } | null = null;
    if (roots.length) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      this.raycaster.setFromCamera(ndc, this.camera);
      const hit = this.raycaster.intersectObjects(roots, true)[0];
      const id = hit?.object.userData.decorId;
      if (id) found = { id: String(id), x: e.clientX, y: e.clientY };
    }
    if (!found) {
      if (this.store.hoveredDecor) this.store.hoveredDecor = null;
      return;
    }
    const p = this.decor.getPlaced().find((x) => x.id === found!.id);
    if (!p) return;
    this.store.hoveredDecor = {
      decorId: p.id,
      name: p.displayName,
      color: p.customColor,
      templateKey: p.templateKey,
      roomId: p.roomId,
      ownerId: p.ownerId,
      active: p.active,
      charges: p.charges,
      x: found.x,
      y: found.y,
    };
  }

  private onPointerMove = (e: PointerEvent): void => {
    this.budget.markActivity(4000);
    // Decor only exists inside the apartment cutaway; raycasting ignores visibility, so other venues must not hover it
    if (this.mode !== 'wallpaper' && this.store.activeViewLevel === 'L1_VENUE' && this.store.activeVenueId === 'apartment') this.updateDecorHover(e);
    else if (this.store.hoveredDecor) this.store.hoveredDecor = null;
    if (this.mode === 'wallpaper' || this.store.activeViewLevel !== 'L0_HUB') {
      // entering a venue from a hovered hitbox used to leave the pointer cursor stuck
      this.clearTownHover();
      return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.town.pickableVenueHitboxes(), false);
    if (hits.length > 0) {
      const venueId = String(hits[0].object.userData.venueId || '');
      this.town.setHoveredVenue(venueId || null);
      this.renderer.domElement.style.cursor = 'pointer';
      const anchor = this.town.getVenueAnchorPos(venueId);
      if (anchor) {
        anchor.project(this.camera);
        this.onTownHover?.({
          venueId,
          screenX: (anchor.x * 0.5 + 0.5) * rect.width,
          screenY: (-anchor.y * 0.5 + 0.5) * rect.height,
        });
      }
    } else if (this.town.getHoveredVenue()) {
      this.town.setHoveredVenue(null);
      this.renderer.domElement.style.cursor = '';
      this.onTownHover?.(null);
    }
  };

  private onWindowPointerMove = (e: PointerEvent): void => {
    if (this.view.parallaxDeg <= 0) return;
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    this.parallaxTarget.set((e.clientX / w) * 2 - 1, (e.clientY / h) * 2 - 1);
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.budget.markActivity(5000);
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private onPointerUp = (e: PointerEvent): void => {
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    if (dx * dx + dy * dy > 36) return; // drag orbit, not click

    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);

    // 0. L0 Town Hub click: left-click any venue hitbox to zoom & cutaway cleanly
    if (this.store.activeViewLevel === 'L0_HUB') {
      const venueHits = this.raycaster.intersectObjects(this.town.pickableVenueHitboxes(), false);
      if (venueHits.length > 0) {
        const venueId = String(venueHits[0].object.userData.venueId || '');
        if (venueId) {
          this.town.setHoveredVenue(null);
          this.onTownHover?.(null);
          this.store.enterVenue(venueId);
          return;
        }
      }
    }

    // 1. Check resident hitboxes first (residents out on an outing are hidden and not clickable)
    const hitMeshes = Array.from(this.avatars.values())
      .filter((a) => a.group.visible)
      .map((a) => a.getHitMesh());
    const resHits = this.raycaster.intersectObjects(hitMeshes, false);
    if (resHits.length > 0) {
      const residentId = resHits[0].object.userData.residentId as ResidentId;
      if (this.mode === 'wallpaper') {
        this.animators.get(residentId)?.triggerTransient('clicked');
        this.onResidentTap?.(residentId, e.clientX - rect.left, e.clientY - rect.top);
        return;
      }
      this.animators.get(residentId)?.triggerTransient('clicked');
      this.store.openDrawer('resident', residentId);
      this.flyToResident(residentId);
      return;
    }
    if (this.mode === 'wallpaper') return;

    // 1b. V2 surfaces deep-link into the overview tabs
    if (this.decals.fridgeNote?.visible && this.raycaster.intersectObject(this.decals.fridgeNote, false).length) {
      this.store.overviewTab = 'inventory';
      this.store.openDrawer('overview');
      return;
    }
    if (this.decals.photoWall && this.raycaster.intersectObject(this.decals.photoWall, false).length) {
      this.store.overviewTab = 'score';
      this.store.openDrawer('overview');
      return;
    }

    // 2. Check living room whiteboard
    if (this.registry.boardLiving) {
      const boardHits = this.raycaster.intersectObject(this.registry.boardLiving, false);
      if (boardHits.length > 0) {
        this.store.showContractsModal = true;
        return;
      }
    }

    // 2b. Check placed decorations (landlord slot replace / remove modal in admin mode)
    if (this.mode === 'admin') {
      const decorRoots = this.decor.getHitRoots();
      if (decorRoots.length) {
        const decorHits = this.raycaster.intersectObjects(decorRoots, true);
        if (decorHits.length > 0) {
          const decorId = decorHits[0].object.userData.decorId;
          if (decorId) {
            this.store.selectedDecorId = String(decorId);
            return;
          }
        }
      }
    }

    // 2c. P3 Town interactive props (cafe counter / Qwen NPC / library hot-list board / signpost)
    const npcHits = this.raycaster.intersectObjects(this.npcs.getHitMeshes(), false);
    if (npcHits.length > 0) {
      this.store.selectedVenueDrawer = 'cafe';
      return;
    }
    const cafeCounter = this.town.props.get('cafe_counter');
    if (cafeCounter && this.raycaster.intersectObject(cafeCounter, true).length > 0) {
      this.store.selectedVenueDrawer = 'cafe';
      return;
    }
    if (this.town.boardLibrary && this.raycaster.intersectObject(this.town.boardLibrary, false).length > 0) {
      this.store.selectedVenueDrawer = 'library';
      return;
    }
    const signpost = this.town.props.get('signpost');
    if (signpost && this.raycaster.intersectObject(signpost, true).length > 0) {
      this.store.selectedVenueDrawer = 'signpost';
      return;
    }
    for (const storePropKey of ['store_counter', 'store_cooler', 'store_vending']) {
      const sp = this.town.props.get(storePropKey);
      if (sp && this.raycaster.intersectObject(sp, true).length > 0) {
        this.store.selectedVenueDrawer = 'store';
        return;
      }
    }

    // 3. Check room floor hitboxes
    // Hidden rooms (the roof terrace before its upgrade) are not clickable: raycasts ignore .visible
    const roomHits = this.raycaster.intersectObjects(this.registry.roomHitboxes.filter(isShownInScene), false);
    if (roomHits.length > 0) {
      const roomId = roomHits[0].object.userData.roomId as RoomId;
      this.store.openDrawer('room', roomId);
      this.flyToRoom(roomId);
    }
  };

  private onVisibilityChange = (): void => {
    this.budget.setHidden(document.hidden || this.wePaused);
    if (!document.hidden) {
      this.lastTickMs = performance.now();
      this.budget.markActivity(5000);
    }
  };

  private handleResize(): void {
    const w = this.container.clientWidth || 1280;
    const h = Math.max(1, this.container.clientHeight || 720);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private listenerNoteTimers = new Map<string, number>();

  /** A floating music note above each listener's head every second or two. */
  private emitListenerNotes(dt: number, listening: ReadonlySet<string>): void {
    for (const id of Array.from(this.listenerNoteTimers.keys())) if (!listening.has(id)) this.listenerNoteTimers.delete(id);
    for (const id of listening) {
      const av = this.avatars.get(id as ResidentId);
      if (!av || !av.group.visible) continue;
      const left = (this.listenerNoteTimers.get(id) ?? Math.random() * 1.2) - dt;
      if (left <= 0) {
        this.vfx.spawnMusicNote(av.group.position);
        this.listenerNoteTimers.set(id, 1.5 + Math.random() * 1.0);
      } else {
        this.listenerNoteTimers.set(id, left);
      }
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    this.budget.setProfile(this.store.perfProfile);
    this.budget.setPureMode(this.store.pureMode);
    this.budget.setFpsCap(this.mode === 'wallpaper' ? this.view.fpsCap : this.store.fpsCap);
    this.budget.setPixelRatioCap(this.store.pixelRatioCap);

    if (!this.budget.shouldRender(now, this.renderer)) {
      return;
    }

    const dt = Math.min(0.1, (now - this.lastTickMs) / 1000);
    this.lastTickMs = now;
    this.perf.begin(now);

    // Camera flyTo smoothing
    if (this.flyToAnim) {
      this.flyToAnim.progress += dt / this.flyToAnim.duration;
      const t = Math.min(1, this.flyToAnim.progress);
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(this.flyToAnim.fromPos, this.flyToAnim.toPos, ease);
      this.controls.target.lerpVectors(this.flyToAnim.fromTarget, this.flyToAnim.toTarget, ease);
      if (t >= 1) this.flyToAnim = null;
    }

    // Panels can select a resident too (overview cards): follow with the same push-in
    const selected = this.store.selectedResidentId;
    if (selected && selected !== this.lastFlownResident) this.flyToResident(selected);
    if (!selected) this.lastFlownResident = null;

    this.controls.dampingFactor = 1 - Math.pow(1 - ORBIT_DAMPING_60HZ, Math.max(dt, 1 / 240) * 60);
    this.controls.update();
    if (!this.flyToAnim && this.mode !== 'wallpaper') this.clampOrbitTarget();
    this.applyFraming(dt);

    // Camera micro-shake on snatch clash
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      this.camera.position.x += (Math.random() - 0.5) * 0.05;
      this.camera.position.y += (Math.random() - 0.5) * 0.04;
    }

    // Sync world objects & dynamic surfaces
    const maxPlant = Math.max(
      1,
      ...this.store.residents.map((r) => {
        if (!r.hobbies_json) return 1;
        try {
          const obj = typeof r.hobbies_json === 'string' ? JSON.parse(r.hobbies_json) : r.hobbies_json;
          return Number(obj.plant_care || 1);
        } catch {
          return 1;
        }
      }),
    );

    this.registry.syncWorldObjects(
      this.store.spaces,
      this.store.devices,
      maxPlant,
      this.store.selectedRoomId || this.store.povAllowedRoom,
    );

    this.surfaces.updateWhiteboard(
      this.store.devices,
      this.store.residents,
      this.store.economy,
      this.store.houseRules,
    );
    this.surfaces.updateHostScreen(this.store.hostPresence, this.registry.screens);
    this.surfaces.updateTiebaScreen(this.store.devices, this.registry.screens);

    // V2 world state -> lights, decals, upgrades, entities
    const extras = this.store.extras;
    this.environment.setBlackout(extras.flags.is_blackout);
    this.environment.setScreenGlow(
      resolveHostGlowMode(this.store.hostPresence),
      resolveTiebaGlowMode(this.store.devices.find((d) => d.device_id === 'study_tieba_pc')),
    );
    const mvpId = extras.dailyScores.today?.mvp_resident_id || null;
    this.decals.updatePhotoWall(
      extras.wallPins,
      mvpId ? this.store.residents.find((r) => r.resident_id === mvpId)?.name || null : null,
      extras.upgrades,
      this.store.residents,
    );
    this.decals.updateFridgeNote(extras.inventory.sticky_note.show, extras.inventory.sticky_note.text, dt);
    this.upgrades.sync(extras.upgrades, this.vfx);
    this.upgrades.update(dt);
    this.upgrades.setEntryProps(extras.inventory.counts.hallway > 0, extras.blindbox.pending, this.vfx);
    const unlocked = (id: string) => extras.upgrades.some((u) => u.upgrade_id === id && u.status === 'unlocked');
    // Shop decorations + roof terrace + activity gatherings
    this.decor.sync(this.store.decorations, this.store.shop, this.vfx);
    if (extras.upgrades.length) {
      this.rooftop.setUnlocked(unlocked('rooftop_terrace'), (c) => {
        this.budget.markDrama(2500);
        for (let i = 0; i < 16; i++) {
          this.vfx.spawnDust(new THREE.Vector3(c.x + Math.cos(i) * 1.6, c.y, c.z + Math.sin(i * 1.3) * 0.9));
        }
      });
    }
    const sessions = this.updateActivityPlans();
    this.rooftop.update(dt, sessions.some((s) => activityBase(s.type) === 'rooftop_tea_bbq'));
    const hour = this.store.simulatedHour ?? EnvironmentController.getBeijingHour();
    this.decor.update(dt, {
      night: hour >= 19.5 || hour < 6 ? 1 : hour >= 17.5 ? 0.5 : 0,
      // The turntable spins for a vinyl listener (activity) or while the room's music has listeners (snapshot.music)
      vinylRooms: new Set<string>([
        ...this.store.residents.filter((r) => activityBase(r.activity) === 'listening_vinyl').map((r) => r.room_id as string),
        ...roomsWithListeners(this.store.music),
      ]),
      sessionTypes: new Set(sessions.map((s) => activityBase(s.type))),
    });
    this.door.update(
      dt,
      Array.from(this.avatars.values(), (a) => a.group)
        .filter((g) => g.visible)
        .map((g) => g.position),
    );
    this.entities.setAudioLevel(this.view.audioReactive ? this.audioLevel : 0);
    this.entities.update(dt, {
      plantStage: unlocked('balcony_greenhouse') ? 'bloom' : extras.flags.potted_plant_stage,
      robotUnlocked: unlocked('robot_vacuum') || extras.flags.robot_unlocked,
      robotStuck: extras.flags.robot_stuck,
      beanbag: unlocked('projector_beanbag'),
      blockers: Array.from(this.avatars.values(), (a) => a.group)
        .filter((g) => g.visible)
        .map((g) => g.position),
    });

    const allLamps = [...this.registry.lamps, ...this.town.lamps];
    const allLampShades = [...this.registry.lampShades, ...this.town.lampShades];
    this.environment.update(
      dt,
      this.scene,
      allLamps,
      allLampShades,
      this.store.weather,
      this.store.povAllowedRoom,
      this.store.simulatedHour,
      this.store.worldWeather,
    );
    const nightFactor = hour >= 19.2 || hour < 6 ? 1 : hour >= 17.2 ? 0.55 : 0;
    this.town.updateLibraryBoard(this.store.learning?.recent_notes || []);
    if (this.town.syncTemplateSlots(this.store.venues)) {
      setDynamicObstacles('town', this.town.getCollisionObstacles());
      this.planSig = '';
    }
    this.town.update(dt, {
      nightFactor: nightFactor * (1 - this.environment.blackoutMix),
      wetness: this.environment.wetnessMix,
      bloomAllowed: this.store.perfProfile === 'standard' && this.mode !== 'wallpaper',
      hasFreshFeedAlert: Boolean((this.store.learning?.recent_notes?.length ?? 0) > 0),
    });
    this.npcs.update(dt, this.camera, this.environment.avatarTintColor);
    // Live2D chibi textures: same FPS / low-power policy as the scene, drawn into pooled targets with this renderer
    this.live2d.setPolicy({
      wallpaper: this.mode === 'wallpaper',
      profile: this.store.perfProfile,
      pureMode: this.store.pureMode,
      hidden: document.hidden || this.wePaused,
      fpsCap: this.mode === 'wallpaper' ? this.view.fpsCap : this.store.fpsCap,
      renderScale: this.view.renderScale,
    });
    this.live2d.tickChibi(now, this.renderer);

    // Cafe jukebox music note particles while cafe radio plays
    if (this.store.music?.rooms.cafe_corner?.playing) {
      this.jukeboxNoteTimer -= dt;
      if (this.jukeboxNoteTimer <= 0) {
        const jbPos = this.town.getPropWorldPos('jukebox');
        if (jbPos) this.vfx.spawnMusicNote(jbPos.add(new THREE.Vector3(0, 0.7, 0)));
        this.jukeboxNoteTimer = 1.6;
      }
    }

    // Wallpaper director auto-cutaway return timer
    if (this.directorReturnTimer > 0) {
      this.directorReturnTimer -= dt;
      if (this.directorReturnTimer <= 0) {
        this.town.setActiveCutaway(null);
        this.flyToTownPreset(this.view.defaultView || 'apartment', 0.65);
      }
    }

    // Wheel zoom-out threshold auto-returns from L1 cutaway to L0 Town Hub
    if (
      this.mode !== 'wallpaper' &&
      !this.flyToAnim &&
      this.store.activeViewLevel === 'L1_VENUE' &&
      this.store.activeVenueId !== 'apartment' &&
      this.camera.position.distanceTo(this.controls.target) > 25
    ) {
      this.store.enterTownHub();
    }
    this.surfaces.applyPowerScale(1 - this.environment.blackoutMix, this.registry.screens);
    // Blackout reads as "power cut", not dusk: pull exposure down with the lights
    this.renderer.toneMappingExposure = 1.05 - 0.38 * this.environment.blackoutMix;

    // Sync & animate residents (handles async snapshot population)
    this.ensureAvatarsSynced();
    const posMap = new Map<ResidentId, THREE.Vector3>();
    const wallNow = Date.now();
    // Sprite scale of one CSS pixel for the fixed-size head sprites (sizeAttenuation: false)
    const pxScale = 2 / (this.camera.projectionMatrix.elements[5] * Math.max(1, this.container.clientHeight || 720));
    // Who is listening to the room music: `music.rooms[room].listeners` is the truth, not `activity`
    const listeningIds = new Set(
      activeListenerIds(this.store.music, (id) => this.store.residents.find((r) => r.resident_id === id)?.room_id),
    );
    for (const res of this.store.residents) {
      const anim = this.animators.get(res.resident_id);
      const av = this.avatars.get(res.resident_id);
      if (!anim || !av) continue;

      av.setHighlighted(this.store.selectedResidentId === res.resident_id);
      if (this.wardrobe) av.setAppearance(this.wardrobe.effective(res, this.store.shop));
      av.setColorTint(this.environment.avatarTintColor);
      // Audio-reactive lean for residents hanging out in the living room (near the speaker)
      const sway =
        this.view.audioReactive && res.room_id === 'living_room'
          ? Math.sin(now * 0.006 + res.resident_id.length) * this.audioLevel * 0.07
          : 0;
      // A slow nod to the beat while listening (only when she is standing / sitting still)
      const nod = listeningIds.has(res.resident_id) && !anim.isMoving() ? Math.sin(now * 0.0042 + res.resident_id.length) * 0.04 : 0;
      av.setSway(sway + nod);
      this.reactToWallet(res.resident_id, res.pocket_money, anim);
      anim.syncState(res, this.store.devices, this.navGraph, this.allocator);
      anim.update(dt, res, this.camera, this.vfx, { weather: this.store.weather });
      av.setInnerLife(
        {
          thought: this.thoughts.view(res.resident_id, res.inner_thought, res.activity, wallNow),
          quiet: isQuietNow(res.quiet_until, res.activity, wallNow),
          // Lying in bed the head is not where the standing card puts it: no halo while asleep
          stressGlow: isSleepActivity(res.activity) ? 0 : stressGlowLevel(res.stress),
        },
        dt,
        pxScale,
      );
      posMap.set(res.resident_id, av.group.position);
    }
    this.emitListenerNotes(dt, listeningIds);
    this.separateResidents(dt);
    this.returnDriftersToSlots(dt);
    this.occlusion.update(
      dt,
      this.camera,
      this.store.residents
        .filter((r) => r.enabled && (!this.store.povAllowedRoom || r.room_id === this.store.povAllowedRoom))
        .map((r) => this.avatars.get(r.resident_id)?.group)
        .filter((g): g is THREE.Group => !!g && g.visible)
        .map((g) => g.position),
    );

    this.vfx.update(dt, posMap);
    // Real-time AO in the standard profile; gaming / eco keep the cheaper single pass
    this.ao.enabled = this.store.perfProfile === 'standard' && !this.ao.forceOff;
    this.materialTuneTimer -= dt;
    if (this.materialTuneTimer <= 0) {
      this.materialTuneTimer = 1;
      preferSinglePassTransparency(this.scene);
    }
    // World matrices once per frame (AO renders 4 passes with auto-update off); the batches read them in sync()
    this.scene.updateMatrixWorld();
    this.batcher?.sync();
    this.updateShadowCadence(now);
    this.environment.setFogDistance(this.camera.position.distanceTo(this.controls.target));
    this.environment.setShadowMapSize(this.store.perfProfile === 'standard' && this.mode !== 'wallpaper' ? 2048 : 1024);
    this.ao.render();
    this.grade.render(this.renderer, this.environment.gradeColor, this.environment.vignette);
    this.perf.end();

    // Project 2.5D speech bubble anchors to screen coordinates
    if (this.onBubbleProjections) {
      const w = this.container.clientWidth || 1280;
      const h = this.container.clientHeight || 720;
      const tmp = new THREE.Vector3();
      const projList: BubbleProjection[] = [];
      for (const res of this.store.residents) {
        if (!res.enabled) continue;
        if (this.store.povAllowedRoom && res.room_id !== this.store.povAllowedRoom) continue;
        const av = this.avatars.get(res.resident_id);
        if (!av) continue;
        av.getWorldBubblePosition(tmp);
        tmp.project(this.camera);
        projList.push({
          residentId: res.resident_id,
          screenX: (tmp.x * 0.5 + 0.5) * w,
          screenY: (-tmp.y * 0.5 + 0.5) * h,
          // Out on an outing: no speech bubble over an empty doormat
          visible: tmp.z < 1 && av.group.visible,
        });
      }
      this.onBubbleProjections(projList);
    }
    if (this.onNpcProjections) {
      const w = this.container.clientWidth || 1280;
      const h = this.container.clientHeight || 720;
      this.onNpcProjections(this.npcs.projectAll(this.camera, w, h));
    }
  };

  private lastShadowAt = 0;

  /**
   * Shadow maps re-render at most ~60 times a second. At 120 / 144 Hz the sun shadow pass (every caster again) would
   * be a third of the frame; resident silhouettes moving at 60 Hz under a 144 Hz picture are not noticeable, the
   * static scenery is unaffected. At <= 60 fps this is every frame, exactly as before.
   */
  private updateShadowCadence(now: number): void {
    const shadowMap = this.renderer.shadowMap;
    shadowMap.autoUpdate = false;
    if (now - this.lastShadowAt >= SHADOW_INTERVAL_MS * 0.9 || now < this.lastShadowAt) {
      shadowMap.needsUpdate = true;
      this.lastShadowAt = now;
    }
  }

  /** Wallpaper framing: view offset (keeps left desktop icons clear) + mouse parallax around the target. */
  private applyFraming(dt: number): void {
    const w = this.container.clientWidth || 1280;
    const h = Math.max(1, this.container.clientHeight || 720);
    const ox = this.view.camOffsetX;
    const oy = this.view.camOffsetY;
    const sig = `${w}x${h}:${ox.toFixed(3)}:${oy.toFixed(3)}`;
    if (sig !== this.viewOffsetSig) {
      this.viewOffsetSig = sig;
      if (Math.abs(ox) > 1e-4 || Math.abs(oy) > 1e-4) {
        this.camera.setViewOffset(w, h, -ox * w, oy * h, w, h);
      } else {
        this.camera.clearViewOffset();
      }
    }

    if (this.view.parallaxDeg > 0 && !this.flyToAnim) {
      const k = Math.min(1, dt * 2.5);
      const prev = this.parallaxCurrent.clone();
      this.parallaxCurrent.lerp(this.parallaxTarget, k);
      const dYaw = (this.parallaxCurrent.x - prev.x) * this.view.parallaxDeg * DEG;
      const dPitch = (this.parallaxCurrent.y - prev.y) * this.view.parallaxDeg * 0.6 * DEG;
      if (Math.abs(dYaw) + Math.abs(dPitch) > 1e-6) {
        const offset = this.camera.position.clone().sub(this.controls.target);
        const sph = new THREE.Spherical().setFromVector3(offset);
        sph.theta -= dYaw;
        sph.phi = Math.min(Math.PI / 2 - 0.1, Math.max(0.3, sph.phi + dPitch));
        offset.setFromSpherical(sph);
        this.camera.position.copy(this.controls.target).add(offset);
        this.camera.lookAt(this.controls.target);
      }
    }
  }

  /**
   * Synchronous one-shot 3D snapshot without enabling preserveDrawingBuffer (zero idle GPU overhead).
   * Scales down to <= maxWidth so base64 payloads stay lean for /api/vision/ingest.
   */
  captureSceneJpeg(
    maxWidth = 1024,
    quality = 0.85,
  ): { base64: string; dataUrl: string; mimeType: 'image/jpeg'; width: number; height: number } | null {
    try {
      this.renderer.render(this.scene, this.camera);
      const src = this.renderer.domElement;
      const sw = src.width || src.clientWidth || 1024;
      const sh = src.height || src.clientHeight || 576;
      const scale = sw > maxWidth ? maxWidth / sw : 1;
      const w = Math.max(1, Math.round(sw * scale));
      const h = Math.max(1, Math.round(sh * scale));
      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const ctx = out.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(src, 0, 0, w, h);
      const dataUrl = out.toDataURL('image/jpeg', quality);
      const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
      if (!base64) return null;
      return { base64, dataUrl, mimeType: 'image/jpeg', width: w, height: h };
    } catch {
      return null;
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    this.decals.dispose();
    this.upgrades.dispose();
    this.entities.dispose();
    this.decor.dispose();
    this.batcher?.dispose();
    this.town.dispose();
    this.npcs.dispose();
    this.live2d.trimIdle(); // chibi sessions are released with their NPCs: free the pooled GPU targets too
    this.unsubStoreBus();
    this.resizeObserver.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('pointerleave', this.onPointerLeave);
    this.renderer.domElement.removeEventListener('dblclick', this.onDoubleClick);
    for (const av of this.avatars.values()) av.dispose();
    this.vfx.dispose();
    this.surfaces.dispose();
    this.environment.dispose();
    this.envRenderTarget?.dispose();
    this.occlusion.dispose();
    this.ao.dispose();
    this.grade.dispose();
    setCollisionWorld(null);
    disposeCachedTextures();
    this.controls.dispose();
    this.perf.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
