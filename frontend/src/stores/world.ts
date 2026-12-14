import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { TerrariumApiClient } from '@/api/client';
import { MockWorldAdapter } from '@/api/mock-adapter';
import {
  defaultWeather,
  normalizeDecoration,
  normalizeDecorations,
  normalizeDevice,
  normalizeDraft,
  normalizeEconomy,
  normalizeNpcDialogueTurn,
  normalizeOuting,
  normalizeSession,
  normalizeSessions,
  normalizeShop,
  normalizeSnapshot,
  normalizeVenues,
  normalizeWeather,
} from '@/api/normalize';
import type {
  ActiveSession,
  CraftSubmission,
  DecorationRecord,
  DouyinCliLogin,
  FeedsStatus,
  LearningState,
  LocalLlmStatus,
  MindReportData,
  MusicState,
  NpcDialogueTurn,
  OutingVenue,
  ShopState,
  ContractItem,
  DeviceId,
  EconomyState,
  HostPresence,
  HouseRule,
  PendingDraft,
  ResidentId,
  ResidentState,
  RoomEvent,
  RoomId,
  SharedDevice,
  SnatchEventPayload,
  SnapshotResponse,
  TownVenue,
  WeatherSettingsPayload,
  WeatherType,
  WishItem,
  WorldSpace,
  WorldWeather,
  WsEnvelope,
} from '@/api/types';
import { TerrariumWsClient, WsSeqSynchronizer, type WsConnectionStatus } from '@/api/ws';
import { normalizeAppearance } from '@/scene/avatar/wardrobe';
import { ApiError } from '@/api/client';
import { BLINDBOX_PRESETS, type BlindboxPreset } from '@/api/mock-adapter';
import { attachRelations, normalizeHouseRule } from '@/api/normalize';
import { VENUE_SPOT_WAYPOINTS } from '@/scene/town/town-spec';
import { extractWorkState, isWorkingActivity, JOB_META, normalizeLifeGoal, normalizeWork, type WorkBoard } from '@/api/v28-work';
import type { WalletLedgerPage } from '@/api/wallet-ledger';
import {
  LANDLORD_CHAT_MAX_LEN,
  LANDLORD_CHAT_PAGE,
  chatErrorFromException,
  chatErrorFromResult,
  mergeChatMessages,
  normalizeChatWsPayload,
  type ChatErrorInfo,
  type LandlordChatMessage,
  type LandlordChatSendResult,
} from '@/api/landlord-chat';

/** 某位居民的私聊面板状态（按 resident_id 存在 store.residentChats） */
export interface ResidentChatState {
  messages: LandlordChatMessage[];
  /** 已拉过一次最新一页 */
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
  /** 还有更早的记录可以加载 */
  hasMore: boolean;
  /** 正在等她回复 */
  sending: boolean;
  error: string | null;
  /** 后端还没有 /api/residents/:id/chat（未重启 / 旧版本） */
  unsupported: boolean;
  /** 最近一次回复是不是把她叫醒的 */
  lastWoke: boolean;
}

const newChatState = (): ResidentChatState => ({
  messages: [],
  loaded: false,
  loading: false,
  loadingMore: false,
  hasMore: false,
  sending: false,
  error: null,
  unsupported: false,
  lastWoke: false,
});
import { normalizeV2Extras } from '@/api/v2-normalize';
import type { V2Extras } from '@/api/v2-types';
import { getAppMode, resolveViewerMode } from '@/utils/app-mode';
import { loadOfflineSnapshot, saveOfflineSnapshot, type BootSource } from '@/utils/offline-snapshot';
import { mergeRawBlocks, reduceV2Event, V2_RAW_KEYS, type RawV2State } from './v2-events';
import { mergeSnapshotEvents, upsertFeedEvent } from './event-feed';
import { extractInnerLife } from '@/scene/avatar/inner-life';
import { decorFeedCard, isDecorEventType, type DescribeContext } from './decor-events';
import { bedroomIdOf, RESIDENT_META, syncBedroomNames } from '@/utils/event-format';
import { applyMusicLearningEvent, isMusicLearningEvent, normalizeDouyinCliLogin, normalizeFeedsStatus, type MusicLearningState } from './music-learning';
import {
  applyLibraryUpdate,
  mergeRoomEventUpdate,
  normalizeMemeRef,
  publishErrorMessage,
  safeHttpUrl,
} from '@/api/v24-normalize';
import { applyPolicyToFeedsStatus, bumpCommentsToday } from '@/api/v24-feeds';
import { buildStreamUrl } from '@/audio/music-logic';
import { buildMockLibrary, buildMockMemeCatalog } from '@/api/mock-v24';
import { mockCorpusBoard, mockCorpusRun, mockCorpusStyle } from '@/api/mock-v25';
import {
  corpusHttpMessage,
  describeCorpusRun,
  extractQuotaUnlimitedUntil,
  quotaBannerOf,
  quotaUnlimitedActive,
} from '@/api/v25-normalize';
import type { CorpusAvailability, CorpusBoard, CorpusRunResult, CorpusStyle } from '@/api/v25-types';
import {
  describeBuyResult,
  groceryMaxQty,
  normalizeBuyResult,
  normalizeShelves,
  normalizeShopItems,
  shopFailureText,
} from '@/api/v26-normalize';
import type { ShopBuyBody, ShopBuyResult } from '@/api/v26-types';
import { augmentMockInventory, mockShopBuy, withMockV26Shop } from '@/api/mock-v26';
import {
  isDirectorEventLive,
  mergeVisionRecords,
  normalizeDirectorEvent,
  normalizeVisionRecord,
  sidecarFailure,
  upsertDirectorEvent,
} from '@/api/v27-normalize';
import type {
  ClerkLine,
  ClerkPreviewRequest,
  DirectorEvent,
  DirectorKind,
  GeminiAvailability,
  GeminiStatus,
  SceneCaptureFrame,
  SidecarFailure,
  SidecarOutcome,
  VisionIngestRequest,
  VisionRecord,
  WorldDigest,
} from '@/api/v27-types';
import {
  mockClerkLine,
  mockDigestList,
  mockDirectorEvent,
  mockGeminiStatus,
  mockRunDigest,
  mockVisionIngest,
  mockVisionRecent,
} from '@/api/mock-v27';
import type {
  CommentPublishPolicyPatch,
  DraftPublishInfo,
  LibraryEntry,
  LibraryKnowledgeInput,
  LibraryKnowledgeQuery,
  LibraryLookupPayload,
  LibraryQueryInput,
  LibraryQueryResult,
  LibrarySnapshot,
  MemeCatalog,
  MemeSummary,
  QqSeasonData,
  SeasonReviewResult,
} from '@/api/v24-types';

export type ConnectionMode = 'mock' | 'direct' | 'proxy';
export type PerfProfile = 'standard' | 'gaming' | 'eco';
/** 0 = no cap: render on every display refresh (vsync), e.g. 120 / 144 / 165 Hz monitors. */
export type FpsCap = 0 | 24 | 30 | 60 | 120 | 144;
/** Desk render pixel-ratio ceiling (min(devicePixelRatio, cap)). */
export type PixelRatioCap = 1 | 1.25 | 1.5 | 2;

const DESK_FPS_CAPS: readonly FpsCap[] = [0, 30, 60, 120, 144];
const PIXEL_RATIO_CAPS: readonly PixelRatioCap[] = [1, 1.25, 1.5, 2];

/** Saved / URL value -> a desk cap (unknown values fall back to `fallback`). */
export function normalizeFpsCap(v: unknown, fallback: FpsCap = 30): FpsCap {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return DESK_FPS_CAPS.includes(n as FpsCap) ? (n as FpsCap) : fallback;
}

export function normalizePixelRatioCap(v: unknown, fallback: PixelRatioCap = 1.5): PixelRatioCap {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return PIXEL_RATIO_CAPS.includes(n as PixelRatioCap) ? (n as PixelRatioCap) : fallback;
}

/** Session-only `?fps=144` / `?fps=0` / `?dpr=2` overrides (benchmarks, trying a tier without saving it). */
function readRenderOverrides(): { fps: FpsCap | null; dpr: PixelRatioCap | null } {
  if (typeof window === 'undefined') return { fps: null, dpr: null };
  const q = new URLSearchParams(window.location.search);
  const fps = q.get('fps');
  const dpr = q.get('dpr');
  return {
    fps: fps === null ? null : normalizeFpsCap(fps === 'max' || fps === 'display' ? 0 : fps, 30),
    dpr: dpr === null ? null : normalizePixelRatioCap(dpr),
  };
}
export type OverviewTab = 'summary' | 'timeline' | 'inventory' | 'score' | 'economy' | 'cycle' | 'culture' | 'creation' | 'memes' | 'library' | 'corpus' | 'digest';
export type ApprovalTab = 'drafts' | 'wishes' | 'crafts' | 'venues' | 'shop';
export type TownViewLevel = 'L0_HUB' | 'L1_VENUE' | 'L1_DYNAMIC_TEMPLATE';

export interface HoveredDecor {
  decorId: string;
  name: string;
  color: string | null;
  templateKey: string;
  roomId: string;
  ownerId: string;
  active: boolean;
  charges: number | null;
  x: number;
  y: number;
}

export interface SceneBusEvent {
  type:
    | 'snatch'
    | 'speak'
    | 'phone_ring'
    | 'chore'
    | 'vitals_delta'
    | 'upgrade_unlocked'
    | 'blackout'
    | 'robot_stuck'
    | 'blindbox'
    | 'inventory_alert'
    | 'resident_mood'
    | 'thought'
    | 'npc_dialogue'
    | 'library_lookup'
    | 'camera_focus';
  ts: number;
  payload: Record<string, unknown>;
}

const STORAGE_KEY_CFG = 'terrarium_studio_config_v1';

interface StoredConfig {
  mode: ConnectionMode;
  baseUrl: string;
  token: string;
  perfProfile: PerfProfile;
  /** Admin / desk FPS cap: 0 (= display refresh), 30, 60, 120, 144. Absent in configs saved before V2. */
  fpsCap?: FpsCap;
  /** Desk pixel-ratio ceiling. Absent in configs saved before the high-refresh update (-> 1.5). */
  pixelRatioCap?: PixelRatioCap;
}

function structuredCloneSafe<T>(val: T): T {
  try {
    return structuredClone(val);
  } catch {
    return JSON.parse(JSON.stringify(val)) as T;
  }
}

/** New installs follow the display refresh (60 / 120 / 144 Hz); saved configs keep whatever they chose. */
export const DEFAULT_DESK_FPS_CAP: FpsCap = 0;

function loadConfig(viewerMode: boolean): StoredConfig {
  if (viewerMode) {
    return {
      mode: 'proxy',
      baseUrl: '',
      token: '',
      perfProfile: 'standard',
      fpsCap: DEFAULT_DESK_FPS_CAP,
    };
  }
  const envToken = import.meta.env.VITE_TERRARIUM_TOKEN || '';
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CFG);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredConfig;
      return {
        ...parsed,
        token: parsed.token || envToken,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    mode: envToken ? 'direct' : 'mock',
    baseUrl: import.meta.env.VITE_TERRARIUM_URL || 'http://localhost:3456',
    token: envToken,
    perfProfile: 'standard',
    fpsCap: DEFAULT_DESK_FPS_CAP,
  };
}

/**
 * Session-only data source override (`?source=mock` / `?source=live`): handy for demos and checks,
 * never written back to the saved settings.
 */
function applySourceOverride(cfg: StoredConfig, viewerMode: boolean): StoredConfig {
  if (typeof window === 'undefined') return cfg;
  const source = new URLSearchParams(window.location.search).get('source');
  if (source === 'mock') return { ...cfg, mode: 'mock' };
  if (!viewerMode && source === 'live' && cfg.mode === 'mock' && cfg.token) return { ...cfg, mode: 'direct' };
  return cfg;
}

