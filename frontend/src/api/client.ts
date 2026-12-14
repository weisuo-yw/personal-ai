import { normalizeLocalLlmStatus, normalizeMindReport, normalizeNpcDialogueTurn } from './normalize';
import { normalizeDouyinCliLogin, normalizeFeedsStatus } from '@/stores/music-learning';
import {
  normalizeLibraryEntry,
  normalizeLibraryList,
  normalizeLibraryQueryResult,
  normalizeMemeCatalog,
  normalizePublishPolicy,
  normalizeQqSeason,
  normalizeSeasonReviewResult,
} from './v24-normalize';
import { normalizeCorpusBoard, normalizeCorpusRun, normalizeCorpusStyle } from './v25-normalize';
import type { CorpusBoard, CorpusRunResult, CorpusStyle } from './v25-types';
import type { ShopBuyBody } from './v26-types';
import { normalizeWorkBoard, type WorkBoard } from './v28-work';
import { normalizeWalletLedgerPage, type WalletLedgerPage } from './wallet-ledger';
import {
  LANDLORD_CHAT_PAGE,
  LANDLORD_CHAT_SEND_TIMEOUT_MS,
  normalizeChatPage,
  normalizeChatSendResult,
  type LandlordChatPage,
  type LandlordChatSendResult,
} from './landlord-chat';
import {
  normalizeClerkLine,
  normalizeDigestList,
  normalizeDigestRun,
  normalizeDirectorList,
  normalizeDirectorRun,
  normalizeGeminiStatus,
  normalizeVisionList,
  normalizeVisionRecord,
  normalizeWorldDigest,
} from './v27-normalize';
import type {
  ClerkLine,
  ClerkPreviewRequest,
  DigestRunResult,
  DirectorEvent,
  DirectorRunResult,
  GeminiStatus,
  VisionIngestRequest,
  VisionRecord,
  WorldDigest,
} from './v27-types';
import type {
  CommentPublishPolicy,
  CommentPublishPolicyPatch,
  DraftPublishInfo,
  LibraryEntry,
  LibraryKnowledgeInput,
  LibraryKnowledgeList,
  LibraryKnowledgeQuery,
  LibraryQueryInput,
  LibraryQueryResult,
  MemeCatalog,
  QqSeasonData,
  SeasonReviewResult,
} from './v24-types';
import type {
  DouyinCliLogin,
  FeedsStatus,
  AuditEntry,
  CraftSubmission,
  DiaryEntry,
  LocalLlmStatus,
  MindReportData,
  NpcDialogueTurn,
  PendingDraft,
  ResidentId,
  RoomEvent,
  RoomId,
  SharedDevice,
  SnapshotResponse,
  TownVenue,
  WeatherSettingsPayload,
  WishItem,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class TerrariumApiClient {
  private baseUrl: string;
  private token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
  }

  setConfig(baseUrl: string, token: string): void {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
  }

  private async request<T>(path: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    const url = this.baseUrl ? `${this.baseUrl}${path}` : path;

    try {
      const resp = await fetch(url, {
        ...init,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(this.token ? { 'X-Terrarium-Token': this.token } : {}),
          ...(init?.headers || {}),
        },
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => resp.statusText);
        // 反代/Express 的 404 是整页 HTML：不要把它当成错误消息带进 UI
        const msg = /^\s*<(!doctype|html)/i.test(text) ? `HTTP ${resp.status} ${path}` : text;
        throw new ApiError(resp.status, msg || `HTTP ${resp.status}`);
      }
      return (await resp.json()) as T;
    } finally {
      window.clearTimeout(timer);
    }
  }

  /**
   * 路径别名：主路径 404 时依次尝试备用路径（后端路由命名未最终敲定的接口）。
   * 仅 404 触发回退；401/5xx 等原样抛出，不会掩盖鉴权与服务端错误。
   */
  private async requestAlias<T>(paths: string[], init?: RequestInit): Promise<T> {
    let lastErr: unknown;
    for (const p of paths) {
      try {
        return await this.request<T>(p, init);
      } catch (err) {
        lastErr = err;
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      }
    }
    throw lastErr;
  }

  /** 列表响应容错：裸数组 / { <key>: [] } / { items | data | results: [] } */
  private static pickList<T>(data: unknown, key: string): T[] {
    if (Array.isArray(data)) return data as T[];
    if (data && typeof data === 'object') {
      const o = data as Record<string, unknown>;
      for (const k of [key, 'items', 'data', 'results']) if (Array.isArray(o[k])) return o[k] as T[];
    }
    return [];
  }

  getSnapshot(): Promise<SnapshotResponse> {
    // 真实后端为 /api/snapshot；/api/world/snapshot 作为 v2.2 命名的 404 回退
    return this.requestAlias<SnapshotResponse>(['/api/snapshot', '/api/world/snapshot']);
  }

  async getRoomEvents(roomId: RoomId, limit = 50): Promise<RoomEvent[]> {
    const data = await this.request<{ events?: RoomEvent[] } | RoomEvent[]>(
      `/api/events?room_id=${encodeURIComponent(roomId)}&limit=${limit}`,
    );
    return Array.isArray(data) ? data : data.events || [];
  }

  async getAllEvents(limit = 80): Promise<RoomEvent[]> {
    const data = await this.request<{ events?: RoomEvent[] } | RoomEvent[]>(
      `/api/events?limit=${limit}`,
    );
    return Array.isArray(data) ? data : data.events || [];
  }

  async getAudit(platform = 'qq', limit = 30): Promise<AuditEntry[]> {
    const data = await this.request<{ audit?: AuditEntry[] } | AuditEntry[]>(
      `/api/audit?platform=${encodeURIComponent(platform)}&limit=${limit}`,
    );
    return Array.isArray(data) ? data : data.audit || [];
  }

  async getDiaries(residentId: ResidentId): Promise<DiaryEntry[]> {
    const data = await this.request<{ diaries?: DiaryEntry[] } | DiaryEntry[]>(
      `/api/residents/${encodeURIComponent(residentId)}/diaries`,
    );
    return Array.isArray(data) ? data : data.diaries || [];
  }

  toggleResident(residentId: ResidentId, enabled: boolean): Promise<{ ok: boolean; enabled: boolean }> {
    return this.request(`/api/residents/${encodeURIComponent(residentId)}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  }

  async releaseDevice(deviceId: string): Promise<SharedDevice> {
    const data = await this.request<{ device?: SharedDevice } | SharedDevice>(
      `/api/devices/${encodeURIComponent(deviceId)}/release`,
      { method: 'POST' },
    );
    return 'device' in data && data.device ? data.device : (data as SharedDevice);
  }

  /** V2 blindbox air-drop: { preset: 'appliance'|'spicy_noodles'|'coupon'|'random', customName?, itemKey?, qty?, shelfLifeHours? } */
  dropBlindbox(body: {
    preset: string;
    customName?: string;
    itemKey?: string;
    qty?: number;
    shelfLifeHours?: number;
  }): Promise<{ ok: boolean; [key: string]: unknown }> {
    return this.request('/api/blindbox/drop', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /** Start a blackout for N minutes, or end it early with { active: false } */
  setBlackout(body: { durationMinutes: number } | { active: false }): Promise<{ ok: boolean; [key: string]: unknown }> {
    return this.request('/api/world/blackout', { method: 'POST', body: JSON.stringify(body) });
  }

  contributeUpgrade(
    upgradeId: string,
    body: { residentId: string; amount: number; useSharedFund: boolean },
  ): Promise<{ ok: boolean; [key: string]: unknown }> {
    return this.request(`/api/upgrades/${encodeURIComponent(upgradeId)}/contribute`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  landlordTip(body: { residentId: string; amount: number }): Promise<{ ok: boolean; [key: string]: unknown }> {
    return this.request('/api/landlord/tip', { method: 'POST', body: JSON.stringify(body) });
  }

  /** Unauthenticated liveness probe (used to reconnect quickly after the laptop wakes up) */
  async health(): Promise<boolean> {
    try {
      const data = await this.request<{ ok?: boolean }>('/api/health');
      return Boolean(data?.ok);
    } catch {
      return false;
    }
  }

  reviewDraft(
    draftId: string,
    decision: 'approved' | 'rejected',
    opts: { publish_now?: boolean; reason?: string } = {},
  ): Promise<{ ok: boolean; draft?: PendingDraft; publish?: DraftPublishInfo }> {
    const body: Record<string, unknown> = { decision };
    if (opts.publish_now) body.publish_now = true;
    if (opts.reason && opts.reason.trim()) body.reason = opts.reason.trim().slice(0, 200);
    return this.request(`/api/drafts/${encodeURIComponent(draftId)}/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /** v2.4: publish an already-approved tieba / douyin draft. Business errors carry `reason` in the message. */
  publishDraft(draftId: string): Promise<{ ok: boolean; publish?: DraftPublishInfo; [key: string]: unknown }> {
    return this.request(`/api/drafts/${encodeURIComponent(draftId)}/publish`, { method: 'POST', body: '{}' });
  }

  // ---- v2.4: meme gallery, library, publish policy, season ----

  async getMemeCatalog(residentId?: string): Promise<MemeCatalog> {
    const q = residentId ? `?resident_id=${encodeURIComponent(residentId)}` : '';
    return normalizeMemeCatalog(await this.request<unknown>(`/api/memes/catalog${q}`));
  }

  async getLibraryKnowledge(query: LibraryKnowledgeQuery = {}): Promise<LibraryKnowledgeList> {
    const p = new URLSearchParams();
    if (query.category && query.category !== 'all') p.set('category', query.category);
    if (query.q && query.q.trim()) p.set('q', query.q.trim());
    if (query.source && query.source !== 'all') p.set('source', query.source);
    p.set('limit', String(Math.min(200, Math.max(1, query.limit ?? 100))));
    if (query.offset) p.set('offset', String(Math.max(0, query.offset)));
    return normalizeLibraryList(await this.request<unknown>(`/api/library/knowledge?${p.toString()}`));
  }

  async saveLibraryEntry(input: LibraryKnowledgeInput): Promise<{ updated: boolean; entry: LibraryEntry | null }> {
    const data = await this.request<Record<string, unknown>>('/api/library/knowledge', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return { updated: Boolean(data?.updated), entry: normalizeLibraryEntry(data?.entry) };
  }

  deleteLibraryEntry(entryId: string): Promise<{ ok: boolean; entry_id?: string }> {
    return this.request(`/api/library/knowledge/${encodeURIComponent(entryId)}`, { method: 'DELETE' });
  }

  async queryLibrary(input: LibraryQueryInput): Promise<LibraryQueryResult> {
    return normalizeLibraryQueryResult(
      await this.request<unknown>('/api/library/query', { method: 'POST', body: JSON.stringify(input) }),
    );
  }

  async getFeedsStatus(): Promise<FeedsStatus | null> {
    const data = await this.request<Record<string, unknown>>('/api/feeds/status');
    return normalizeFeedsStatus(data?.status ?? data);
  }

  /**
   * Official Douyin CLI QR login (landlord only). `begin` returns the QR (or `success` when still logged in);
   * `complete` checks the pending login once. The CLI waits on device registration, so allow 60 s.
   */
  async douyinCliLogin(
    step: 'begin' | 'complete',
    force = false,
  ): Promise<{ login: DouyinCliLogin; status: FeedsStatus | null }> {
    const data = await this.request<Record<string, unknown>>(
      `/api/feeds/douyin-cli/login/${step}`,
      { method: 'POST', body: JSON.stringify(step === 'begin' && force ? { force: true } : {}) },
      60_000,
    );
    return { login: normalizeDouyinCliLogin(data?.login), status: normalizeFeedsStatus(data?.status) };
  }

  async setPublishPolicy(
    patch: CommentPublishPolicyPatch,
  ): Promise<{ policy: CommentPublishPolicy | null; status: FeedsStatus | null }> {
    const data = await this.request<Record<string, unknown>>('/api/feeds/publish-policy', {
      method: 'POST',
      body: JSON.stringify(patch),
    });
    return { policy: normalizePublishPolicy(data?.policy), status: normalizeFeedsStatus(data?.status) };
  }

  /** v2.8 work & happiness board (read-only); null when the backend sends something unexpected */
  async getWorkBoard(): Promise<WorkBoard | null> {
    return normalizeWorkBoard(await this.request<unknown>('/api/work'));
  }

  /** 居民钱包流水（只读）；residentId 只看某人，before 为上一页最后一条的 id */
  async getWalletLedger(opts: { residentId?: string | null; limit?: number; before?: number | null } = {}): Promise<WalletLedgerPage | null> {
    const q = new URLSearchParams();
    if (opts.residentId) q.set('resident_id', opts.residentId);
    if (opts.limit) q.set('limit', String(opts.limit));
    if (opts.before !== null && opts.before !== undefined) q.set('before', String(opts.before));
    const qs = q.toString();
    return normalizeWalletLedgerPage(await this.request<unknown>(`/api/wallets/ledger${qs ? `?${qs}` : ''}`));
  }

  /** 房东与居民的私聊记录（旧→新）；before 为当前最早一条的 id，用来加载更早 */
  async getResidentChat(residentId: string, opts: { limit?: number; before?: number | string | null } = {}): Promise<LandlordChatPage | null> {
    const q = new URLSearchParams();
    q.set('limit', String(Math.max(1, Math.min(200, Math.floor(opts.limit || LANDLORD_CHAT_PAGE)))));
    if (opts.before !== null && opts.before !== undefined) q.set('before', String(opts.before));
    const data = await this.request<unknown>(`/api/residents/${encodeURIComponent(residentId)}/chat?${q.toString()}`);
    return normalizeChatPage(data, residentId);
  }

  /** 给居民发一句私聊；同步等她回完（可能几十秒），超时 2 分钟。非 2xx 抛 ApiError（消息体是后端 JSON 文本） */
  async sendResidentChat(residentId: string, text: string): Promise<LandlordChatSendResult> {
    const data = await this.request<unknown>(
      `/api/residents/${encodeURIComponent(residentId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      LANDLORD_CHAT_SEND_TIMEOUT_MS,
    );
    return normalizeChatSendResult(data, residentId);
  }

  async getQqSeason(): Promise<QqSeasonData> {
    return normalizeQqSeason(await this.request<unknown>('/api/qq-season'));
  }

  async runSeasonReview(body: { report_date?: string; force?: boolean } = {}): Promise<SeasonReviewResult> {
    return normalizeSeasonReviewResult(
      await this.request<unknown>('/api/season-review/run', { method: 'POST', body: JSON.stringify(body) }),
    );
  }

  // ---- v2.5: corpus (landlord-only; 404 until the backend is restarted onto v2.5) ----

  async getCorpusBoard(limit = 12): Promise<CorpusBoard | null> {
    const n = Math.min(50, Math.max(1, Math.round(limit)));
    return normalizeCorpusBoard(await this.request<unknown>(`/api/corpus/board?limit=${n}`));
  }

  async getCorpusStyle(): Promise<CorpusStyle | null> {
    return normalizeCorpusStyle(await this.request<unknown>('/api/corpus/style'));
  }

  async runCorpus(): Promise<CorpusRunResult> {
    // one cycle holds the shared browser for ~6-50 s, so the default 8 s abort would cut it short
    return normalizeCorpusRun(await this.request<unknown>('/api/corpus/run', { method: 'POST', body: '{}' }, 240_000));
  }

  // ---- P1: Wishes, Crafts, Landlord Slot Replace, Mind Report ----

  async getWishes(stage = 'submitted'): Promise<WishItem[]> {
    const data = await this.request<unknown>(`/api/wishes?stage=${encodeURIComponent(stage)}`);
    return TerrariumApiClient.pickList<WishItem>(data, 'wishes');
  }

  reviewWish(
    wishId: string,
    body: { action: 'approve' | 'reject' | 'crowdfund'; feedback: string },
  ): Promise<{ ok: boolean; wish?: WishItem }> {
    return this.request(`/api/wishes/${encodeURIComponent(wishId)}/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async getCrafts(status = 'pending'): Promise<CraftSubmission[]> {
    const data = await this.request<unknown>(`/api/crafts?status=${encodeURIComponent(status)}`);
    return TerrariumApiClient.pickList<CraftSubmission>(data, 'crafts');
  }

  reviewCraft(
    craftId: string,
    body: { action: 'approve' | 'reject'; feedback: string },
  ): Promise<{ ok: boolean; craft?: CraftSubmission }> {
    return this.request(`/api/crafts/${encodeURIComponent(craftId)}/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  replaceDecoration(body: {
    decor_id?: string | number;
    room_id: string;
    slot_key: string;
    action: 'replace' | 'remove';
    replacement_item_key?: string;
    replacement_template_key?: string;
    replacement_color?: string;
    replacement_name?: string;
    force_replace_honor: boolean;
  }): Promise<{ ok: boolean; [key: string]: unknown }> {
    return this.request('/api/decorations/replace', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  // ---- v2.6: shop (197 items, 6 shelves) ----

  /** `GET /api/shop/catalog`：返回体可能是 shop 本身，也可能包一层 `{ shop }` */
  async getShopCatalog(): Promise<unknown> {
    return this.request<unknown>('/api/shop/catalog');
  }

  /** `POST /api/shop/buy`。失败是 HTTP 400 + `{ ok:false, reason }`，由调用方的 errorReason 解析。 */
  buyShop(body: ShopBuyBody): Promise<unknown> {
    return this.request<unknown>('/api/shop/buy', { method: 'POST', body: JSON.stringify(body) });
  }

  async getMindReport(): Promise<MindReportData> {
    return normalizeMindReport(await this.request<unknown>('/api/mind-report'));
  }

  // ---- P3: Pending Venues Review & Weather Settings ----

  async getPendingVenues(status = 'pending'): Promise<TownVenue[]> {
    const q = encodeURIComponent(status);
    const data = await this.requestAlias<unknown>([`/api/venues?status=${q}`, `/api/venues/${q}`]);
    return TerrariumApiClient.pickList<TownVenue>(data, 'venues');
  }

  reviewVenue(
    venueId: string,
    body: { action: 'approve' | 'reject'; feedback?: string },
  ): Promise<{ ok: boolean; venue?: TownVenue }> {
    return this.request(`/api/venues/${encodeURIComponent(venueId)}/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateWeatherSettings(body: WeatherSettingsPayload): Promise<{ ok: boolean; [key: string]: unknown }> {
    return this.requestAlias(['/api/weather/settings', '/api/settings/weather'], {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  // ---- v2.3: Venue NPC Dialogues & Local LLM Status ----

  async getVenueNpcDialogues(venueId: string, limit = 30): Promise<NpcDialogueTurn[]> {
    const data = await this.request<unknown>(
      `/api/venues/${encodeURIComponent(venueId)}/npc-dialogues?limit=${limit}`,
    );
    const list = TerrariumApiClient.pickList<Record<string, unknown>>(data, 'dialogues');
    return list
      .map((row) => normalizeNpcDialogueTurn(row, venueId))
      .filter((x): x is NpcDialogueTurn => Boolean(x));
  }

  triggerVenueNpcDialogue(
    venueId: string,
    body: { resident_id?: string; residentId?: string; prompt?: string; topic?: string } = {},
  ): Promise<{ ok: boolean; dialogues?: unknown[]; [key: string]: unknown }> {
    return this.request(`/api/venues/${encodeURIComponent(venueId)}/npc-dialogue`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async getLocalLlmStatus(): Promise<LocalLlmStatus> {
    return normalizeLocalLlmStatus(await this.request<unknown>('/api/local-llm/status'));
  }

  // ---- v2.7: Gemini 异步旁路（字段见后端 docs/FRONTEND-CONTRACT-PROMPT-v2.7-gemini-sidecar.md）----
  // 失败一律抛 ApiError（正文是 { ok:false, status, reason }），由 store 用 sidecarFailure() 翻成中文。

  async getGeminiStatus(): Promise<GeminiStatus | null> {
    return normalizeGeminiStatus(await this.request<unknown>('/ipc/admin/gemini/status'));
  }

  /** 404 { reason: 'no_digest' } = 还没有任何日报 */
  async getLatestDigest(): Promise<WorldDigest | null> {
    return normalizeWorldDigest(await this.request<unknown>('/api/digest/latest'));
  }

  async getDigest(date: string): Promise<WorldDigest | null> {
    return normalizeWorldDigest(await this.request<unknown>(`/api/digest?date=${encodeURIComponent(date)}`));
  }

  async listDigests(limit = 14): Promise<WorldDigest[]> {
    return normalizeDigestList(await this.request<unknown>(`/api/digest?limit=${Math.max(1, Math.min(60, limit))}`));
  }

  /** 真实耗时 20~50 秒：契约要求 150 秒超时 */
  async runGeminiDigest(body: { date?: string; force?: boolean } = {}): Promise<DigestRunResult> {
    return normalizeDigestRun(
      await this.request<unknown>('/ipc/admin/gemini/run-digest', { method: 'POST', body: JSON.stringify(body) }, 150_000),
    );
  }

  async ingestVision(body: VisionIngestRequest): Promise<VisionRecord | null> {
    return normalizeVisionRecord(
      await this.request<unknown>('/api/vision/ingest', { method: 'POST', body: JSON.stringify(body) }, 60_000),
    );
  }

  async listRecentVision(limit = 12): Promise<VisionRecord[]> {
    return normalizeVisionList(await this.request<unknown>(`/api/vision/recent?limit=${Math.max(1, Math.min(50, limit))}`));
  }

  async listDirectorEvents(limit = 20): Promise<{ dry_run: boolean | null; events: DirectorEvent[] }> {
    return normalizeDirectorList(await this.request<unknown>(`/api/director/events?limit=${Math.max(1, Math.min(100, limit))}`));
  }

  async runDirector(): Promise<DirectorRunResult> {
    return normalizeDirectorRun(await this.request<unknown>('/ipc/admin/gemini/run-director', { method: 'POST' }, 60_000));
  }

  async clerkPreview(body: ClerkPreviewRequest): Promise<ClerkLine | null> {
    return normalizeClerkLine(
      await this.request<unknown>('/ipc/admin/gemini/clerk-preview', { method: 'POST', body: JSON.stringify(body) }, 30_000),
    );
  }
}