export const useWorldStore = defineStore('world', () => {
  const viewerMode = resolveViewerMode({
    envShare: import.meta.env.VITE_SHARE_MODE,
    search: typeof window !== 'undefined' ? window.location.search : '',
  });
  const initialCfg = applySourceOverride(loadConfig(viewerMode), viewerMode);

  const isViewer = ref<boolean>(viewerMode);
  const connectionMode = ref<ConnectionMode>(initialCfg.mode);
  const serverUrl = ref<string>(initialCfg.baseUrl);
  const token = ref<string>(initialCfg.token);
  const perfProfile = ref<PerfProfile>(initialCfg.perfProfile);
  const renderOverrides = readRenderOverrides();
  const fpsCap = ref<FpsCap>(renderOverrides.fps ?? normalizeFpsCap(initialCfg.fpsCap, 30));
  const pixelRatioCap = ref<PixelRatioCap>(renderOverrides.dpr ?? normalizePixelRatioCap(initialCfg.pixelRatioCap));
  const appMode = getAppMode();

  const wsStatus = ref<WsConnectionStatus>('connected');
  const latencyMs = ref<number | null>(null);
  const lastError = ref<string>('');
  const latestSeq = ref<number>(0);

  const spaces = ref<WorldSpace[]>([]);
  const residents = ref<ResidentState[]>([]);
  // 卧室名跟着居民当前名字走（「知橘的卧室」），房间名表是全局响应式的
  watch(
    () => residents.value.map((r) => `${r.resident_id}:${r.name ?? ''}`).join('|'),
    () => syncBedroomNames(residents.value),
    { immediate: true },
  );
  const devices = ref<SharedDevice[]>([]);
  const recentEvents = ref<RoomEvent[]>([]);
  const economy = ref<EconomyState>({ shared_fund: 0 });
  const houseRules = ref<HouseRule[]>([]);
  const contracts = ref<ContractItem[]>([]);
  const pendingDrafts = ref<PendingDraft[]>([]);
  // --- decorations / sessions / shop / outings (all optional: stay empty on older backends) ---
  const decorations = ref<DecorationRecord[]>([]);
  const activeSessions = ref<ActiveSession[]>([]);
  const shop = ref<ShopState | null>(null);
  const outingVenues = ref<OutingVenue[]>([]);
  const venues = ref<TownVenue[]>([]);
  const worldWeather = ref<WorldWeather>(defaultWeather('sunny'));
  // --- P1 / P3 business panels & town state ---
  const wishes = ref<WishItem[]>([]);
  const pendingCrafts = ref<CraftSubmission[]>([]);
  const approvedCrafts = ref<CraftSubmission[]>([]);
  const mindReport = ref<MindReportData | null>(null);
  const mindReportAuthError = ref<boolean>(false);
  const localLlmStatus = ref<LocalLlmStatus | null>(null);
  const pendingVenues = ref<TownVenue[]>([]);
  const npcDialogues = ref<NpcDialogueTurn[]>([]);
  const approvalTab = ref<ApprovalTab>('drafts');
  /** v2.7：从视觉识别结果跳到商店时要选中的商品；ShopPanel 消费后清空 */
  const shopFocusKey = ref<string | null>(null);
  const selectedDecorId = ref<string | null>(null);
  /** v2.6 hover card over a placed decoration (set by the 3D engine, shown by DecorHoverTip) */
  const hoveredDecor = ref<HoveredDecor | null>(null);
  const activeViewLevel = ref<TownViewLevel>('L1_VENUE');
  const activeVenueId = ref<string>('apartment');
  const activeDynamicVenueId = ref<string | null>(null);
  const selectedVenueDrawer = ref<'cafe' | 'library' | 'store' | 'signpost' | null>(null);
  const toastMessage = ref<string>('');
  let toastTimer: number | null = null;
  function showToast(msg: string, ms = 3200): void {
    toastMessage.value = msg;
    if (toastTimer !== null && typeof window !== 'undefined') window.clearTimeout(toastTimer);
    if (typeof window !== 'undefined') {
      toastTimer = window.setTimeout(() => {
        toastMessage.value = '';
        toastTimer = null;
      }, ms);
    }
  }
  // --- music / learning / feeds (optional: null until the backend sends them) ---
  const music = ref<MusicState | null>(null);
  const learning = ref<LearningState | null>(null);
  const feedsStatus = ref<FeedsStatus | null>(null);
  /** Track ids the backend reported unplayable (`music_track_unavailable`): the player skips them */
  const unavailableTracks = ref<string[]>([]);
  // --- v2.4: memes / library (all optional; null = backend does not send them) ---
  const memeSummary = ref<MemeSummary | null>(null);
  const memeCatalog = ref<MemeCatalog | null>(null);
  const librarySnapshot = ref<LibrarySnapshot | null>(null);
  const libraryEntries = ref<LibraryEntry[]>([]);
  const libraryLookups = ref<LibraryLookupPayload[]>([]);
  const qqSeason = ref<QqSeasonData | null>(null);
  /** v2.8 GET /api/work (jobs, levels, happiness breakdown, goals); null until fetched / on an older backend */
  const workBoard = ref<WorkBoard | null>(null);
  /** 房东 ↔ 居民私聊，按 resident_id */
  const residentChats = ref<Record<string, ResidentChatState>>({});
  // --- v2.5 (landlord-only): quota "unlimited until" window + corpus board ---
  /** ms epoch until which the AI-resident quota limits are paused (null = not paused / expired) */
  const quotaUnlimitedUntil = ref<number | null>(null);
  const corpusBoard = ref<CorpusBoard | null>(null);
  const corpusStyle = ref<CorpusStyle | null>(null);
  /** 'missing' = the backend answered 404 (not restarted onto v2.5): the panel shows a calm hint, not an error */
  const corpusAvailability = ref<CorpusAvailability>('unknown');
  // --- v2.7: Gemini 异步旁路（房东后台：状态 / 日报 / 视觉 / 导演 / 店员试一句）---
  const geminiStatus = ref<GeminiStatus | null>(null);
  /** 'missing' = 404 或 503 gemini_sidecar_not_loaded（后端未重启）；'disabled' = 接口在但没 key / SDK */
  const geminiAvailability = ref<GeminiAvailability>('unknown');
  /** 日报列表，新→旧（按 date 去重） */
  const digests = ref<WorldDigest[]>([]);
  const visionRecent = ref<VisionRecord[]>([]);
  /** 本会话成功投喂的本地预览图（vision_id → dataURL）；被过滤的图片永不保存、不回显 */
  const visionPreviews = ref<Record<number, string>>({});
  const directorEvents = ref<DirectorEvent[]>([]);
  let sceneCapturer: (() => SceneCaptureFrame | null) | null = null;

  const povMode = ref<'god' | ResidentId>('god');
  const pureMode = ref<boolean>(false);
  const simulatedHour = ref<number | null>(null);
  const selectedResidentId = ref<ResidentId | null>(null);
  const selectedRoomId = ref<RoomId | null>(null);
  const showDraftDrawer = ref<boolean>(false);
  const showOverviewDrawer = ref<boolean>(false);
  /** Active tab of the overview drawer (scene objects can deep-link, e.g. fridge note -> inventory) */
  const overviewTab = ref<OverviewTab>('summary');
  const showContractsModal = ref<boolean>(false);
  const showTokenModal = ref<boolean>(false);
  const showDirectorPanel = ref<boolean>(false);
  const showBlindboxModal = ref<boolean>(false);
  const showDeepObserve = ref<boolean>(false);
  /** Bottom-right view toggle: full scene vs. the QQ group-mate chat window overlay */
  const viewMode = ref<'god' | 'qq'>('god');

  // ---- V2 ecosystem state (raw backend blocks -> normalized extras) ----
  let rawV2: RawV2State = {};
  const rawV2Version = ref(0);
  const clockTick = ref(Date.now());
  let clockTimer: number | null = null;
  /** Where the current world came from: live backend, offline cache ("静谧画框态") or nothing yet */
  const dataSource = ref<BootSource>('none');
  const lastLiveSnapshotAt = ref(0);

  function openDrawer(
    panel: 'overview' | 'draft' | 'resident' | 'room' | null,
    id?: ResidentId | RoomId,
  ): void {
    showOverviewDrawer.value = panel === 'overview';
    showDraftDrawer.value = panel === 'draft';
    selectedResidentId.value = panel === 'resident' ? ((id as ResidentId) || null) : null;
    selectedRoomId.value = panel === 'room' ? ((id as RoomId) || null) : null;
  }

  const listeners = new Set<(ev: SceneBusEvent) => void>();
  function onSceneEvent(cb: (ev: SceneBusEvent) => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }
  function emitSceneEvent(ev: SceneBusEvent): void {
    listeners.forEach((cb) => cb(ev));
  }

  const apiClient = new TerrariumApiClient(serverUrl.value, token.value);
  let wsClient: TerrariumWsClient | null = null;
  let mockAdapter: MockWorldAdapter | null = null;
  let healthTimer: number | null = null;

  function persistConfig(): void {
    try {
      const cfg: StoredConfig = {
        mode: connectionMode.value,
        baseUrl: serverUrl.value,
        token: token.value,
        perfProfile: perfProfile.value,
        fpsCap: fpsCap.value,
        pixelRatioCap: pixelRatioCap.value,
      };
      localStorage.setItem(STORAGE_KEY_CFG, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }

  function applySnapshot(rawSnap: SnapshotResponse, source: BootSource = 'live'): void {
    const snap = normalizeSnapshot(rawSnap);
    const rawObj = (rawSnap || {}) as unknown as Record<string, unknown>;
    const nextRaw: RawV2State = {};
    for (const key of V2_RAW_KEYS) {
      if (rawObj[key] !== undefined) (nextRaw as Record<string, unknown>)[key] = structuredCloneSafe(rawObj[key]);
    }
    mergeRawBlocks(nextRaw, rawObj); // aliases (crowdfunding / photo_wall / gazette ...)
    rawV2 = nextRaw;
    rawV2Version.value += 1;
    dataSource.value = source;
    if (source === 'live' && connectionMode.value !== 'mock') {
      lastLiveSnapshotAt.value = Date.now();
      saveOfflineSnapshot(rawSnap);
    }
    latestSeq.value = snap.latest_seq;
    spaces.value = snap.spaces;
    residents.value = snap.residents;
    devices.value = snap.devices;
    // Snapshot is authoritative: replace the log, keep only real-id rows newer than it (no temp leftovers)
    recentEvents.value = mergeSnapshotEvents(snap.recent_events, recentEvents.value);
    economy.value = snap.economy;
    houseRules.value = snap.house_rules;
    contracts.value = snap.contracts;
    pendingDrafts.value = snap.pending_drafts;
    // Snapshot is authoritative for the newer blocks too (absent = this backend does not have them)
    decorations.value = snap.decorations ?? [];
    activeSessions.value = snap.active_sessions ?? [];
    shop.value = snap.shop ?? null;
    outingVenues.value = snap.outing_venues ?? [];
    venues.value = snap.venues ?? (snap.outing_venues as TownVenue[] | undefined) ?? [];
    worldWeather.value = snap.weather ?? normalizeWeather(undefined, snap.spaces, snap.meta?.weather);
    music.value = snap.music ?? null;
    learning.value = snap.learning ?? null;
    feedsStatus.value = snap.feeds_status ?? null;
    memeSummary.value = snap.memes ?? null;
    librarySnapshot.value = snap.library ?? null;
    // Authoritative too: an offline-cache snapshot has no cognition_stats, so a stale window never survives
    quotaUnlimitedUntil.value = extractQuotaUnlimitedUntil(rawObj).value;
  }

  /** 该场馆在小镇里有可步行的站位路点（内置场馆，或其 scene_template 有路点）。 */
  function venueHasTownSpots(venueId: string): boolean {
    if (VENUE_SPOT_WAYPOINTS[venueId]) return true;
    const tpl = venues.value.find((v) => v.venue_id === venueId)?.scene_template;
    return Boolean(tpl && VENUE_SPOT_WAYPOINTS[tpl]);
  }

  /** music_* / taste_* / learning_* / feed_* increments: pure reducer, then write back what changed. */
  function applyMusicLearningWs(ev: WsEnvelope): void {
    if (!isMusicLearningEvent(String(ev.type))) return;
    const before: MusicLearningState = {
      music: music.value,
      learning: learning.value,
      feeds: feedsStatus.value,
      unavailable: unavailableTracks.value,
    };
    const after = applyMusicLearningEvent(before, ev);
    if (after === before) return;
    if (after.music !== before.music) music.value = after.music;
    if (after.learning !== before.learning) learning.value = after.learning;
    if (after.feeds !== before.feeds) feedsStatus.value = after.feeds;
    if (after.unavailable !== before.unavailable) unavailableTracks.value = after.unavailable;
  }

  function upsertDecoration(d: DecorationRecord): void {
    const idx = decorations.value.findIndex((x) => String(x.decor_id) === String(d.decor_id));
    if (idx >= 0) {
      // A sparse update (decor.placed has no state / owner) must not wipe what the snapshot already knew
      const merged: Record<string, unknown> = { ...decorations.value[idx] };
      for (const [k, v] of Object.entries(d)) {
        if (v === undefined) continue;
        if (v === null && (k === 'state' || k === 'owner_id' || k === 'shelf')) continue;
        merged[k] = v;
      }
      decorations.value[idx] = merged as unknown as DecorationRecord;
    } else decorations.value.push(d);
  }

  function upsertSession(sess: ActiveSession): void {
    const idx = activeSessions.value.findIndex((x) => String(x.session_id) === String(sess.session_id));
    if (idx >= 0) activeSessions.value[idx] = sess;
    else activeSessions.value.push(sess);
  }

  const describeCtx: DescribeContext = {
    residentName: (id) => residents.value.find((r) => r.resident_id === id)?.name || RESIDENT_META[id as ResidentId]?.name || id,
    venueName: (id) => outingVenues.value.find((v) => v.venue_id === id)?.name || id || '外面',
    decorName: (d) =>
      String(
        d?.name ||
          decorations.value.find((x) => String(x.decor_id) === String(d?.decor_id))?.name ||
          shop.value?.catalog?.find((c) => c.item_key === d?.item_key)?.name ||
          d?.item_key ||
          '摆件',
      ),
    residentRoom: (id) => residents.value.find((r) => r.resident_id === id)?.room_id,
  };

  /** decoration / shop / outing / session WS events (+ any `decorations` / `shop` / `active_sessions` block). */
  function applyDecorEvent(ev: WsEnvelope): void {
    const p = (ev.payload || {}) as Record<string, unknown>;
    if (Array.isArray(p.decorations)) decorations.value = normalizeDecorations(p.decorations);
    if (Array.isArray(p.active_sessions)) activeSessions.value = normalizeSessions(p.active_sessions);
    if (p.shop && typeof p.shop === 'object') shop.value = normalizeShop(p.shop) ?? shop.value;
    if (Array.isArray(p.outing_venues)) outingVenues.value = normalizeVenues(p.outing_venues);
    const type = String(ev.type);
    if (!isDecorEventType(type)) return;

    // Feed first (names resolve against the state before a removal)
    const card = decorFeedCard(ev, describeCtx);
    if (card) pushFeedEvent(card);

    switch (type) {
      case 'decoration_placed': {
        const d = normalizeDecoration(((p.decoration as Record<string, unknown>) || p) as Record<string, unknown>);
        // A placement event means it is out of the box even if the row omits the flag
        if (d) upsertDecoration({ ...d, placed: (p.decoration as Record<string, unknown> | undefined)?.placed === undefined ? true : d.placed });
        break;
      }
      case 'decoration_updated': {
        const d = normalizeDecoration(((p.decoration as Record<string, unknown>) || {}) as Record<string, unknown>);
        if (!d) break;
        const action = String(p.action || '');
        if (action === 'discarded') {
          decorations.value = decorations.value.filter((x) => String(x.decor_id) !== String(d.decor_id));
        } else if (action === 'removed') {
          upsertDecoration({ ...d, placed: false });
        } else {
          upsertDecoration(d);
        }
        break;
      }
      case 'shop_purchase':
      case 'gift_given':
      case 'gacha_drawn': {
        // Prizes / purchases land in the inventory as unplaced decorations when the payload carries them
        for (const key of ['decoration', 'item', 'prize']) {
          const raw = p[key];
          if (raw && typeof raw === 'object' && ((raw as Record<string, unknown>).decor_id !== undefined)) {
            const d = normalizeDecoration(raw as Record<string, unknown>);
            if (d) upsertDecoration(d);
          }
        }
        break;
      }
      case 'outing_started': {
        const ids = (Array.isArray(p.residentIds) ? p.residentIds : Array.isArray(p.resident_ids) ? p.resident_ids : []).map(String);
        const venueId = String(p.venueId ?? p.venue_id ?? '');
        for (const id of ids) {
          const res = residents.value.find((r) => r.resident_id === id);
          if (!res) continue;
          res.outing = {
            venueId,
            companionId: (ids.find((x) => x !== id) as ResidentId | undefined) ?? null,
            startedAt: ev.ts,
            returnAt: (p.returnAt ?? p.return_at) as number | string | undefined,
            fromRoom: res.room_id,
          };
          res.activity = typeof p.activity === 'string' && p.activity ? p.activity : `outing:${venueId}`;
          res.pose = 'stand';
        }
        break;
      }
      case 'outing_returned': {
        const id = String(p.residentId ?? p.resident_id ?? '');
        const res = residents.value.find((r) => r.resident_id === id);
        if (!res) break;
        res.outing = null;
        if (String(res.activity || '').startsWith('outing:')) res.activity = 'idle';
        if (res.pose === 'sleep') res.pose = 'stand';
        const room = (p.room_id ?? p.roomId) as RoomId | undefined;
        if (room) res.room_id = room;
        if (typeof p.wallet === 'number') res.pocket_money = p.wallet;
        break;
      }
      case 'activity_session_started': {
        const sess = normalizeSession(((p.session as Record<string, unknown>) || p) as Record<string, unknown>);
        if (!sess) break;
        upsertSession(sess);
        // Participants head to the session room right away (the next vitals tick confirms / corrects it)
        for (const id of sess.participants) {
          const res = residents.value.find((r) => r.resident_id === id);
          if (!res || res.outing) continue;
          res.room_id = sess.room_id as RoomId;
          res.activity = sess.activity || sess.type;
          if (res.pose === 'sleep') res.pose = 'stand';
        }
        break;
      }
      case 'activity_session_ended': {
        const id = String(p.session_id ?? '');
        activeSessions.value = activeSessions.value.filter((x) => String(x.session_id) !== id);
        break;
      }
    }
  }

  /** The backend's DB primary key; a `ws-<seq>` temp id only when the payload has none (old backend). */
  function feedId(ev: WsEnvelope, p: Record<string, unknown>): RoomEvent['id'] {
    const id = p.id;
    return typeof id === 'number' || (typeof id === 'string' && id) ? id : `ws-${ev.seq}`;
  }

  function feedTime(ev: WsEnvelope, p: Record<string, unknown>): RoomEvent['created_at'] {
    const t = p.created_at;
    return typeof t === 'number' || (typeof t === 'string' && t) ? t : ev.ts;
  }

  /** Single write path for live increments: id dedupe + 10 s fingerprint dedupe, capped at 60 rows. */
  function pushFeedEvent(entry: RoomEvent): void {
    recentEvents.value = upsertFeedEvent(recentEvents.value, entry);
  }

  function handleWsEvent(ev: WsEnvelope): void {
    latestSeq.value = Math.max(latestSeq.value, ev.seq);
    const p = ev.payload as Record<string, unknown>;

    switch (ev.type) {
      case 'resident_renamed': {
        // 改名立即生效：居民名、快照里的卧室名（后端同一事务里已改成「新名字的卧室」）。
        // 房间名表由 residents 的 watch 跟着刷新；门牌事件本身会另外作为 room_event 进流水，这里不重复推。
        const residentId = String(p.resident_id || p.residentId || '');
        const newName = typeof p.new_name === 'string' ? p.new_name.trim() : '';
        if (!residentId || !newName) break;
        const res = residents.value.find((r) => r.resident_id === residentId);
        if (res) res.name = newName;
        const bedroom = spaces.value.find((s) => s.room_id === bedroomIdOf(residentId));
        if (bedroom) bedroom.name = `${newName}的卧室`;
        break;
      }
      case 'resident_move': {
        const residentId = (p.residentId || p.resident_id) as ResidentId;
        const toRoom = (p.toRoom || p.to_room || p.current_room) as RoomId;
        const activity = String(p.activity || 'idle');
        const res = residents.value.find((r) => r.resident_id === residentId);
        if (res) {
          res.room_id = toRoom;
          res.activity = activity;
          res.pose = activity === 'sleeping' ? 'sleep' : activity.includes('sit') || activity === 'browsing' || activity === 'drinking_coffee' ? 'sit' : 'stand';
        }
        pushFeedEvent({
          id: feedId(ev, p),
          room_id: toRoom,
          actor_id: residentId,
          event_type: ev.type,
          content: typeof p.content === 'string' && p.content ? p.content : `${res?.name || residentId} 移动到 ${toRoom} (${activity})`,
          created_at: feedTime(ev, p),
        });
        break;
      }
      case 'resident_speak': {
        const residentId = (p.residentId || p.resident_id) as ResidentId;
        const roomId = ((p.roomId || p.room_id) as RoomId) || residents.value.find((r) => r.resident_id === residentId)?.room_id || 'living_room';
        // v2.4: a pure-meme reply has text === '' (content is the "[表情包:xx]" log line): keep it empty so the
        // bubble renders just the picture instead of the bracketed placeholder.
        const meme = normalizeMemeRef(p.meme);
        const text = meme && typeof p.text === 'string' ? p.text : String(p.text || p.content || '');
        const meta: Record<string, unknown> = {};
        if (p.targetId) meta.targetId = p.targetId;
        if (typeof p.expression === 'string' && p.expression.trim()) meta.expression = p.expression.trim();
        if (typeof p.audio_url === 'string' && p.audio_url.trim()) meta.audio_url = p.audio_url.trim();
        if (meme) meta.meme = meme;
        pushFeedEvent({
          id: feedId(ev, p),
          room_id: roomId,
          actor_id: residentId,
          event_type: ev.type,
          content: typeof p.content === 'string' && p.content ? p.content : text || (meme ? `[表情包:${meme.label}]` : ''),
          metadata_json: Object.keys(meta).length ? meta : undefined,
          created_at: feedTime(ev, p),
        });
        emitSceneEvent({ type: 'speak', ts: ev.ts, payload: { ...p, residentId, roomId, text, meme } });
        break;
      }
      case 'resident_vitals': {
        // V2 backend: one tick for everybody -> { residents: [{ resident_id, current_room, activity, energy, ... }] }
        if (Array.isArray(p.residents)) {
          for (const row of p.residents as Array<Record<string, unknown>>) applyResidentTick(row);
          break;
        }
        const residentId = (p.residentId || p.resident_id) as ResidentId;
        const res = residents.value.find((r) => r.resident_id === residentId);
        if (res) {
          for (const key of ['energy', 'hunger', 'social', 'boredom', 'mood', 'pocket_money'] as const) {
            if (typeof p[key] === 'number') {
              res[key] = p[key] as number;
            }
          }
          if (typeof p.social_battery === 'number') res.social = p.social_battery;
          if (typeof p.wallet === 'number') res.pocket_money = p.wallet;
          Object.assign(res, extractInnerLife(p));
          Object.assign(res, extractWorkState(p));
        }
        if (typeof p.deltaLabel === 'string') {
          emitSceneEvent({ type: 'vitals_delta', ts: ev.ts, payload: p });
        }
        break;
      }
      case 'device_update': {
        const rawDev = (p.device as Record<string, unknown>) || p;
        if (rawDev?.device_id) {
          const updated = normalizeDevice(rawDev);
          const idx = devices.value.findIndex((d) => d.device_id === updated.device_id);
          if (idx >= 0) devices.value[idx] = updated;
          else devices.value.push(updated);
        }
        break;
      }
      case 'snatch_event': {
        const snatch = p as unknown as SnatchEventPayload;
        const dev = devices.value.find((d) => d.device_id === snatch.deviceId);
        if (dev) {
          if (snatch.succeeded) dev.holder_id = snatch.attackerId;
          dev.grace_until = snatch.graceUntil;
        }
        pushFeedEvent({
          id: feedId(ev, p),
          room_id: dev?.room_id || 'living_room',
          actor_id: snatch.attackerId,
          event_type: 'snatch_event',
          content:
            typeof p.content === 'string' && p.content
              ? p.content
              : snatch.succeeded
                ? `${snatch.attackerId} 成功抢走 ${dev?.name || snatch.deviceId}！`
                : `${snatch.attackerId} 抢夺 ${dev?.name || snatch.deviceId} 失败被弹回！`,
          created_at: feedTime(ev, p),
        });
        emitSceneEvent({ type: 'snatch', ts: ev.ts, payload: p });
        break;
      }
      case 'host_presence': {
        const study = spaces.value.find((s) => s.room_id === 'study');
        if (study) {
          study.host_presence_json = (p.host_presence as HostPresence) || (p as unknown as HostPresence);
        }
        break;
      }
      case 'economy_update': {
        if (typeof p.shared_fund === 'number') {
          economy.value.shared_fund = p.shared_fund;
        } else if (Array.isArray(p.economy)) {
          economy.value = normalizeEconomy(p.economy);
        }
        if (p.kind === 'chore' && typeof p.roomId === 'string') {
          const room = spaces.value.find((s) => s.room_id === p.roomId);
          if (room && typeof p.cleanliness === 'number') {
            room.cleanliness = p.cleanliness;
          }
          emitSceneEvent({ type: 'chore', ts: ev.ts, payload: p });
        }
        if (p.kind === 'weather' && typeof p.weather === 'string') {
          const living = spaces.value.find((s) => s.room_id === 'living_room');
          if (living) {
            living.weather_json = { weather: p.weather as WeatherType };
          }
          worldWeather.value = normalizeWeather({ ...worldWeather.value, condition: p.weather }, spaces.value);
        }
        break;
      }
      case 'draft_created': {
        const rawDraft = (p.draft as Record<string, unknown>) || p;
        const draft = normalizeDraft(rawDraft);
        if (draft?.id && !pendingDrafts.value.some((d) => d.id === draft.id)) {
          pendingDrafts.value.unshift(draft);
        }
        break;
      }
      case 'draft_reviewed': {
        const id = String(p.id ?? p.draft_id ?? '');
        const status = p.status as PendingDraft['status'];
        const item = pendingDrafts.value.find((d) => d.id === id);
        if (item && status) item.status = status;
        break;
      }
      case 'draft_published': {
        // Comment really went out to tieba / douyin: flip the draft, count it, tell the landlord
        const id = String(p.draft_id ?? p.id ?? '');
        const platform = String(p.platform ?? '');
        const item = pendingDrafts.value.find((d) => d.id === id);
        if (item) {
          item.status = 'published';
          const url = safeHttpUrl(p.target_url);
          if (url) item.target_url = url;
          if (typeof p.auto === 'boolean') item.auto = p.auto;
        }
        feedsStatus.value = bumpCommentsToday(feedsStatus.value, platform);
        showToast(`${platform === 'douyin' ? '抖音' : '贴吧'}评论已发出${p.auto ? '（AI 自主直发）' : ''}`);
        break;
      }
      case 'feeds_policy_updated': {
        feedsStatus.value = applyPolicyToFeedsStatus(feedsStatus.value, p);
        break;
      }
      case 'room_event_updated': {
        // Async vision result: replace the row by id (never push, or the chat would show it twice)
        const merged = mergeRoomEventUpdate(recentEvents.value, p);
        if (merged.changed) recentEvents.value = merged.events;
        break;
      }
      case 'library_lookup': {
        const lookup = p as unknown as LibraryLookupPayload;
        const rid = String(lookup.resident_id ?? '');
        if (!rid || !lookup.query) break;
        const entry: LibraryLookupPayload = {
          resident_id: rid,
          resident_name: String(lookup.resident_name || describeCtx.residentName(rid)),
          venue_id: String(lookup.venue_id || ''),
          carrying_phone: Boolean(lookup.carrying_phone),
          moved_to_library: Boolean(lookup.moved_to_library),
          query: String(lookup.query),
          hit_titles: Array.isArray(lookup.hit_titles) ? lookup.hit_titles.map(String) : [],
          used_online: Boolean(lookup.used_online),
          archived_entry_id: lookup.archived_entry_id ? String(lookup.archived_entry_id) : null,
          ts: typeof lookup.ts === 'number' ? lookup.ts : ev.ts,
        };
        libraryLookups.value = [entry, ...libraryLookups.value].slice(0, 20);
        emitSceneEvent({ type: 'library_lookup', ts: ev.ts, payload: entry as unknown as Record<string, unknown> });
        break;
      }
      case 'library_knowledge_updated': {
        const upd = applyLibraryUpdate(libraryEntries.value, p);
        if (upd.action) {
          libraryEntries.value = upd.entries;
          const snap = librarySnapshot.value;
          if (snap) {
            const delta = upd.action === 'added' ? 1 : upd.action === 'deleted' ? -1 : 0;
            if (delta) librarySnapshot.value = { ...snap, total: Math.max(0, snap.total + delta) };
          }
        }
        break;
      }
      case 'quota_sync': {
        const residentId = p.residentId as ResidentId;
        const res = residents.value.find((r) => r.resident_id === residentId);
        if (res && p.quota) {
          res.quota = p.quota as ResidentState['quota'];
        }
        break;
      }
      case 'cognition_status': {
        // Only touch the window when the payload actually carries the field (an explicit null clears it)
        const q = extractQuotaUnlimitedUntil(p);
        if (q.present) quotaUnlimitedUntil.value = q.value;
        break;
      }
      case 'phone_ring': {
        emitSceneEvent({ type: 'phone_ring', ts: ev.ts, payload: p });
        break;
      }
      case 'weather.updated': {
        worldWeather.value = normalizeWeather(
          { ...worldWeather.value, ...p },
          spaces.value,
        );
        const living = spaces.value.find((s) => s.room_id === 'living_room');
        if (living) {
          living.weather_json = {
            weather: worldWeather.value.renderCondition,
            tempC: worldWeather.value.temp_c ?? undefined,
          };
        }
        break;
      }
      case 'resident.outfit_changed':
      case 'appearance_updated': {
        // { residentId / resident_id, appearance: { outfit_id, accessories } } or { resident_id, outfit_id, reason }
        const residentId = (p.residentId || p.resident_id) as ResidentId;
        const res = residents.value.find((r) => r.resident_id === residentId);
        if (res) {
          const next = normalizeAppearance(p.appearance !== undefined ? p.appearance : p);
          if (next) {
            res.appearance = {
              outfit_id: next.outfit_id,
              accessories: Object.keys(next.accessories || {}).length
                ? next.accessories
                : res.appearance?.accessories,
            };
          }
        }
        break;
      }
      case 'resident_thought': {
        // Inner thought (not said out loud): drives the head 💭 bubble via resident.inner_thought
        const residentId = (p.residentId || p.resident_id) as ResidentId;
        const text = String(p.thought ?? p.text ?? p.content ?? '').trim();
        if (!residentId || !text) break;
        const res = residents.value.find((r) => r.resident_id === residentId);
        const at = typeof p.ts === 'number' || (typeof p.ts === 'string' && p.ts) ? (p.ts as number | string) : ev.ts;
        const stress = typeof p.stress === 'number' && Number.isFinite(p.stress) ? Math.max(0, Math.min(100, p.stress)) : undefined;
        if (res) {
          res.inner_thought = { text, at, ...(stress !== undefined ? { stress } : {}) };
          if (stress !== undefined) res.stress = stress;
          if (typeof p.mood === 'number' && Number.isFinite(p.mood)) res.mood = p.mood;
        }
        // Same feed write path (id + fingerprint dedupe, snapshot stays authoritative)
        pushFeedEvent({
          id: feedId(ev, p),
          room_id: ((p.room_id || p.roomId) as RoomId) || res?.room_id || 'living_room',
          actor_id: residentId,
          event_type: 'resident_thought',
          content: text,
          metadata_json: { stress: stress ?? null, mood: p.mood ?? null },
          created_at: typeof p.created_at === 'number' || (typeof p.created_at === 'string' && p.created_at) ? (p.created_at as number | string) : at,
        });
        emitSceneEvent({ type: 'thought', ts: ev.ts, payload: { residentId, text } });
        break;
      }
      case 'decor.crafted': {
        const craft: CraftSubmission = {
          craft_id: String(p.craft_id ?? p.id ?? `craft-${ev.seq}`),
          resident_id: String(p.resident_id ?? p.residentId ?? 'claude-a'),
          display_name: String(p.display_name ?? p.name ?? '手作摆件'),
          template_key: String(p.template_key ?? 'ceramic_mug'),
          custom_color: String(p.custom_color ?? '#d98a4e'),
          message: typeof p.message === 'string' ? p.message : '',
          status: String(p.status ?? 'pending'),
          created_at: ev.ts,
        };
        const idx = pendingCrafts.value.findIndex((c) => c.craft_id === craft.craft_id);
        if (craft.status === 'pending') {
          if (idx >= 0) pendingCrafts.value[idx] = craft;
          else pendingCrafts.value.unshift(craft);
        } else if (craft.status === 'approved') {
          pendingCrafts.value = pendingCrafts.value.filter((c) => c.craft_id !== craft.craft_id);
          if (!approvedCrafts.value.some((c) => c.craft_id === craft.craft_id)) approvedCrafts.value.unshift(craft);
        }
        pushFeedEvent({
          id: feedId(ev, p),
          room_id: 'living_room',
          actor_id: craft.resident_id as ResidentId,
          event_type: 'decor.crafted',
          content: `${describeCtx.residentName(craft.resident_id)}提交了手作「${craft.display_name}」等待审批`,
          created_at: feedTime(ev, p),
        });
        break;
      }
      case 'decor.placed': {
        const d = normalizeDecoration(p, true);
        if (d) upsertDecoration({ ...d, placed: true });
        break;
      }
      case 'decor.removed': {
        const id = p.decor_id ?? p.id;
        const roomId = p.room_id ? String(p.room_id) : null;
        const slotKey = p.slot_key ? String(p.slot_key) : null;
        const itemKey = p.item_key ? String(p.item_key) : null;
        for (const x of decorations.value) {
          const match =
            (id !== undefined && String(x.decor_id) === String(id)) ||
            (roomId && slotKey && x.room_id === roomId && x.slot_key === slotKey) ||
            (itemKey && roomId && x.item_key === itemKey && x.room_id === roomId);
          if (match) {
            x.placed = false;
            x.room_id = null;
            x.slot_key = null;
          }
        }
        break;
      }
      case 'wish.updated': {
        const wish: WishItem = {
          wish_id: String(p.wish_id ?? p.id ?? `wish-${ev.seq}`),
          resident_id: String(p.resident_id ?? p.residentId ?? 'claude-a'),
          title: String(p.title ?? '新愿望'),
          description: typeof p.description === 'string' ? p.description : undefined,
          stage: String(p.stage ?? 'submitted'),
          estimated_cost: typeof p.estimated_cost === 'number' ? p.estimated_cost : undefined,
          feedback: typeof p.feedback === 'string' ? p.feedback : undefined,
          created_at: ev.ts,
        };
        const idx = wishes.value.findIndex((w) => w.wish_id === wish.wish_id);
        if (idx >= 0) wishes.value[idx] = { ...wishes.value[idx], ...wish };
        else wishes.value.unshift(wish);
        break;
      }
      case 'resident.venue_moved': {
        const residentId = (p.resident_id || p.residentId) as ResidentId;
        const toVenue = String(p.to_venue_id || p.venue_id || 'apartment');
        const roomId = (p.room_id ?? p.roomId ?? null) as RoomId | null;
        const res = residents.value.find((r) => r.resident_id === residentId);
        if (res) {
          res.venue_id = toVenue;
          if (toVenue === 'apartment') {
            res.outing = null;
            if (roomId) res.room_id = roomId;
            if (String(res.activity || '').startsWith('outing:')) res.activity = 'idle';
          } else if (venueHasTownSpots(toVenue)) {
            // 小镇场馆（咖啡馆 / 图书馆 / 前院 / 动态模板）：居民要沿石板路走过去并在内景现身，
            // 所以不能标成 outing（outing = 在门口渐隐、整段隐藏，引擎也不会再把她钉到场馆路点）
            res.outing = null;
            if (String(res.activity || '').startsWith('outing:')) res.activity = 'idle';
            res.pose = 'stand';
          } else {
            res.outing = { venueId: toVenue, startedAt: ev.ts, fromRoom: res.room_id };
            res.activity = `outing:${toVenue}`;
            res.pose = 'stand';
          }
          // Refresh occupants lists on venues
          for (const v of venues.value) {
            const occ = new Set(v.occupants || []);
            if (v.venue_id === toVenue) occ.add(residentId);
            else occ.delete(residentId);
            v.occupants = Array.from(occ);
          }
        }
        if (res && isWorkingActivity(res.activity)) break;
        pushFeedEvent({
          id: feedId(ev, p),
          room_id: roomId || 'living_room',
          actor_id: residentId,
          event_type: 'resident.venue_moved',
          content: `${describeCtx.residentName(residentId)}前往了「${venues.value.find((v) => v.venue_id === toVenue)?.name || toVenue}」`,
          created_at: feedTime(ev, p),
        });
        break;
      }
      case 'npc.dialogue': {
        const normalized = normalizeNpcDialogueTurn(
          { ...p, id: p.id ?? `npc-${ev.seq}-${p.turn_index ?? 0}` },
          'cafe_corner',
          ev.ts,
        );
        if (normalized) {
          const turn: NpcDialogueTurn = {
            ...normalized,
            speaker_name:
              normalized.speaker_name ||
              (normalized.speaker === 'npc'
                ? String(p.npc_name ?? '千问咖啡师')
                : describeCtx.residentName(String(normalized.resident_id))),
          };
          const deduped = npcDialogues.value.filter((x) => x.id !== turn.id);
          npcDialogues.value = [turn, ...deduped].slice(0, 60);
          emitSceneEvent({ type: 'npc_dialogue', ts: ev.ts, payload: turn as unknown as Record<string, unknown> });
        }
        break;
      }
      case 'venue.unlocked': {
        const normalized = normalizeVenues([p])[0];
        if (normalized) {
          const idx = venues.value.findIndex((v) => v.venue_id === normalized.venue_id);
          if (idx >= 0) venues.value[idx] = { ...venues.value[idx], ...normalized, status: 'unlocked', unlocked: true };
          else venues.value.push({ ...normalized, status: 'unlocked', unlocked: true });
          pendingVenues.value = pendingVenues.value.filter((v) => v.venue_id !== normalized.venue_id);
          showToast(`小镇新去处已解锁：${normalized.name}`);
        }
        break;
      }
      case 'contract_update': {
        const c = ((p.contract as Record<string, unknown>) || p) as unknown as ContractItem;
        if (c?.id) {
          const idx = contracts.value.findIndex((x) => x.id === c.id);
          if (idx >= 0) contracts.value[idx] = { ...contracts.value[idx], ...c };
          else contracts.value.unshift(c);
        }
        break;
      }
      case 'house_rule_updated':
      case 'house_rule_update': {
        const rawRule = (p.rule as Record<string, unknown>) || p;
        if (rawRule && (rawRule.id !== undefined || rawRule.rule_id !== undefined)) {
          const rule = normalizeHouseRule(rawRule);
          const idx = houseRules.value.findIndex((r) => r.id === rule.id);
          if (idx >= 0) houseRules.value[idx] = rule;
          else houseRules.value.unshift(rule);
        }
        break;
      }
      // ---- v2.7 Gemini 旁路：payload 与 HTTP 同构 ----
      case 'gemini.vision_ingested': {
        const rec = normalizeVisionRecord(p);
        if (rec) visionRecent.value = mergeVisionRecords(visionRecent.value, [rec]);
        break;
      }
      case 'gemini.digest_ready': {
        // payload 只有 { date, headline }：按契约再拉完整日报
        const date = typeof p.date === 'string' ? p.date : '';
        if (date && !isViewer.value) void loadDigest(date);
        break;
      }
      case 'work.shift_started': {
        // 上班：人在工作场馆的工位上（venue_moved 同时到达负责走路），活动 = working:<job_id>
        const res = residents.value.find((r) => r.resident_id === String(p.resident_id ?? p.residentId ?? ''));
        if (!res) break;
        const jobId = String(p.job_id ?? p.jobId ?? '');
        const work = normalizeWork({ ...p, job_id: jobId });
        res.work = work;
        res.activity = typeof p.activity === 'string' && p.activity ? p.activity : `working:${jobId}`;
        res.outing = null;
        res.pose = 'stand';
        const venueId = work?.venue_id || JOB_META[jobId]?.venue_id;
        if (venueId) res.venue_id = venueId;
        break;
      }
      case 'work.shift_ended': {
        const res = residents.value.find((r) => r.resident_id === String(p.resident_id ?? p.residentId ?? ''));
        if (!res) break;
        res.work = null;
        if (isWorkingActivity(res.activity)) res.activity = typeof p.activity === 'string' && p.activity ? p.activity : 'idle';
        if (typeof p.wallet === 'number') res.pocket_money = p.wallet;
        if (workBoard.value) void fetchWorkBoard();
        break;
      }
      case 'resident.goal_updated': {
        const res = residents.value.find((r) => r.resident_id === String(p.resident_id ?? p.residentId ?? ''));
        if (res) res.life_goal = normalizeLifeGoal(p.goal);
        break;
      }
      case 'director.event': {
        const dir = normalizeDirectorEvent(p);
        if (dir) applyDirectorEvent(dir);
        break;
      }
      case 'landlord_chat': {
        // 别的标签页 / 自己的发送都会推这条；按 id 去重，和 HTTP 响应谁先到都只留一份
        const chat = normalizeChatWsPayload(p);
        if (!chat) break;
        const st = ensureResidentChat(chat.resident_id);
        st.messages = mergeChatMessages(st.messages, [chat.user_msg, chat.reply]);
        if (chat.reply) st.lastWoke = chat.woke;
        break;
      }
    }

    applyDecorEvent(ev);
    applyMusicLearningWs(ev);
    applyV2Event(ev);
  }

  /** V2 families + generic block merge (works for any event type, incl. ones added later). */
  /** Applies one resident row of a V2 vitals tick (vitals + room / activity, which drives walking). */
  function applyResidentTick(row: Record<string, unknown>): void {
    const res = residents.value.find((r) => r.resident_id === row.resident_id);
    if (!res) return;
    const numKeys: Array<[keyof ResidentState, string[]]> = [
      ['energy', ['energy']],
      ['hunger', ['hunger']],
      ['social', ['social', 'social_battery']],
      ['boredom', ['boredom']],
      ['mood', ['mood']],
      ['pocket_money', ['pocket_money', 'wallet']],
    ];
    for (const [key, sources] of numKeys) {
      for (const src of sources) {
        if (typeof row[src] === 'number') (res as unknown as Record<string, number>)[key] = row[src] as number;
      }
    }
    const room = (row.current_room || row.room_id) as RoomId | undefined;
    if (room && room !== res.room_id) res.room_id = room;
    if (typeof row.activity === 'string' && row.activity !== res.activity) {
      res.activity = row.activity;
      res.pose = row.activity === 'sleeping' ? 'sleep' : res.pose === 'sleep' ? 'stand' : res.pose;
    }
    if (typeof row.enabled === 'boolean') res.enabled = row.enabled;
    if (row.outing !== undefined) res.outing = normalizeOuting(row.outing);
    if (row.appearance !== undefined) res.appearance = normalizeAppearance(row.appearance);
    // Inner drive fields ride on the same tick; absent keys leave the snapshot values alone
    Object.assign(res, extractInnerLife(row));
    // v2.8 happiness / work / life_goal ride on the same tick
    Object.assign(res, extractWorkState(row));
    if (typeof row.display_name === 'string' && row.display_name) res.name = row.display_name;
  }

  function applyV2Event(ev: WsEnvelope): void {
    const effect = reduceV2Event(rawV2, ev);
    if (effect.touched) rawV2Version.value += 1;
    if (effect.feed) pushFeedEvent(effect.feed);
    const payload = ev.payload as Record<string, unknown>;
    if (Array.isArray(payload.relations)) attachRelations(residents.value, payload.relations as Array<Record<string, unknown>>);
    if (effect.scene) {
      emitSceneEvent({
        type: effect.scene.type,
        ts: ev.ts,
        payload: { ...(ev.payload as Record<string, unknown>), ...effect.scene.payload },
      });
    }
    const p = ev.payload as Record<string, unknown>;
    if (ev.type === 'resident_action' && (p.mood === 'rage' || p.mood === 'shamed')) {
      emitSceneEvent({ type: 'resident_mood', ts: ev.ts, payload: p });
    }
    if ((ev.type as string) === 'blindbox' || p.blindbox) {
      emitSceneEvent({ type: 'blindbox', ts: ev.ts, payload: p });
    }
  }

  function startRuntime(): void {
    stopRuntime();
    lastError.value = '';
    if (typeof window !== 'undefined') {
      clockTimer = window.setInterval(() => {
        clockTick.value = Date.now();
      }, 30_000);
    }

    if (connectionMode.value === 'mock') {
      mockAdapter = new MockWorldAdapter(handleWsEvent);
      applySnapshot(mockAdapter.getSnapshot(), 'live');
      // v2.6 demo: 6 shelves + a few template-mapped decor / grocery items, and zero-stock grocery rows in the inventory
      shop.value = withMockV26Shop(shop.value);
      rawV2.inventory = augmentMockInventory(rawV2.inventory, shop.value.catalog as Array<Record<string, unknown>>);
      rawV2Version.value += 1;
      // demo of the live backend's current state: limits paused for the rest of the week
      quotaUnlimitedUntil.value = Date.now() + 6.5 * 24 * 3600_000;
      wishes.value = mockAdapter.getWishes();
      pendingCrafts.value = mockAdapter.getCrafts('pending');
      approvedCrafts.value = mockAdapter.getCrafts('approved');
      mindReport.value = mockAdapter.getMindReport();
      pendingVenues.value = mockAdapter.getPendingVenues();
      seedMockSidecar();
      mockAdapter.start();
      wsStatus.value = 'connected';
      latencyMs.value = 1;
      return;
    }

    // Offline resilience: paint the last known world right away; the live snapshot replaces it on connect
    latencyMs.value = null;
    if (!residents.value.length) {
      const cached = loadOfflineSnapshot();
      if (cached) applySnapshot(cached.snapshot as unknown as SnapshotResponse, 'cache');
    }

    const effectiveBase = connectionMode.value === 'proxy' ? '' : serverUrl.value;
    apiClient.setConfig(effectiveBase, token.value);

    const sync = new WsSeqSynchronizer({
      onApplySnapshot: applySnapshot,
      onApplyEvent: handleWsEvent,
      onFetchSnapshot: () => apiClient.getSnapshot(),
      onError: (err) => {
        lastError.value = err instanceof Error ? err.message : String(err);
      },
    });

    // While offline, poll the unauthenticated /api/health and reconnect as soon as the backend answers
    healthTimer = window.setInterval(async () => {
      if (wsStatus.value !== 'disconnected' || !wsClient) return;
      if (await apiClient.health()) wsClient?.reconnectNow();
    }, 5000);

    wsClient = new TerrariumWsClient({
      baseUrl: effectiveBase,
      token: token.value,
      sync,
      onStatus: (status, rtt) => {
        wsStatus.value = status;
        if (typeof rtt === 'number') {
          latencyMs.value = rtt;
        } else if (status === 'disconnected') {
          latencyMs.value = null;
        }
      },
    });
    wsClient.connect();
    // v2.7：顶栏日报胶囊不依赖先打开面板；旁路没部署时只把可用性记成 'missing'，不打扰
    // 导演事件同理：刷新页面时正在进行的限时折扣 / 30 分钟内的旁白也要出现在顶栏胶囊里。
    // 串在日报后面：旁路没部署或 Token 失效时只失败一次，不连弹两次。
    if (!isViewer.value) {
      void loadDigests(1).then((r) => {
        if (r.ok) void loadDirectorEvents(5);
      });
    }
  }

  function stopRuntime(): void {
    if (clockTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(clockTimer);
      clockTimer = null;
    }
    if (healthTimer !== null) {
      window.clearInterval(healthTimer);
      healthTimer = null;
    }
    mockAdapter?.stop();
    mockAdapter = null;
    wsClient?.disconnect();
    wsClient = null;
  }

  const READ_ONLY_RESULT = { ok: false, message: '当前为只读分享模式' };

  function configureConnection(
    cfg: {
      mode: ConnectionMode;
      baseUrl: string;
      token: string;
      perfProfile: PerfProfile;
      fpsCap?: FpsCap;
      pixelRatioCap?: PixelRatioCap;
    },
    options: { persist?: boolean } = {},
  ): void {
    // 0 is a real cap ("follow the display"): test for presence, not truthiness
    if (isViewer.value) {
      perfProfile.value = cfg.perfProfile;
      if (cfg.fpsCap !== undefined) fpsCap.value = normalizeFpsCap(cfg.fpsCap, fpsCap.value);
      if (cfg.pixelRatioCap !== undefined) pixelRatioCap.value = normalizePixelRatioCap(cfg.pixelRatioCap, pixelRatioCap.value);
      return;
    }
    connectionMode.value = cfg.mode;
    serverUrl.value = cfg.baseUrl;
    token.value = cfg.token;
    perfProfile.value = cfg.perfProfile;
    if (cfg.fpsCap !== undefined) fpsCap.value = normalizeFpsCap(cfg.fpsCap, fpsCap.value);
    if (cfg.pixelRatioCap !== undefined) pixelRatioCap.value = normalizePixelRatioCap(cfg.pixelRatioCap, pixelRatioCap.value);
    // Wallpaper Engine properties are session-only: never overwrite the admin's saved URL / token
    if (options.persist !== false) persistConfig();
    startRuntime();
  }

  /** Blindbox air-drop: POST /api/blindbox/drop in Live, full rehearsal in Mock. */
  async function dropBlindbox(preset: BlindboxPreset): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (connectionMode.value === 'mock') {
      mockAdapter?.dropBlindbox(preset);
      return { ok: true, message: `已空投「${preset.label}」到玄关` };
    }
    return liveAction(
      () =>
        apiClient.dropBlindbox(
          preset.custom
            ? { preset: 'random', customName: preset.label, qty: preset.qty, shelfLifeHours: preset.shelfLifeHours }
            : { preset: preset.id },
        ),
      `已向后端投放「${preset.label}」，等待居民拆箱`,
      '/api/blindbox/drop',
    );
  }

  /** Wraps a live write call: friendly "endpoint not ready" for 404/405/501, never throws. */
  async function liveAction(
    call: () => Promise<unknown>,
    okMessage: string,
    endpoint: string,
  ): Promise<{ ok: boolean; status?: number; message: string }> {
    try {
      await call();
      return { ok: true, message: okMessage };
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 405 || err.status === 501)) {
        return { ok: false, status: err.status, message: `后端尚未开放 ${endpoint}，可先在 Mock 模式演练` };
      }
      if (err instanceof ApiError) {
        return { ok: false, status: err.status, message: `操作失败：HTTP ${err.status}${err.message ? ` (${err.message})` : ''}` };
      }
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, message: `操作失败：${msg}` };
    }
  }

  /** POST /api/world/blackout: start for N minutes, or end early */
  async function setBlackout(active: boolean, minutes = 30): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (connectionMode.value === 'mock') {
      mockAdapter?.setBlackout(active, minutes);
      return { ok: true, message: active ? `已停电 ${minutes} 分钟` : '已提前来电' };
    }
    return liveAction(
      () => apiClient.setBlackout(active ? { durationMinutes: minutes } : { active: false }),
      active ? `已触发停电 ${minutes} 分钟` : '已提前来电',
      '/api/world/blackout',
    );
  }

  /** POST /api/upgrades/:id/contribute */
  async function contributeUpgrade(
    upgradeId: string,
    residentId: ResidentId,
    amount: number,
    useSharedFund: boolean,
  ): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    const amt = Math.max(1, Math.round(amount));
    if (connectionMode.value === 'mock') {
      mockAdapter?.crowdfund(amt, residentId, upgradeId, useSharedFund);
      return { ok: true, message: `已出资 ¥${amt}` };
    }
    return liveAction(
      () => apiClient.contributeUpgrade(upgradeId, { residentId, amount: amt, useSharedFund }),
      `已出资 ¥${amt}`,
      '/api/upgrades/:id/contribute',
    );
  }

  /** POST /api/landlord/tip */
  async function landlordTip(residentId: ResidentId, amount: number): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    const amt = Math.max(1, Math.round(amount));
    if (connectionMode.value === 'mock') {
      mockAdapter?.landlordTip(residentId, amt);
      return { ok: true, message: `已打赏 ¥${amt}` };
    }
    return liveAction(() => apiClient.landlordTip({ residentId, amount: amt }), `已打赏 ¥${amt}`, '/api/landlord/tip');
  }

  async function toggleResidentEnabled(residentId: ResidentId, enabled: boolean): Promise<void> {
    if (isViewer.value) return;
    const res = residents.value.find((r) => r.resident_id === residentId);
    if (connectionMode.value === 'mock') {
      if (res) res.enabled = enabled;
      return;
    }
    await apiClient.toggleResident(residentId, enabled);
    if (res) res.enabled = enabled;
  }

  async function releaseDevice(deviceId: DeviceId): Promise<void> {
    if (isViewer.value) return;
    const dev = devices.value.find((d) => d.device_id === deviceId);
    if (connectionMode.value === 'mock') {
      if (dev) {
        dev.holder_id = null;
        dev.grace_until = null;
        dev.status = 'idle';
        dev.phase = 'idle';
      }
      return;
    }
    const updated = await apiClient.releaseDevice(deviceId);
    if (dev) Object.assign(dev, updated);
  }

  /** `{"ok":false,"reason":"feed_blocked"}` style error bodies -> the reason code (or the raw text). */
  function errorReason(err: unknown): { status: number; reason: string } {
    if (err instanceof ApiError) {
      let reason = err.message;
      try {
        const o = JSON.parse(err.message) as Record<string, unknown>;
        reason = String(o.reason ?? o.error ?? o.message ?? err.message);
      } catch {
        // plain text body
      }
      return { status: err.status, reason };
    }
    return { status: 0, reason: err instanceof Error ? err.message : String(err) };
  }

  /**
   * Approve / reject a draft. `publish_now` (tieba / douyin only) approves and immediately posts the comment.
   * A blocked / limited platform only yields a Chinese cooldown message: there is deliberately no retry here.
   */
  async function reviewDraft(
    draftId: string,
    decision: 'approved' | 'rejected',
    opts: { publish_now?: boolean; reason?: string } = {},
  ): Promise<{ ok: boolean; message: string; published?: boolean }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    const item = pendingDrafts.value.find((d) => d.id === draftId);
    if (connectionMode.value === 'mock') {
      if (item) item.status = opts.publish_now && decision === 'approved' ? 'published' : decision;
      return { ok: true, message: decision === 'approved' ? (opts.publish_now ? '（Mock）已批准并模拟发布' : '已批准') : '已驳回', published: Boolean(opts.publish_now) };
    }
    try {
      const res = await apiClient.reviewDraft(draftId, decision, opts);
      const pub: DraftPublishInfo | undefined = res?.publish;
      if (item) item.status = decision === 'approved' && pub?.ok ? 'published' : decision;
      if (item && pub?.ok && pub.targetUrl) {
        const url = safeHttpUrl(pub.targetUrl);
        if (url) item.target_url = url;
      }
      if (decision === 'approved' && opts.publish_now && !pub?.ok) {
        return { ok: true, message: '已批准，但评论尚未发出（可稍后单独补发）' };
      }
      return {
        ok: true,
        published: Boolean(pub?.ok),
        message: decision === 'rejected' ? '已驳回' : pub?.ok ? '已批准并发布' : '已批准',
      };
    } catch (err) {
      const { status, reason } = errorReason(err);
      return { ok: false, message: publishErrorMessage(status, reason) };
    }
  }

  /** `POST /api/drafts/:id/publish` for an already-approved tieba / douyin draft. */
  async function publishDraft(draftId: string): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    const item = pendingDrafts.value.find((d) => d.id === draftId);
    if (connectionMode.value === 'mock') {
      if (item) item.status = 'published';
      return { ok: true, message: '（Mock）已模拟发布' };
    }
    try {
      const res = await apiClient.publishDraft(draftId);
      if (item) item.status = 'published';
      const url = safeHttpUrl(res?.publish?.targetUrl);
      if (item && url) item.target_url = url;
      return { ok: true, message: '评论已发出' };
    } catch (err) {
      const { status, reason } = errorReason(err);
      return { ok: false, message: publishErrorMessage(status, reason) };
    }
  }

  /** Three-state publish mode + per-platform switches + limits. Applied on the response and again by the WS echo. */
  async function setPublishPolicy(patch: CommentPublishPolicyPatch): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (connectionMode.value === 'mock') {
      const cur = feedsStatus.value;
      const merged = {
        publish_enabled: patch.publish_enabled ?? cur?.publish_enabled ?? false,
        auto_comment_enabled: patch.auto_comment_enabled ?? cur?.auto_comment_enabled ?? false,
        tieba_enabled: patch.tieba_enabled ?? cur?.publish_platforms?.tieba ?? true,
        douyin_enabled: patch.douyin_enabled ?? cur?.publish_platforms?.douyin ?? true,
        max_per_hour: patch.max_per_hour ?? cur?.comment_limits?.max_per_hour ?? 2,
        max_per_day: patch.max_per_day ?? cur?.comment_limits?.max_per_day ?? 8,
      };
      feedsStatus.value = applyPolicyToFeedsStatus(cur, merged);
      return { ok: true, message: '（Mock）评论策略已更新' };
    }
    try {
      const res = await apiClient.setPublishPolicy(patch);
      if (res.status) feedsStatus.value = res.status;
      else if (res.policy) feedsStatus.value = applyPolicyToFeedsStatus(feedsStatus.value, res.policy);
      return { ok: true, message: '评论策略已更新' };
    } catch (err) {
      const { status, reason } = errorReason(err);
      if (status === 404 || status === 405 || status === 501) return { ok: false, message: '后端尚未开放 /api/feeds/publish-policy' };
      return { ok: false, message: `更新失败：${publishErrorMessage(status, reason)}` };
    }
  }

  /** Re-read `/api/feeds/status` (the snapshot copy only refreshes on reconnect). */
  async function refreshFeedsStatus(): Promise<void> {
    if (connectionMode.value === 'mock' || isViewer.value) return;
    try {
      const s = await apiClient.getFeedsStatus();
      if (s) feedsStatus.value = s;
    } catch {
      // keep the last known status
    }
  }

  /** Official Douyin CLI QR login: `begin` shows a QR, the landlord scans it in the Douyin app, then `complete`. */
  async function douyinCliLogin(step: 'begin' | 'complete', force = false): Promise<DouyinCliLogin> {
    if (isViewer.value) return { status: 'error', error: 'read_only', message: READ_ONLY_RESULT.message };
    if (connectionMode.value === 'mock') {
      return { status: 'error', error: 'mock', message: '（Mock）演示模式没有真实的抖音 CLI' };
    }
    try {
      const res = await apiClient.douyinCliLogin(step, force);
      if (res.status) feedsStatus.value = res.status;
      return res.login;
    } catch (err) {
      if (err instanceof ApiError) {
        try {
          const body = JSON.parse(err.message) as Record<string, unknown>;
          if (body.status) {
            const s = normalizeFeedsStatus(body.status);
            if (s) feedsStatus.value = s;
          }
          if (body.login) return normalizeDouyinCliLogin(body.login);
          if (body.reason) return { status: 'error', error: String(body.reason), message: null };
        } catch {
          // not JSON
        }
        if (err.status === 404) return { status: 'error', error: 'not_supported', message: '后端还没有扫码登录接口，需要更新并重启后端' };
      }
      const { reason } = errorReason(err);
      return { status: 'error', error: 'request_failed', message: reason.slice(0, 120) };
    }
  }

  // ---- v2.4: meme gallery / library / season (landlord-side reads; every call degrades to an empty state) ----

  /** `<img src>` / `<audio src>` for a backend-relative media path (base URL + the user's own `?token=`). */
  function mediaUrl(path: string): string | null {
    // Mock mode never talks to a backend: media stays a text fallback instead of leaking requests (and the token)
    if (connectionMode.value === 'mock') return null;
    const base = connectionMode.value === 'proxy' ? '' : serverUrl.value;
    return buildStreamUrl(path, {
      baseUrl: base,
      token: token.value,
      pageOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
    });
  }

  async function fetchMemeCatalog(residentId?: string): Promise<MemeCatalog | null> {
    if (connectionMode.value === 'mock') {
      memeCatalog.value = buildMockMemeCatalog();
      memeSummary.value = { enabled: true, total: memeCatalog.value.total, by_resident: memeCatalog.value.by_resident };
      return memeCatalog.value;
    }
    if (wsStatus.value === 'disconnected') return memeCatalog.value;
    try {
      const cat = await apiClient.getMemeCatalog(residentId);
      // A filtered fetch only carries one resident: merge it into what we already have
      if (residentId && memeCatalog.value) {
        const others = memeCatalog.value.residents.filter((r) => r.resident_id !== residentId);
        memeCatalog.value = { ...cat, residents: [...others, ...cat.residents].sort((a, b) => a.resident_id.localeCompare(b.resident_id)) };
      } else {
        memeCatalog.value = cat;
      }
      memeSummary.value = { enabled: cat.enabled, total: cat.total, by_resident: cat.by_resident };
    } catch {
      // keep whatever we had: the gallery shows its empty state
    }
    return memeCatalog.value;
  }

  async function fetchLibrary(query: LibraryKnowledgeQuery = {}): Promise<LibraryEntry[]> {
    if (connectionMode.value === 'mock') {
      const m = buildMockLibrary();
      librarySnapshot.value = librarySnapshot.value ?? m.snapshot;
      const q = (query.q || '').trim().toLowerCase();
      libraryEntries.value = m.entries.filter(
        (e) =>
          (!query.category || query.category === 'all' || e.category === query.category) &&
          (!query.source || query.source === 'all' || e.source === query.source) &&
          (!q || `${e.title} ${e.summary} ${e.keywords.join(' ')}`.toLowerCase().includes(q)),
      );
      return libraryEntries.value;
    }
    if (wsStatus.value === 'disconnected') return libraryEntries.value;
    try {
      const list = await apiClient.getLibraryKnowledge(query);
      libraryEntries.value = list.entries;
      if (list.stats && librarySnapshot.value) {
        librarySnapshot.value = {
          ...librarySnapshot.value,
          categories: Object.keys(list.categories).length ? list.categories : librarySnapshot.value.categories,
        };
      }
    } catch {
      // keep the previous list
    }
    return libraryEntries.value;
  }

  async function saveLibraryEntry(input: LibraryKnowledgeInput): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (!input.title.trim() || !input.summary.trim()) return { ok: false, message: '标题和摘要不能为空' };
    if (connectionMode.value === 'mock') return { ok: true, message: '（Mock）词条已保存，不会真正入库' };
    try {
      const res = await apiClient.saveLibraryEntry(input);
      // The WS echo (`library_knowledge_updated`) also arrives; applyLibraryUpdate is an idempotent upsert
      if (res.entry) libraryEntries.value = applyLibraryUpdate(libraryEntries.value, { action: res.updated ? 'updated' : 'added', entry: res.entry }).entries;
      return { ok: true, message: res.updated ? '词条已更新' : '词条已新增' };
    } catch (err) {
      const { status, reason } = errorReason(err);
      return { ok: false, message: `保存失败：HTTP ${status || '—'} ${reason}`.trim() };
    }
  }

  async function deleteLibraryEntry(entryId: string): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (connectionMode.value === 'mock') {
      libraryEntries.value = libraryEntries.value.filter((e) => e.entry_id !== entryId);
      return { ok: true, message: '（Mock）已移除' };
    }
    try {
      await apiClient.deleteLibraryEntry(entryId);
      libraryEntries.value = libraryEntries.value.filter((e) => e.entry_id !== entryId);
      return { ok: true, message: '词条已删除' };
    } catch (err) {
      const { status, reason } = errorReason(err);
      return { ok: false, message: status === 404 ? '词条不存在（可能已被删除）' : `删除失败：${reason}` };
    }
  }

  async function queryLibrary(input: LibraryQueryInput): Promise<{ ok: boolean; message: string; result?: LibraryQueryResult }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (!input.query.trim()) return { ok: false, message: '请输入要查证的问题' };
    if (connectionMode.value === 'mock') {
      return {
        ok: true,
        message: '（Mock）查证完成',
        result: {
          ok: true,
          query: input.query,
          carryingPhone: true,
          movedToLibrary: false,
          usedOnline: Boolean(input.force_online),
          freshness: input.freshness || 'auto',
          onlineReason: input.force_online ? 'force_online' : null,
          archivedEntry: null,
          hits: buildMockLibrary().entries.slice(0, 2).map((e) => ({ entry_id: e.entry_id, title: e.title, summary: e.summary, source: e.source, sources: [] })),
          contextBlock: '',
        },
      };
    }
    try {
      const result = await apiClient.queryLibrary(input);
      return { ok: true, message: '查证完成', result };
    } catch (err) {
      const { status, reason } = errorReason(err);
      return { ok: false, message: status === 404 ? '后端尚未开放 /api/library/query' : `查证失败：${reason}` };
    }
  }

  /**
   * 某位居民（或全员）的钱包流水一页。Mock -> mock 适配器的演示流水；
   * 后端还没有 /api/wallets/ledger（404）时返回 { page: null, unsupported: true }，其他失败带上原因。
   */
  async function fetchWalletLedger(
    opts: { residentId?: string | null; limit?: number; before?: number | null } = {},
  ): Promise<{ page: WalletLedgerPage | null; unsupported?: boolean; error?: string }> {
    if (connectionMode.value === 'mock') return { page: mockAdapter?.getWalletLedger(opts) ?? null };
    if (wsStatus.value === 'disconnected') return { page: null, error: '与后端断开了，连上后再看' };
    try {
      const page = await apiClient.getWalletLedger(opts);
      return page ? { page } : { page: null, error: '后端返回的流水格式不对' };
    } catch (err) {
      const { status, reason } = errorReason(err);
      if (status === 404 && !/resident_not_found/.test(reason)) return { page: null, unsupported: true };
      return { page: null, error: `读取失败：${reason}` };
    }
  }

  // ------------------------------------------------------------------ 房东 ↔ 居民私聊

  /** 取（必要时新建）某位居民的私聊状态；返回的是 store 里的响应式对象 */
  function ensureResidentChat(residentId: string): ResidentChatState {
    if (!residentChats.value[residentId]) residentChats.value[residentId] = newChatState();
    return residentChats.value[residentId];
  }

  function applyChatError(st: ResidentChatState, info: ChatErrorInfo, status = 0): void {
    st.error = info.message;
    if (info.unsupported) st.unsupported = true;
    if (status === 401 && !isViewer.value) showTokenModal.value = true;
  }

  /**
   * 拉私聊记录：默认取最新一页（与已有记录合并，不丢 WS 推来的新消息）；older=true 时用当前最早一条的 id 往前翻。
   * Mock -> mock 适配器的演示记录；只读访客不拉。
   */
  async function loadResidentChat(residentId: string, opts: { older?: boolean } = {}): Promise<void> {
    if (isViewer.value || !residentId) return;
    const st = ensureResidentChat(residentId);
    if (opts.older ? st.loadingMore || !st.hasMore : st.loading) return;
    const oldest = st.messages.find((m) => !m.pending && typeof m.id === 'number');
    const before = opts.older ? (oldest?.id ?? null) : null;
    if (opts.older && before === null) return;
    if (opts.older) st.loadingMore = true;
    else st.loading = true;
    try {
      const page =
        connectionMode.value === 'mock'
          ? (mockAdapter?.getLandlordChat(residentId, { limit: LANDLORD_CHAT_PAGE, before }) ?? null)
          : await apiClient.getResidentChat(residentId, { limit: LANDLORD_CHAT_PAGE, before });
      if (!page) {
        st.error = '后端返回的私聊记录格式不对';
        return;
      }
      st.messages = mergeChatMessages(st.messages, page.messages);
      st.unsupported = false;
      // 首页之后由 WS 追加的新消息不影响「更早」游标：只看这一页是不是满的
      if (opts.older || !st.loaded) st.hasMore = page.messages.length >= LANDLORD_CHAT_PAGE;
      else st.hasMore = st.hasMore || page.messages.length >= LANDLORD_CHAT_PAGE;
      if (!opts.older) {
        st.loaded = true;
        if (st.error && !st.sending) st.error = null;
      }
    } catch (err) {
      applyChatError(st, chatErrorFromException(err), err instanceof ApiError ? err.status : 0);
    } finally {
      if (opts.older) st.loadingMore = false;
      else st.loading = false;
    }
  }

  /**
   * 给居民发一句私聊，等她回完。先乐观插入自己的那句，拿到后端确认（或 WS）后按 id 替换；
   * 失败时撤回乐观条目并返回中文原因（界面把原文放回输入框）。
   */
  async function sendResidentChat(residentId: string, text: string): Promise<{ ok: boolean; message?: string; woke?: boolean }> {
    if (isViewer.value) return { ok: false, message: '只读访客不能和居民私聊' };
    const trimmed = text.trim();
    if (!trimmed) return { ok: false, message: '先写点什么再发吧' };
    if (trimmed.length > LANDLORD_CHAT_MAX_LEN) return { ok: false, message: `一次最多 ${LANDLORD_CHAT_MAX_LEN} 字` };
    const st = ensureResidentChat(residentId);
    if (st.sending) return { ok: false, message: '她还在回你上一句，等一下' };

    const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    st.messages = mergeChatMessages(st.messages, [
      { id: localId, resident_id: residentId, role: 'landlord', text: trimmed, expression: null, created_at: Date.now(), pending: true },
    ]);
    st.sending = true;
    st.error = null;
    const dropLocal = () => {
      st.messages = st.messages.filter((m) => m.id !== localId);
    };
    try {
      let result: LandlordChatSendResult;
      if (connectionMode.value === 'mock') {
        if (!mockAdapter) throw new Error('Mock 未就绪');
        result = await mockAdapter.landlordChat(residentId, trimmed);
      } else {
        result = await apiClient.sendResidentChat(residentId, trimmed);
      }
      if (!result.ok || !result.reply) {
        dropLocal();
        const info = chatErrorFromResult(result);
        applyChatError(st, info);
        return { ok: false, message: info.message };
      }
      if (result.user_msg) {
        st.messages = mergeChatMessages(st.messages, [result.user_msg, result.reply]);
      } else {
        // 后端没回传房东那句：把乐观条目转正
        st.messages = mergeChatMessages(
          st.messages.map((m) => (m.id === localId ? { ...m, pending: false } : m)),
          [result.reply],
        );
      }
      st.lastWoke = result.woke;
      st.unsupported = false;
      return { ok: true, woke: result.woke };
    } catch (err) {
      dropLocal();
      const info = chatErrorFromException(err);
      applyChatError(st, info, err instanceof ApiError ? err.status : 0);
      return { ok: false, message: info.message };
    } finally {
      st.sending = false;
    }
  }

  function clearResidentChatError(residentId: string): void {
    const st = residentChats.value[residentId];
    if (st) st.error = null;
  }

  /** v2.8 work board. Mock -> the mock adapter's board; 404 (older backend) leaves it null without noise. */
  async function fetchWorkBoard(): Promise<WorkBoard | null> {
    if (connectionMode.value === 'mock') {
      workBoard.value = mockAdapter?.getWorkBoard() ?? null;
      return workBoard.value;
    }
    if (wsStatus.value === 'disconnected') return workBoard.value;
    try {
      workBoard.value = await apiClient.getWorkBoard();
    } catch {
      // older backend without /api/work: keep the previous value
    }
    return workBoard.value;
  }

  async function fetchQqSeason(): Promise<QqSeasonData | null> {
    if (connectionMode.value === 'mock') {
      qqSeason.value = { enabled: true, payout: null, residents: [], raw: {} };
      return qqSeason.value;
    }
    if (wsStatus.value === 'disconnected') return qqSeason.value;
    try {
      qqSeason.value = await apiClient.getQqSeason();
    } catch {
      // landlord-only panel: leave the previous value
    }
    return qqSeason.value;
  }

  async function runSeasonReview(body: { report_date?: string; force?: boolean } = {}): Promise<{ ok: boolean; message: string; result?: SeasonReviewResult }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (connectionMode.value === 'mock') return { ok: true, message: '（Mock）周复盘已模拟生成' };
    try {
      const result = await apiClient.runSeasonReview(body);
      return { ok: result.ok, message: result.message || (result.ok ? '周复盘已生成' : '周复盘未生成'), result };
    } catch (err) {
      const { status, reason } = errorReason(err);
      return { ok: false, message: status === 404 ? '后端尚未开放 /api/season-review/run' : `生成失败：${reason}` };
    }
  }

  // ---- v2.5: quota window banner + corpus (landlord-only) ----

  /** Banner model, or null when there is no active window. Re-evaluated on the 30 s clock tick. */
  const quotaBanner = computed(() => quotaBannerOf(quotaUnlimitedUntil.value, Math.max(clockTick.value, Date.now())));
  const quotaUnlimitedNow = computed(() => quotaUnlimitedActive(quotaUnlimitedUntil.value, Math.max(clockTick.value, Date.now())));

  /** Load board + style. 404 -> `corpusAvailability = 'missing'` (silent); other errors keep the last data. */
  async function fetchCorpus(limit = 12): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (connectionMode.value === 'mock') {
      corpusBoard.value = mockCorpusBoard();
      corpusStyle.value = mockCorpusStyle();
      corpusAvailability.value = 'ok';
      return { ok: true, message: '' };
    }
    if (wsStatus.value === 'disconnected') return { ok: false, message: corpusHttpMessage(0) };
    try {
      const [board, style] = await Promise.all([
        apiClient.getCorpusBoard(limit),
        // the style card is a nice-to-have: its failure must not hide the board
        apiClient.getCorpusStyle().catch(() => null),
      ]);
      if (board) corpusBoard.value = board;
      if (style) corpusStyle.value = style;
      corpusAvailability.value = board ? 'ok' : corpusAvailability.value;
      return { ok: true, message: '' };
    } catch (err) {
      const { status } = errorReason(err);
      if (status === 404) {
        corpusAvailability.value = 'missing';
        corpusBoard.value = null;
        corpusStyle.value = null;
      }
      return { ok: false, message: corpusHttpMessage(status) };
    }
  }

  /** Run one collection cycle now. The caller debounces (15 s); this only translates the outcome to Chinese. */
  async function runCorpusCycle(): Promise<{ ok: boolean; lines: string[]; result?: CorpusRunResult; background?: boolean }> {
    if (isViewer.value) return { ok: false, lines: [READ_ONLY_RESULT.message] };
    if (connectionMode.value === 'mock') {
      const result = mockCorpusRun();
      return { ok: true, lines: describeCorpusRun(result), result };
    }
    try {
      const result = await apiClient.runCorpus();
      return { ok: result.ok, lines: describeCorpusRun(result), result };
    } catch (err) {
      // 前端等满 240 秒就放手：后端那一轮仍在跑（积压理解可能很久），不是连不上
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { ok: false, background: true, lines: ['这一轮采集超过 4 分钟，后端仍在后台处理，稍后会自动刷新看板'] };
      }
      const { status } = errorReason(err);
      if (status === 404) corpusAvailability.value = 'missing';
      return { ok: false, lines: [corpusHttpMessage(status)] };
    }
  }

  // ---- v2.6: shop (197 items / 6 shelves) + one-tap restock ----

  const shopItems = computed(() => normalizeShopItems(shop.value?.catalog));
  /** null on an older backend (no `shelves`): the panel falls back to the plain single list */
  const shopShelves = computed(() => normalizeShelves(shop.value));
  const groceryMax = computed(() => groceryMaxQty(shop.value));

  /** Refresh `shop` from GET /api/shop/catalog (body is the shop itself or wrapped in { shop }). Failures keep the snapshot copy. */
  async function fetchShopCatalog(): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (connectionMode.value === 'mock') return { ok: true, message: '' };
    if (wsStatus.value === 'disconnected') return { ok: false, message: '后端未连接，显示的是上次快照里的商店' };
    try {
      const data = await apiClient.getShopCatalog();
      const o = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
      const raw = o && o.shop && typeof o.shop === 'object' ? o.shop : o && Array.isArray(o.catalog) ? o : null;
      const next = normalizeShop(raw);
      // GET /catalog may omit `slots`: keep the ones the snapshot gave us
      if (next) shop.value = { ...(shop.value || {}), ...next, slots: next.slots ?? shop.value?.slots };
      return { ok: true, message: '' };
    } catch (err) {
      const { status, reason } = errorReason(err);
      return { ok: false, message: shopFailureText(reason, status) };
    }
  }

  /** Mock only: add the bought quantity to the raw inventory block so the inventory panel shows +N. */
  function bumpMockInventory(res: ShopBuyResult): void {
    const inv = rawV2.inventory;
    if (!inv || !Array.isArray(inv.items) || !res.itemKey) return;
    const items = (inv.items as Array<Record<string, unknown>>).map((x) => ({ ...x }));
    const cur = items.find((x) => x.item_key === res.itemKey);
    if (cur) {
      cur.usable_qty = Math.round((Number(cur.usable_qty ?? 0) + res.qty) * 100) / 100;
      cur.surplus = Math.round((Number(cur.usable_qty) - Number(cur.safety_stock ?? 0)) * 10) / 10;
      cur.last_activity = { actor_id: 'system', action: 'shop_purchase', delta_qty: res.qty, is_steal: false, created_at: Date.now() };
    }
    rawV2.inventory = { ...inv, items };
    rawV2Version.value += 1;
  }

  async function refreshAfterPurchase(): Promise<void> {
    if (connectionMode.value === 'mock') return;
    try {
      applySnapshot(await apiClient.getSnapshot(), 'live');
    } catch {
      // the WS increments (inventory_delta / decor.placed) will still catch the UI up
    }
  }

  /**
   * POST /api/shop/buy. Never throws: failures come back as Chinese text (invalid_qty -> 一次最多 10 份 ...).
   * Landlord sponsorship (no buyerId) costs nothing and lands in the shared stock.
   */
  async function buyShopItem(body: ShopBuyBody): Promise<{ ok: boolean; message: string; result: ShopBuyResult | null }> {
    if (isViewer.value) return { ...READ_ONLY_RESULT, result: null };
    let raw: unknown;
    if (connectionMode.value === 'mock') {
      const out = mockShopBuy(body as unknown as Record<string, unknown>, (shop.value?.catalog || []) as Array<Record<string, unknown>>, (id) => describeCtx.residentName(id));
      if (out.status >= 400) return { ok: false, message: shopFailureText(out.body.reason, out.status), result: null };
      raw = out.body;
    } else {
      try {
        raw = await apiClient.buyShop(body);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && !isViewer.value) showTokenModal.value = true;
        const { status, reason } = errorReason(err);
        return { ok: false, message: shopFailureText(reason, status), result: null };
      }
    }
    const result = normalizeBuyResult(raw);
    if (!result.ok) return { ok: false, message: shopFailureText(result.reason), result };
    if (connectionMode.value === 'mock') {
      if (result.grocery) bumpMockInventory(result);
      else if (result.decorId !== null) {
        // Mock demo of the live flow: the bought piece lands in the bag, or on the chosen slot
        const c = shop.value?.catalog?.find((x) => x.item_key === body.itemKey);
        const placedHere = Boolean(body.roomId && body.slotKey);
        upsertDecoration({
          decor_id: String(result.decorId),
          item_key: body.itemKey,
          name: String(c?.name ?? body.itemKey),
          display_name: String(c?.name ?? body.itemKey),
          template_key: (c?.template_key as string | null | undefined) ?? null,
          custom_color: (c?.custom_color as string | null | undefined) ?? null,
          anchor_key: String(c?.anchor_key ?? `DECOR_${body.itemKey}`),
          owner_id: body.forResidentId || 'shared',
          room_id: placedHere ? (body.roomId as string) : null,
          slot_key: placedHere ? (body.slotKey as string) : null,
          state: { active: true, charges: null },
          placed: placedHere,
        });
      }
    }
    const ownerName = (id: string) => (id === 'shared' ? '公用' : describeCtx.residentName(id));
    const message = describeBuyResult(result, ownerName);
    void refreshAfterPurchase();
    return { ok: true, message, result };
  }

  /** L4 quick restock: landlord-sponsored, goes to the shared stock, no money deducted. */
  function restockItem(itemKey: string, qty: 1 | 3): Promise<{ ok: boolean; message: string; result: ShopBuyResult | null }> {
    return buyShopItem({ itemKey, qty });
  }

  // ---- v2.7: Gemini 异步旁路（契约：后端 docs/FRONTEND-CONTRACT-PROMPT-v2.7-gemini-sidecar.md）----
  // 全部只给房东看；接口 404 / 503 时只把 geminiAvailability 置为 'missing'，面板显示「旁路未启用 / 后端未重启」。

  const latestDigest = computed<WorldDigest | null>(() => digests.value[0] ?? null);

  /** 顶栏胶囊用：未过期的正式折扣，或 30 分钟内的正式环境旁白；演练事件永远不算 */
  const activeDirectorEvent = computed<DirectorEvent | null>(() => {
    const now = Math.max(clockTick.value, Date.now());
    return directorEvents.value.find((e) => isDirectorEventLive(e, now)) ?? null;
  });

  function registerSceneCapturer(fn: (() => SceneCaptureFrame | null) | null): void {
    sceneCapturer = fn;
  }

  function captureSceneFrame(): SceneCaptureFrame | null {
    return sceneCapturer ? sceneCapturer() : null;
  }

  const READ_ONLY_FAILURE: SidecarFailure = { http: 0, status: 'unauthorized', reason: null, message: '当前为只读分享模式' };
  const OFFLINE_FAILURE: SidecarFailure = { http: 0, status: 'network', reason: null, message: '后端未连接' };

  /** ApiError / 网络错误 → 统一中文失败；顺带更新可用性与 Token 弹窗 */
  function toSidecarFailure(err: unknown): SidecarFailure {
    let f: SidecarFailure;
    if (err instanceof ApiError) f = sidecarFailure(err.status, err.message);
    else f = sidecarFailure(0, null, { aborted: err instanceof DOMException && err.name === 'AbortError' });
    if (f.status === 'missing') geminiAvailability.value = 'missing';
    if (f.status === 'unauthorized' && !isViewer.value) showTokenModal.value = true;
    return f;
  }

  async function sidecarCall<T>(fn: () => Promise<T>): Promise<SidecarOutcome<T>> {
    if (isViewer.value) return { ok: false, error: READ_ONLY_FAILURE };
    if (wsStatus.value === 'disconnected') return { ok: false, error: OFFLINE_FAILURE };
    try {
      return { ok: true, data: await fn() };
    } catch (err) {
      return { ok: false, error: toSidecarFailure(err) };
    }
  }

  function upsertDigest(d: WorldDigest): void {
    digests.value = [d, ...digests.value.filter((x) => x.date !== d.date)].sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  /** WS / run-director 结果统一入口：进时间线；正式生效的 ambient 进事件流（旁白），flash_sale 刷新商店角标 */
  function applyDirectorEvent(ev: DirectorEvent): void {
    const isNew = !directorEvents.value.some((x) => x.id === ev.id && x.status === ev.status);
    directorEvents.value = upsertDirectorEvent(directorEvents.value, ev);
    if (!isNew || ev.dry_run || ev.status !== 'applied') return;
    if (ev.kind === 'ambient_event' && ev.text) {
      pushFeedEvent({
        // 与 room_events 行同 id：之后 HTTP 拉到同一条时会去重
        id: ev.room_event_id ?? `director-${ev.id}`,
        room_id: (ev.room_id as RoomId) || 'living_room',
        actor_id: 'system',
        event_type: 'ambient',
        content: ev.text,
        metadata_json: { kind: 'director_ambient', director_event_id: ev.id },
        created_at: ev.created_at,
      });
    } else if (ev.kind === 'flash_sale') {
      if (connectionMode.value !== 'mock') {
        void fetchShopCatalog();
      } else if (shop.value && Array.isArray(shop.value.catalog) && ev.item_key) {
        // mock：按后端 shop.mjs 的形状给那件商品挂上 flash_sale
        const catalog = shop.value.catalog.map((c) => {
          const { flash_sale: _old, ...rest } = c;
          if (c.item_key !== ev.item_key) return rest;
          return {
            ...rest,
            on_sale: true,
            today_price: ev.sale_price ?? c.today_price,
            flash_sale: { discount_pct: ev.discount_pct ?? 0, expires_at: ev.expires_at },
          };
        });
        shop.value = { ...shop.value, catalog };
      }
    }
  }

  async function refreshGeminiStatus(): Promise<SidecarOutcome<GeminiStatus | null>> {
    if (connectionMode.value === 'mock' && !isViewer.value) {
      if (!geminiStatus.value) geminiStatus.value = mockGeminiStatus();
      geminiAvailability.value = geminiStatus.value.enabled ? 'ready' : 'disabled';
      return { ok: true, data: geminiStatus.value };
    }
    const r = await sidecarCall(() => apiClient.getGeminiStatus());
    if (r.ok && r.data) {
      geminiStatus.value = r.data;
      geminiAvailability.value = r.data.enabled ? 'ready' : 'disabled';
    }
    return r;
  }

  /** 日报列表（新→旧）；没有任何日报时是空数组，不算错误 */
  async function loadDigests(limit = 14): Promise<SidecarOutcome<WorldDigest[]>> {
    if (connectionMode.value === 'mock' && !isViewer.value) {
      if (!digests.value.length) digests.value = mockDigestList();
      return { ok: true, data: digests.value };
    }
    const r = await sidecarCall(() => apiClient.listDigests(limit));
    if (r.ok) {
      const keep = digests.value.filter((d) => !r.data.some((x) => x.date === d.date));
      digests.value = [...r.data, ...keep].sort((a, b) => (a.date < b.date ? 1 : -1));
    }
    return r;
  }

  async function loadDigest(date: string): Promise<SidecarOutcome<WorldDigest | null>> {
    if (connectionMode.value === 'mock' && !isViewer.value) {
      return { ok: true, data: digests.value.find((d) => d.date === date) ?? null };
    }
    const r = await sidecarCall(() => apiClient.getDigest(date));
    if (r.ok && r.data) upsertDigest(r.data);
    return r;
  }

  /** 手动生成日报：不传 date = 昨天；force=true 覆盖当天并消耗额度 */
  async function runDigest(date?: string, force = false): Promise<SidecarOutcome<{ digest: WorldDigest | null; cached: boolean }>> {
    if (connectionMode.value === 'mock' && !isViewer.value) {
      const res = mockRunDigest(digests.value, date, force);
      if (!res.ok) return res;
      if (res.data.digest) upsertDigest(res.data.digest);
      if (!res.data.cached) bumpMockUsage('digest');
      return res;
    }
    const r = await sidecarCall(() => apiClient.runGeminiDigest({ ...(date ? { date } : {}), ...(force ? { force: true } : {}) }));
    if (r.ok && r.data.digest) upsertDigest(r.data.digest);
    void refreshGeminiStatus();
    return r;
  }

  async function loadVisionRecent(limit = 12): Promise<SidecarOutcome<VisionRecord[]>> {
    if (connectionMode.value === 'mock' && !isViewer.value) {
      if (!visionRecent.value.length) visionRecent.value = mockVisionRecent();
      return { ok: true, data: visionRecent.value };
    }
    const r = await sidecarCall(() => apiClient.listRecentVision(limit));
    if (r.ok) visionRecent.value = mergeVisionRecords(visionRecent.value, r.data);
    return r;
  }

  /**
   * 视觉投喂：只解析、只进后台面板，不改世界（不上照片墙）。
   * 成功时把本地预览图按 vision_id 存在本会话；422 被过滤的图片不保存、不回显。
   */
  async function ingestVision(req: VisionIngestRequest, previewDataUrl?: string): Promise<SidecarOutcome<VisionRecord | null>> {
    let r: SidecarOutcome<VisionRecord | null>;
    if (connectionMode.value === 'mock' && !isViewer.value) {
      r = mockVisionIngest(req, geminiStatus.value);
      if (r.ok || r.error.status === 'filtered') {
        bumpMockUsage('vision', r.ok ? 'ok' : r.error.reason === 'input_redline' ? 'input_filtered' : 'filtered');
      }
    } else {
      r = await sidecarCall(() => apiClient.ingestVision(req));
      void refreshGeminiStatus();
    }
    if (r.ok && r.data) {
      visionRecent.value = mergeVisionRecords(visionRecent.value, [r.data]);
      // 预览图是整张 JPEG dataUrl：只留还在最近列表里的那几张，长驻页面不越攒越多
      const keep = new Set(visionRecent.value.map((v) => v.vision_id));
      const next: Record<number, string> = {};
      for (const [id, url] of Object.entries(visionPreviews.value)) if (keep.has(Number(id))) next[Number(id)] = url;
      if (previewDataUrl) next[r.data.vision_id] = previewDataUrl;
      visionPreviews.value = next;
    }
    return r;
  }

  async function loadDirectorEvents(limit = 20): Promise<SidecarOutcome<DirectorEvent[]>> {
    if (connectionMode.value === 'mock' && !isViewer.value) {
      return { ok: true, data: directorEvents.value };
    }
    const r = await sidecarCall(() => apiClient.listDirectorEvents(limit));
    if (!r.ok) return r;
    directorEvents.value = r.data.events;
    return { ok: true, data: r.data.events };
  }

  /** 立即跑一次导演：status 'none' 是常态（这次什么都不做） */
  async function runDirectorNow(): Promise<SidecarOutcome<{ status: string; event: DirectorEvent | null }>> {
    if (connectionMode.value === 'mock' && !isViewer.value) {
      const st = geminiStatus.value ?? mockGeminiStatus();
      const roll = Math.random();
      bumpMockUsage('director');
      if (roll < 0.4) return { ok: true, data: { status: 'none', event: null } };
      const ev = mockDirectorEvent(roll < 0.7 ? 'ambient_event' : 'flash_sale', st.director.dry_run);
      applyDirectorEvent(ev);
      return { ok: true, data: { status: ev.status, event: ev } };
    }
    const r = await sidecarCall(() => apiClient.runDirector());
    if (r.ok && r.data.event) applyDirectorEvent(r.data.event);
    void refreshGeminiStatus();
    return r;
  }

  async function clerkPreview(body: ClerkPreviewRequest): Promise<SidecarOutcome<ClerkLine | null>> {
    if (connectionMode.value === 'mock' && !isViewer.value) {
      bumpMockUsage('clerk');
      return { ok: true, data: mockClerkLine(body) };
    }
    const r = await sidecarCall(() => apiClient.clerkPreview(body));
    void refreshGeminiStatus();
    return r;
  }

  /** 面板打开 / 手动刷新：四路并发，返回第一条失败（全部成功则 null） */
  async function refreshSidecar(): Promise<SidecarFailure | null> {
    const status = await refreshGeminiStatus();
    // 旁路没加载时其余接口都会 503 / 404，不必再打
    if (!status.ok && status.error.status === 'missing') return status.error;
    const rest = await Promise.all([loadDigests(), loadVisionRecent(), loadDirectorEvents()]);
    const failed = [status, ...rest].find((x) => !x.ok);
    return failed && !failed.ok ? failed.error : null;
  }

  // ---- mock 模式：形状与真实后端一致，只用于离线开发与 MockDirectorPanel ----

  function seedMockSidecar(): void {
    geminiStatus.value = mockGeminiStatus();
    geminiAvailability.value = 'ready';
    digests.value = mockDigestList();
    visionRecent.value = mockVisionRecent();
    directorEvents.value = [
      mockDirectorEvent('ambient_event', true, Date.now() - 40 * 60_000, 3),
      mockDirectorEvent('flash_sale', true, Date.now() - 3 * 3600_000, 2),
      { ...mockDirectorEvent('flash_sale', false, Date.now() - 9 * 3600_000, 1), status: 'expired' },
    ];
  }

  function bumpMockUsage(module: 'vision' | 'digest' | 'director' | 'clerk', status: 'ok' | 'filtered' | 'input_filtered' = 'ok'): void {
    const st = geminiStatus.value ?? mockGeminiStatus();
    // 与后端一致：input_filtered（输入命中红线、没调模型）不占日上限
    const used = status === 'input_filtered' ? st.used_today : Math.min(st.daily_cap, st.used_today + 1);
    geminiStatus.value = {
      ...st,
      used_today: used,
      remaining_today: Math.max(0, st.daily_cap - used),
      today_by_status: { ...st.today_by_status, [status]: (st.today_by_status[status] ?? 0) + 1 },
      last_by_module: { ...st.last_by_module, [module]: { status, reason: status === 'input_filtered' ? 'input_redline' : status === 'filtered' ? 'model_unsafe' : null, at: Date.now() } },
    };
  }

  /** MockDirectorPanel：推一条导演事件（走与 WS 相同的入口） */
  function mockPushDirectorEvent(kind: DirectorKind, dryRun?: boolean): void {
    if (connectionMode.value !== 'mock') return;
    const st = geminiStatus.value ?? mockGeminiStatus();
    applyDirectorEvent(mockDirectorEvent(kind, dryRun ?? st.director.dry_run));
  }

  function mockToggleGeminiCircuit(): void {
    if (connectionMode.value !== 'mock') return;
    const st = geminiStatus.value ?? mockGeminiStatus();
    const open = !st.breaker.open;
    geminiStatus.value = {
      ...st,
      breaker: {
        open,
        open_until: open ? Date.now() + 10 * 60_000 : null,
        consecutive_failures: open ? 3 : 0,
        last_error: open ? 'timeout' : null,
      },
    };
    showToast(open ? '已模拟连续失败 3 次（熔断 10 分钟）' : '已解除熔断');
  }

  function mockToggleDirectorDryRun(): void {
    if (connectionMode.value !== 'mock') return;
    const st = geminiStatus.value ?? mockGeminiStatus();
    geminiStatus.value = { ...st, director: { ...st.director, dry_run: !st.director.dry_run } };
  }

  // ---- P1 / P3 HTTP + Mock business actions (wakeup-safe: fetched on demand or when live) ----

  async function fetchWishes(): Promise<WishItem[]> {
    if (connectionMode.value === 'mock') {
      wishes.value = mockAdapter?.getWishes() || [];
      return wishes.value;
    }
    if (wsStatus.value === 'disconnected') return wishes.value;
    try {
      wishes.value = await apiClient.getWishes('submitted');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && !isViewer.value) showTokenModal.value = true;
    }
    return wishes.value;
  }

  async function reviewWish(
    wishId: string,
    action: 'approve' | 'reject' | 'crowdfund',
    feedback = '',
  ): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    const target = wishes.value.find((w) => w.wish_id === wishId);
    if (connectionMode.value === 'mock') {
      mockAdapter?.reviewWish(wishId, action, feedback);
      if (target) {
        target.stage = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'crowdfund';
        target.feedback = feedback;
      }
      return { ok: true, message: `愿望已处理（${action}）` };
    }
    const res = await liveAction(
      () => apiClient.reviewWish(wishId, { action, feedback }),
      `愿望已处理（${action}）`,
      '/api/wishes/:id/review',
    );
    if (res.ok && target) {
      target.stage = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'crowdfund';
      target.feedback = feedback;
    }
    return res;
  }

  async function fetchCrafts(): Promise<void> {
    if (connectionMode.value === 'mock') {
      pendingCrafts.value = mockAdapter?.getCrafts('pending') || [];
      approvedCrafts.value = mockAdapter?.getCrafts('approved') || [];
      return;
    }
    if (wsStatus.value === 'disconnected') return;
    try {
      const [pending, approved] = await Promise.all([
        apiClient.getCrafts('pending').catch(() => pendingCrafts.value),
        apiClient.getCrafts('approved').catch(() => approvedCrafts.value),
      ]);
      pendingCrafts.value = pending;
      approvedCrafts.value = approved;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && !isViewer.value) showTokenModal.value = true;
    }
  }

  async function reviewCraft(
    craftId: string,
    action: 'approve' | 'reject',
    feedback = '',
  ): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    const idx = pendingCrafts.value.findIndex((c) => c.craft_id === craftId);
    const item = idx >= 0 ? pendingCrafts.value[idx] : null;
    if (connectionMode.value === 'mock') {
      mockAdapter?.reviewCraft(craftId, action, feedback);
      if (item) {
        pendingCrafts.value.splice(idx, 1);
        if (action === 'approve') approvedCrafts.value.unshift({ ...item, status: 'approved', feedback });
      }
      return { ok: true, message: action === 'approve' ? '已批准手作并摆放进公寓' : '已驳回手作提交' };
    }
    const res = await liveAction(
      () => apiClient.reviewCraft(craftId, { action, feedback }),
      action === 'approve' ? '已批准手作' : '已驳回手作',
      '/api/crafts/:id/review',
    );
    if (res.ok && item) {
      pendingCrafts.value.splice(idx, 1);
      if (action === 'approve') approvedCrafts.value.unshift({ ...item, status: 'approved', feedback });
    }
    return res;
  }

  async function replaceDecoration(payload: {
    decor_id?: string | number;
    room_id: string;
    slot_key: string;
    action: 'replace' | 'remove';
    replacement_item_key?: string;
    replacement_template_key?: string;
    replacement_color?: string;
    replacement_name?: string;
    force_replace_honor: boolean;
  }): Promise<{ ok: boolean; status?: number; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    const current = decorations.value.find(
      (d) =>
        (payload.decor_id !== undefined && String(d.decor_id) === String(payload.decor_id)) ||
        (d.placed && d.room_id === payload.room_id && d.slot_key === payload.slot_key),
    );
    if (current?.is_honor_plaque && !payload.force_replace_honor) {
      return { ok: false, message: '该摆件为每周荣誉牌，请勾选二次保护确认后再操作' };
    }
    if (connectionMode.value === 'mock') {
      if (current) {
        current.placed = false;
        current.room_id = null;
        current.slot_key = null;
      }
      if (payload.action === 'replace' && payload.replacement_template_key) {
        const next: DecorationRecord = {
          decor_id: `craft-rep-${Date.now()}`,
          item_key: payload.replacement_item_key || payload.replacement_template_key,
          template_key: payload.replacement_template_key,
          display_name: payload.replacement_name || payload.replacement_template_key,
          name: payload.replacement_name || payload.replacement_template_key,
          custom_color: payload.replacement_color || null,
          is_honor_plaque: false,
          room_id: payload.room_id,
          slot_key: payload.slot_key,
          placed: true,
          placed_by: 'landlord',
          updated_at: Date.now(),
        };
        upsertDecoration(next);
      }
      return { ok: true, message: payload.action === 'remove' ? '已撤下摆件' : '已替换槽位摆件' };
    }
    const res = await liveAction(
      () => apiClient.replaceDecoration(payload),
      payload.action === 'remove' ? '已撤下摆件' : '已替换槽位摆件',
      '/api/decorations/replace',
    );
    if (!res.ok && res.status === 409) {
      return {
        ok: false,
        status: 409,
        message: '服务端 409 拦截：该槽位挂有受保护的每周荣誉牌，请确认强制覆盖/撤下后再提交',
      };
    }
    return res;
  }

  async function fetchLocalLlmStatus(): Promise<LocalLlmStatus | null> {
    if (connectionMode.value === 'mock') {
      localLlmStatus.value = mockAdapter?.getLocalLlmStatus() || null;
      return localLlmStatus.value;
    }
    if (wsStatus.value === 'disconnected') return localLlmStatus.value;
    try {
      localLlmStatus.value = await apiClient.getLocalLlmStatus();
      return localLlmStatus.value;
    } catch {
      return localLlmStatus.value;
    }
  }

  async function fetchVenueNpcDialogues(venueId = 'cafe_corner', limit = 30): Promise<NpcDialogueTurn[]> {
    if (connectionMode.value === 'mock') {
      return npcDialogues.value.filter((d) => d.venue_id === venueId);
    }
    if (wsStatus.value === 'disconnected') return npcDialogues.value.filter((d) => d.venue_id === venueId);
    try {
      const list = await apiClient.getVenueNpcDialogues(venueId, limit);
      if (list.length) {
        const incoming = list.map((d) => ({
          ...d,
          speaker_name:
            d.speaker_name || (d.speaker === 'npc' ? '千问咖啡师' : describeCtx.residentName(String(d.resident_id))),
        }));
        const byId = new Map<string, NpcDialogueTurn>();
        for (const item of [...incoming, ...npcDialogues.value]) {
          if (!byId.has(item.id)) byId.set(item.id, item);
        }
        npcDialogues.value = Array.from(byId.values())
          .sort((a, b) => b.ts - a.ts || b.turn_index - a.turn_index)
          .slice(0, 60);
      }
    } catch {
      // older backend without /api/venues/:id/npc-dialogues: keep WS buffer
    }
    return npcDialogues.value.filter((d) => d.venue_id === venueId);
  }

  async function triggerVenueNpcDialogue(
    venueId = 'cafe_corner',
    residentId: ResidentId = 'claude-a',
    topic = '',
  ): Promise<{ ok: boolean; status?: number; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (connectionMode.value === 'mock') {
      mockAdapter?.triggerCafeNpcDialogue(residentId, topic);
      return { ok: true, message: '已发起街角咖啡馆多轮对话' };
    }
    const res = await liveAction(
      () =>
        apiClient.triggerVenueNpcDialogue(venueId, {
          resident_id: residentId,
          residentId,
          ...(topic.trim() ? { prompt: topic.trim(), topic: topic.trim() } : {}),
        }),
      '已触发吧台对话，正在等待千问与居民接话',
      `/api/venues/${venueId}/npc-dialogue`,
    );
    if (res.ok) void fetchVenueNpcDialogues(venueId, 20);
    return res;
  }

  async function fetchMindReport(): Promise<MindReportData | null> {
    mindReportAuthError.value = false;
    if (connectionMode.value === 'mock') {
      mindReport.value = mockAdapter?.getMindReport() || null;
      return mindReport.value;
    }
    if (wsStatus.value === 'disconnected') return mindReport.value;
    try {
      mindReport.value = await apiClient.getMindReport();
      return mindReport.value;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        mindReportAuthError.value = true;
      }
      return null;
    }
  }

  async function fetchPendingVenues(): Promise<TownVenue[]> {
    if (connectionMode.value === 'mock') {
      pendingVenues.value = mockAdapter?.getPendingVenues() || [];
      return pendingVenues.value;
    }
    if (wsStatus.value === 'disconnected') return pendingVenues.value;
    try {
      pendingVenues.value = await apiClient.getPendingVenues('pending');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && !isViewer.value) showTokenModal.value = true;
    }
    return pendingVenues.value;
  }

  async function reviewVenue(
    venueId: string,
    action: 'approve' | 'reject',
    feedback = '',
  ): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    const item = pendingVenues.value.find((v) => v.venue_id === venueId);
    if (connectionMode.value === 'mock') {
      mockAdapter?.reviewVenue(venueId, action);
      pendingVenues.value = pendingVenues.value.filter((v) => v.venue_id !== venueId);
      return { ok: true, message: action === 'approve' ? `已批准解锁「${item?.name || venueId}」` : '已驳回新地点' };
    }
    const res = await liveAction(
      () => apiClient.reviewVenue(venueId, { action, feedback }),
      action === 'approve' ? `已批准解锁「${item?.name || venueId}」` : '已驳回新地点',
      '/api/venues/:id/review',
    );
    if (res.ok) pendingVenues.value = pendingVenues.value.filter((v) => v.venue_id !== venueId);
    return res;
  }

  async function updateWeatherSettings(payload: WeatherSettingsPayload): Promise<{ ok: boolean; message: string }> {
    if (isViewer.value) return READ_ONLY_RESULT;
    if (connectionMode.value === 'mock') {
      worldWeather.value = { ...worldWeather.value, city: payload.city };
      showToast(`已切换模拟天气城市：${payload.city}`);
      return { ok: true, message: `已更新城市为 ${payload.city}` };
    }
    const res = await liveAction(
      () => apiClient.updateWeatherSettings(payload),
      `已更新天气城市为 ${payload.city}`,
      '/api/weather/settings',
    );
    if (res.ok) worldWeather.value = { ...worldWeather.value, city: payload.city };
    return res;
  }

  function enterTownHub(): void {
    activeViewLevel.value = 'L0_HUB';
    activeDynamicVenueId.value = null;
    selectedVenueDrawer.value = null;
    emitSceneEvent({ type: 'camera_focus', ts: Date.now(), payload: { level: 'L0_HUB' } });
  }

  function enterVenue(venueId: string): void {
    if (venueId === 'signpost') {
      selectedVenueDrawer.value = 'signpost';
      return;
    }
    const v = venues.value.find((x) => x.venue_id === venueId);
    const isDynamic = v && v.scene_template && v.scene_template !== 'builtin';
    if (isDynamic) {
      activeViewLevel.value = 'L1_DYNAMIC_TEMPLATE';
      activeVenueId.value = venueId;
      activeDynamicVenueId.value = venueId;
      selectedVenueDrawer.value = null;
    } else {
      activeViewLevel.value = 'L1_VENUE';
      activeVenueId.value = venueId;
      activeDynamicVenueId.value = null;
      selectedVenueDrawer.value = null;
    }
    emitSceneEvent({
      type: 'camera_focus',
      ts: Date.now(),
      payload: { level: activeViewLevel.value, venueId, template: v?.scene_template ?? 'builtin', palette: v?.theme_palette ?? {} },
    });
  }

  function focusResidentAcrossTown(residentId: ResidentId): void {
    const res = residents.value.find((r) => r.resident_id === residentId);
    if (!res) return;
    const venueId = res.venue_id || res.outing?.venueId || 'apartment';
    enterVenue(venueId);
    openDrawer('resident', residentId);
    emitSceneEvent({ type: 'camera_focus', ts: Date.now(), payload: { level: activeViewLevel.value, venueId, residentId } });
  }

  async function fetchDiaries(residentId: ResidentId) {
    if (connectionMode.value === 'mock') {
      return mockAdapter?.getDiaries(residentId) || [];
    }
    return apiClient.getDiaries(residentId);
  }

  async function fetchRoomEvents(roomId: RoomId) {
    if (connectionMode.value === 'mock') {
      return mockAdapter?.getRoomEvents(roomId) || [];
    }
    return apiClient.getRoomEvents(roomId);
  }

  async function fetchAllEvents(limit = 80) {
    if (connectionMode.value === 'mock') {
      return recentEvents.value.slice(0, limit);
    }
    return apiClient.getAllEvents(limit);
  }

  async function fetchAudit() {
    if (connectionMode.value === 'mock') {
      return mockAdapter?.getAudit() || [];
    }
    return apiClient.getAudit();
  }

  function getMockAdapter(): MockWorldAdapter | null {
    return mockAdapter;
  }

  const weather = computed<WeatherType>(() => {
    if (worldWeather.value?.renderCondition) return worldWeather.value.renderCondition;
    const living = spaces.value.find((s) => s.room_id === 'living_room');
    if (!living?.weather_json) return 'sunny';
    try {
      const obj =
        typeof living.weather_json === 'string'
          ? (JSON.parse(living.weather_json) as { weather?: WeatherType })
          : living.weather_json;
      return obj.weather || 'sunny';
    } catch {
      return 'sunny';
    }
  });

  const hostPresence = computed<HostPresence | null>(() => {
    const study = spaces.value.find((s) => s.room_id === 'study');
    if (!study?.host_presence_json) return null;
    try {
      return typeof study.host_presence_json === 'string'
        ? (JSON.parse(study.host_presence_json) as HostPresence)
        : study.host_presence_json;
    } catch {
      return null;
    }
  });

  const unreadDraftCount = computed(
    () =>
      pendingDrafts.value.filter((d) => d.status === 'pending').length +
      wishes.value.filter((w) => w.stage === 'submitted').length +
      pendingCrafts.value.filter((c) => c.status === 'pending').length +
      pendingVenues.value.filter((v) => v.status === 'pending').length,
  );

  const extras = computed<V2Extras>(() => {
    void rawV2Version.value;
    return normalizeV2Extras(
      rawV2,
      {
        latest_seq: latestSeq.value,
        spaces: spaces.value,
        residents: residents.value,
        devices: devices.value,
        recent_events: recentEvents.value,
        economy: economy.value,
        house_rules: houseRules.value,
        contracts: contracts.value,
        pending_drafts: pendingDrafts.value,
      },
      clockTick.value,
    );
  });

  /** Live mode lost its socket: keep last frame, show only a tiny grey reconnect dot */
  const isOffline = computed(
    () => connectionMode.value !== 'mock' && (wsStatus.value === 'disconnected' || wsStatus.value === 'connecting'),
  );
  const isReconnecting = computed(
    () => connectionMode.value !== 'mock' && wsStatus.value !== 'connected',
  );

  const povAllowedRoom = computed<RoomId | null>(() => {
    if (povMode.value === 'god') return null;
    const res = residents.value.find((r) => r.resident_id === povMode.value);
    return res?.room_id || null;
  });

  return {
    isViewer,
    connectionMode,
    serverUrl,
    token,
    perfProfile,
    fpsCap,
    pixelRatioCap,
    appMode,
    extras,
    dataSource,
    lastLiveSnapshotAt,
    isOffline,
    isReconnecting,
    viewMode,
    showBlindboxModal,
    showDeepObserve,
    overviewTab,
    blindboxPresets: BLINDBOX_PRESETS,
    dropBlindbox,
    setBlackout,
    contributeUpgrade,
    landlordTip,
    persistConfig,
    wsStatus,
    latencyMs,
    lastError,
    latestSeq,
    spaces,
    residents,
    devices,
    recentEvents,
    economy,
    houseRules,
    contracts,
    pendingDrafts,
    decorations,
    activeSessions,
    shop,
    outingVenues,
    venues,
    worldWeather,
    wishes,
    pendingCrafts,
    approvedCrafts,
    mindReport,
    mindReportAuthError,
    localLlmStatus,
    pendingVenues,
    npcDialogues,
    approvalTab,
    shopFocusKey,
    selectedDecorId,
    hoveredDecor,
    activeViewLevel,
    activeVenueId,
    activeDynamicVenueId,
    selectedVenueDrawer,
    toastMessage,
    showToast,
    fetchWishes,
    reviewWish,
    fetchCrafts,
    reviewCraft,
    replaceDecoration,
    fetchMindReport,
    fetchLocalLlmStatus,
    fetchVenueNpcDialogues,
    triggerVenueNpcDialogue,
    fetchPendingVenues,
    reviewVenue,
    updateWeatherSettings,
    enterTownHub,
    enterVenue,
    focusResidentAcrossTown,
    music,
    learning,
    feedsStatus,
    unavailableTracks,
    memeSummary,
    memeCatalog,
    librarySnapshot,
    libraryEntries,
    libraryLookups,
    qqSeason,
    workBoard,
    fetchWorkBoard,
    fetchWalletLedger,
    residentChats,
    ensureResidentChat,
    loadResidentChat,
    sendResidentChat,
    clearResidentChatError,
    mediaUrl,
    fetchMemeCatalog,
    fetchLibrary,
    saveLibraryEntry,
    deleteLibraryEntry,
    queryLibrary,
    fetchQqSeason,
    runSeasonReview,
    quotaUnlimitedUntil,
    quotaBanner,
    quotaUnlimitedNow,
    corpusBoard,
    corpusStyle,
    corpusAvailability,
    fetchCorpus,
    runCorpusCycle,
    shopItems,
    shopShelves,
    groceryMax,
    fetchShopCatalog,
    buyShopItem,
    restockItem,
    geminiStatus,
    geminiAvailability,
    digests,
    latestDigest,
    visionRecent,
    visionPreviews,
    directorEvents,
    activeDirectorEvent,
    registerSceneCapturer,
    captureSceneFrame,
    refreshSidecar,
    refreshGeminiStatus,
    loadDigests,
    loadDigest,
    runDigest,
    loadVisionRecent,
    ingestVision,
    loadDirectorEvents,
    runDirectorNow,
    clerkPreview,
    mockPushDirectorEvent,
    mockToggleGeminiCircuit,
    mockToggleDirectorDryRun,
    publishDraft,
    setPublishPolicy,
    refreshFeedsStatus,
    douyinCliLogin,
    povMode,
    pureMode,
    simulatedHour,
    selectedResidentId,
    selectedRoomId,
    showDraftDrawer,
    showOverviewDrawer,
    showContractsModal,
    showTokenModal,
    showDirectorPanel,
    weather,
    hostPresence,
    unreadDraftCount,
    povAllowedRoom,
    openDrawer,
    onSceneEvent,
    handleWsEvent,
    startRuntime,
    stopRuntime,
    configureConnection,
    toggleResidentEnabled,
    releaseDevice,
    reviewDraft,
    fetchDiaries,
    fetchRoomEvents,
    fetchAllEvents,
    fetchAudit,
    getMockAdapter,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useWorldStore, import.meta.hot));
}
