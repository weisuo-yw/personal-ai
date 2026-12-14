import { scrubPrivate } from './v25-normalize';
import type {
  ClerkLine,
  DigestDiary,
  DigestHighlight,
  DigestRunResult,
  DigestStats,
  DirectorEvent,
  DirectorRunResult,
  GeminiModule,
  GeminiModuleLast,
  GeminiStatus,
  ShopFlashSale,
  SidecarFailure,
  SidecarFailureStatus,
  VisionAnalysis,
  VisionDetectedItem,
  VisionRecord,
  VisionScene,
  WorldDigest,
} from './v27-types';

/**
 * v2.7 Gemini 旁路归一化：字段名严格按后端 `src/gemini/*.mjs` 的输出；缺字段时给安全默认值，绝不抛。
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, fallback = ''): string =>
  typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : fallback;
const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
};
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = num(v, NaN);
  return Number.isFinite(n) ? n : null;
};
const int = (v: unknown, fallback = 0): number => Math.max(0, Math.round(num(v, fallback)));
const bool = (v: unknown, fallback = false): boolean => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : fallback);
/** 展示文本：去私密号码、裁长度（上限取契约的约 2 倍：长度由后端约束，这里只防异常数据撑爆布局） */
const txt = (v: unknown, max = 400): string => scrubPrivate(str(v)).trim().slice(0, max);
const strList = (v: unknown, max: number, each = 24): string[] =>
  Array.isArray(v) ? v.map((x) => txt(x, each)).filter(Boolean).slice(0, max) : [];

/** 后端时间戳全部是 epoch ms；秒级数字兜底乘 1000 */
function epochMs(v: unknown, fallback = 0): number {
  const n = num(v, NaN);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
}
function epochOrNull(v: unknown): number | null {
  const n = epochMs(v, 0);
  return n > 0 ? n : null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isBjDate = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s);

/** 北京时间日期 YYYY-MM-DD（offsetDays = -1 即昨天） */
export function bjDate(now = Date.now(), offsetDays = 0): string {
  return new Date(now + 8 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- meta / labels

export const GEMINI_MODULES: readonly GeminiModule[] = ['vision', 'digest', 'director', 'clerk'];

export const GEMINI_MODULE_META: Record<GeminiModule, { label: string; color: string }> = {
  vision: { label: '视觉', color: '#0f766e' },
  digest: { label: '日报', color: '#d97706' },
  director: { label: '导演', color: '#e11d48' },
  clerk: { label: '店员', color: '#6366f1' },
};

export const CALL_STATUS_META: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' | '' }> = {
  ok: { label: '成功', tone: 'good' },
  filtered: { label: '红线过滤', tone: 'warn' },
  error: { label: '失败', tone: 'bad' },
  timeout: { label: '超时', tone: 'bad' },
  // 后端：附言等输入命中红线、没调模型，不计入日上限
  input_filtered: { label: '输入拦截', tone: 'warn' },
};
export const callStatusLabel = (s: string): string => CALL_STATUS_META[s]?.label ?? (s === 'cached' ? '缓存' : s === 'none' ? '无动作' : s === 'skipped' ? '跳过' : s === 'dry_run' ? '演练' : s === 'applied' ? '已生效' : s === 'rejected' ? '参数不合法' : '其他');

export const VISION_SCENES: readonly VisionScene[] = ['room', 'food', 'pet', 'outdoor', 'screenshot', 'object', 'person', 'other'];
export const VISION_SCENE_LABEL: Record<VisionScene, string> = {
  room: '室内',
  food: '食物',
  pet: '宠物',
  outdoor: '户外',
  screenshot: '截图',
  object: '物件',
  person: '人物',
  other: '其他',
};

export const DIRECTOR_KIND_META: Record<string, { label: string; color: string; bg: string }> = {
  ambient_event: { label: '环境叙事', color: '#0f766e', bg: '#f0fdfa' },
  flash_sale: { label: '限时折扣', color: '#b45309', bg: '#fffbeb' },
};
export const directorKindMeta = (kind: string) =>
  DIRECTOR_KIND_META[kind] ?? { label: '导演事件', color: '#475569', bg: '#f1f5f9' };

export const DIRECTOR_STATUS_LABEL: Record<string, string> = {
  dry_run: '演练',
  applied: '已生效',
  expired: '已过期',
};

export const CLERK_TONE_LABEL: Record<string, string> = {
  warm: '温和',
  brisk: '利落',
  playful: '俏皮',
  polite: '客气',
};

export const DISABLED_REASON_TEXT: Record<string, string> = {
  missing_api_key: '旁路未配置 key',
  sdk_unavailable: 'Gemini SDK 不可用',
  not_initialized: '旁路尚未初始化',
  status_error: '旁路状态读取失败',
};

// ---------------------------------------------------------------- reasons → 中文

const REASON_TEXT: Record<string, string> = {
  // 503 skipped
  missing_api_key: '旁路未配置 key',
  sdk_unavailable: 'Gemini SDK 不可用',
  not_initialized: '旁路尚未初始化',
  disabled: '旁路未启用',
  breaker_open: '连续失败，已暂停 10 分钟',
  daily_cap: '今日额度已用完',
  busy: '上一次还在跑',
  no_events: '这一天没有可写的记录',
  gemini_sidecar_not_loaded: '旁路未加载（后端还没重启到 v2.7）',
  // 502
  timeout: '模型响应超时',
  rate_limited: '被限流',
  invalid_json: '模型输出不合格，已丢弃',
  empty_output: '模型输出不合格，已丢弃',
  unexpected: '旁路内部异常，已降级',
  // 400
  bad_date: '日期格式不对',
  missing_image: '还没有选择图片',
  bad_base64: '图片数据损坏',
  unsupported_mime_type: '不支持的图片格式（仅 PNG / JPEG / WebP）',
  image_too_large: '图片超过 2.5MB，请压缩后再传',
  bad_uploader: '上传者无效',
  caption_too_long: '附言超过 100 字',
  bad_source: '来源标记无效',
  // 422
  model_unsafe: '该图片未通过内容检查，已丢弃',
  input_redline: '输入含敏感内容，已拦截',
  // 404
  no_digest: '这一天还没有日报',
};

/** 把后端 reason 翻成中文；未知 key 按 status 兜底，保证不透出英文。 */
export function sidecarReasonText(reason: string | null | undefined, status?: string): string {
  const r = (reason || '').trim();
  if (r) {
    if (REASON_TEXT[r]) return REASON_TEXT[r];
    if (r.startsWith('schema') || r.startsWith('duplicate')) return '模型输出不合格，已丢弃';
    if (r.startsWith('item_not_whitelisted')) return '模型提到了不存在的物品，已丢弃';
    if (r.startsWith('redline:')) return '生成内容命中红线，已丢弃';
    if (r.startsWith('api_error')) return '模型服务返回错误';
    if (/^(flash_sale_active|discount_out_of_range|duration_out_of_range|missing_text|unexpected_item_key|bad_room)$/.test(r)) {
      return '模型输出不合格，已丢弃';
    }
  }
  switch (status) {
    case 'rejected':
      return '参数不合法';
    case 'filtered':
      return '内容未通过检查，已丢弃';
    case 'timeout':
      return '模型响应超时';
    case 'skipped':
      return '旁路本次跳过';
    case 'error':
      return '模型调用失败';
    default:
      return '旁路暂时不可用';
  }
}

/**
 * 统一失败形状。`body` 是 ApiError 的响应正文（JSON 字符串）或已解析对象；`http=0` 表示网络层失败。
 */
export function sidecarFailure(http: number, body: unknown, opts: { aborted?: boolean } = {}): SidecarFailure {
  let o: Obj = {};
  if (isObj(body)) o = body;
  else if (typeof body === 'string' && body.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(body) as unknown;
      if (isObj(parsed)) o = parsed;
    } catch {
      /* 非 JSON 正文 */
    }
  }
  const reason = typeof o.reason === 'string' && o.reason ? o.reason : null;
  const rawStatus = typeof o.status === 'string' ? o.status : '';

  if (http === 0) {
    return {
      http,
      status: 'network',
      reason,
      message: opts.aborted ? '等待超时，后端可能仍在处理，稍后刷新看看' : '后端未连接',
    };
  }
  if (http === 401 || http === 403) return { http, status: 'unauthorized', reason, message: '需要有效的房东 Token' };
  if (http === 404) {
    if (reason === 'no_digest') return { http, status: 'not_found', reason, message: REASON_TEXT.no_digest };
    return { http, status: 'missing', reason, message: '旁路未启用 / 后端未重启' };
  }
  if (http === 503 && reason === 'gemini_sidecar_not_loaded') {
    return { http, status: 'missing', reason, message: REASON_TEXT.gemini_sidecar_not_loaded };
  }
  const byHttp: Record<number, SidecarFailureStatus> = { 400: 'rejected', 422: 'filtered', 502: 'error', 503: 'skipped' };
  const known: SidecarFailureStatus[] = ['rejected', 'filtered', 'error', 'timeout', 'skipped'];
  const status: SidecarFailureStatus = known.includes(rawStatus as SidecarFailureStatus)
    ? (rawStatus as SidecarFailureStatus)
    : byHttp[http] ?? 'error';
  return { http, status, reason, message: sidecarReasonText(reason, status) };
}

// ---------------------------------------------------------------- status

function moduleLast(v: unknown): GeminiModuleLast | null {
  if (!isObj(v)) return null;
  return { status: str(v.status), reason: typeof v.reason === 'string' ? v.reason : null, at: epochMs(v.at) };
}

export function normalizeGeminiStatus(raw: unknown): GeminiStatus | null {
  if (!isObj(raw)) return null;
  const models = isObj(raw.models) ? raw.models : {};
  const br = isObj(raw.breaker) ? raw.breaker : {};
  const dir = isObj(raw.director) ? raw.director : {};
  const dg = isObj(raw.digest) ? raw.digest : {};
  const lbm = isObj(raw.last_by_module) ? raw.last_by_module : {};
  const tbs = isObj(raw.today_by_status) ? raw.today_by_status : {};
  const cap = Math.max(0, Math.round(num(raw.daily_cap, 200)));
  const used = int(raw.used_today);
  const hours = Array.isArray(dir.active_hours_bj) ? dir.active_hours_bj : [];
  const dirLast = isObj(dir.last_result) ? dir.last_result : null;
  const dgLast = isObj(dg.last_result) ? dg.last_result : null;
  const byStatus: Record<string, number> = {};
  for (const [k, v] of Object.entries(tbs)) byStatus[k] = int(v);

  return {
    enabled: bool(raw.enabled),
    disabled_reason: typeof raw.disabled_reason === 'string' ? raw.disabled_reason : null,
    key_source: typeof raw.key_source === 'string' ? raw.key_source : null,
    models: { fast: str(models.fast), batch: str(models.batch), clerk: str(models.clerk) },
    timeout_ms: int(raw.timeout_ms, 15000),
    day: str(raw.day),
    daily_cap: cap,
    used_today: used,
    remaining_today: raw.remaining_today === undefined ? Math.max(0, cap - used) : int(raw.remaining_today),
    today_by_status: byStatus,
    breaker: {
      open: bool(br.open),
      open_until: epochOrNull(br.open_until),
      consecutive_failures: int(br.consecutive_failures),
      last_error: typeof br.last_error === 'string' && br.last_error ? br.last_error : null,
    },
    last_by_module: {
      vision: moduleLast(lbm.vision),
      digest: moduleLast(lbm.digest),
      director: moduleLast(lbm.director),
      clerk: moduleLast(lbm.clerk),
    },
    director: {
      dry_run: bool(dir.dry_run, true),
      interval_ms: int(dir.interval_ms, 3600_000),
      active_hours_bj: [num(hours[0], 8), num(hours[1], 24)],
      last_run_at: epochOrNull(dir.last_run_at),
      next_run_at: epochOrNull(dir.next_run_at),
      last_result: dirLast
        ? {
            ok: bool(dirLast.ok),
            status: str(dirLast.status),
            reason: typeof dirLast.reason === 'string' ? dirLast.reason : null,
            event_id: numOrNull(dirLast.event_id),
          }
        : null,
    },
    digest: {
      auto_after_bj_hour: num(dg.auto_after_bj_hour, 4),
      latest_date: isBjDate(dg.latest_date) ? dg.latest_date : null,
      last_result: dgLast
        ? {
            at: epochMs(dgLast.at),
            ok: bool(dgLast.ok),
            status: str(dgLast.status),
            reason: typeof dgLast.reason === 'string' ? dgLast.reason : null,
            date: isBjDate(dgLast.date) ? dgLast.date : null,
          }
        : null,
    },
    busy: Array.isArray(raw.busy) ? raw.busy.filter((b): b is string => typeof b === 'string') : [],
  };
}

// ---------------------------------------------------------------- digest

function normalizeHighlight(v: unknown): DigestHighlight | null {
  if (!isObj(v)) return null;
  const text = txt(v.text, 120);
  if (!text) return null;
  const time = str(v.time).trim();
  return { time: /^\d{1,2}:\d{2}$/.test(time) ? time : '', text };
}

function normalizeDiary(v: unknown): DigestDiary | null {
  if (!isObj(v)) return null;
  const id = str(v.resident_id).trim();
  const text = txt(v.text, 200);
  if (!id || !text) return null;
  return { resident_id: id, display_name: txt(v.display_name, 16) || id, text };
}

function normalizeStats(v: unknown): DigestStats {
  const o = isObj(v) ? v : {};
  const rec = (x: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (isObj(x)) for (const [k, n] of Object.entries(x)) out[k] = int(n);
    return out;
  };
  return { total: int(o.total), by_type: rec(o.by_type), speak_by_resident: rec(o.speak_by_resident) };
}

/** 接受 `Digest` 本体或 `{ ok, digest }` 外壳 */
export function normalizeWorldDigest(raw: unknown): WorldDigest | null {
  if (!isObj(raw)) return null;
  const d = isObj(raw.digest) ? raw.digest : raw;
  if (!isBjDate(d.date)) return null;
  const headline = txt(d.headline, 80);
  if (!headline) return null;
  const seen = new Set<string>();
  const diaries: DigestDiary[] = [];
  for (const x of Array.isArray(d.resident_diaries) ? d.resident_diaries : []) {
    const diary = normalizeDiary(x);
    if (diary && !seen.has(diary.resident_id)) {
      seen.add(diary.resident_id);
      diaries.push(diary);
    }
  }
  return {
    date: d.date,
    headline,
    summary: txt(d.summary, 600),
    highlights: (Array.isArray(d.highlights) ? d.highlights : [])
      .map(normalizeHighlight)
      .filter((x): x is DigestHighlight => !!x)
      .slice(0, 8),
    resident_diaries: diaries.slice(0, 4),
    tags: strList(d.tags, 6, 16),
    stats: normalizeStats(d.stats),
    event_count: int(d.event_count),
    model: str(d.model),
    log_id: numOrNull(d.log_id),
    created_at: epochMs(d.created_at),
    updated_at: epochMs(d.updated_at ?? d.created_at),
  };
}

/** `GET /api/digest?limit=` → 新→旧 */
export function normalizeDigestList(raw: unknown): WorldDigest[] {
  const list = isObj(raw) && Array.isArray(raw.digests) ? raw.digests : Array.isArray(raw) ? raw : [];
  return list.map(normalizeWorldDigest).filter((x): x is WorldDigest => !!x);
}

export function normalizeDigestRun(raw: unknown): DigestRunResult {
  const o = isObj(raw) ? raw : {};
  return { digest: normalizeWorldDigest(o.digest), cached: o.cached === true };
}

// ---------------------------------------------------------------- vision

function normalizeDetected(v: unknown): VisionDetectedItem | null {
  if (typeof v === 'string' && v) return { item_key: v, name: v };
  if (!isObj(v)) return null;
  const key = str(v.item_key).trim();
  if (!key) return null;
  return { item_key: key, name: txt(v.name, 24) || key };
}

export function normalizeVisionAnalysis(raw: unknown): VisionAnalysis {
  const o = isObj(raw) ? raw : {};
  const scene = str(o.scene) as VisionScene;
  return {
    description: txt(o.description, 240),
    scene: VISION_SCENES.includes(scene) ? scene : 'other',
    tags: strList(o.tags, 6, 12),
    mood: txt(o.mood, 12),
    detected_items: (Array.isArray(o.detected_items) ? o.detected_items : [])
      .map(normalizeDetected)
      .filter((x): x is VisionDetectedItem => !!x)
      .slice(0, 8),
  };
}

/** ingest 成功体 / recent 列表项 / WS `gemini.vision_ingested` 三者同构 */
export function normalizeVisionRecord(raw: unknown): VisionRecord | null {
  if (!isObj(raw)) return null;
  const id = numOrNull(raw.vision_id);
  if (id === null || !isObj(raw.result)) return null;
  return {
    vision_id: id,
    at: epochMs(raw.at, Date.now()),
    uploader: str(raw.uploader, 'landlord'),
    caption: txt(raw.caption, 100),
    source: str(raw.source),
    mime_type: str(raw.mime_type),
    bytes: int(raw.bytes),
    model: typeof raw.model === 'string' ? raw.model : null,
    result: normalizeVisionAnalysis(raw.result),
  };
}

export function normalizeVisionList(raw: unknown): VisionRecord[] {
  const list = isObj(raw) && Array.isArray(raw.items) ? raw.items : Array.isArray(raw) ? raw : [];
  return list.map(normalizeVisionRecord).filter((x): x is VisionRecord => !!x);
}

/** 按 vision_id 去重合并，新→旧 */
export function mergeVisionRecords(base: VisionRecord[], incoming: VisionRecord[], cap = 24): VisionRecord[] {
  const map = new Map<number, VisionRecord>();
  for (const r of [...incoming, ...base]) if (!map.has(r.vision_id)) map.set(r.vision_id, r);
  return [...map.values()].sort((a, b) => b.at - a.at || b.vision_id - a.vision_id).slice(0, cap);
}

// ---------------------------------------------------------------- director

export function normalizeDirectorEvent(raw: unknown): DirectorEvent | null {
  if (!isObj(raw)) return null;
  const id = numOrNull(raw.id);
  const kind = str(raw.kind).trim();
  if (id === null || !kind) return null;
  const status = str(raw.status).trim() || (bool(raw.dry_run) ? 'dry_run' : 'applied');
  return {
    id,
    kind,
    status,
    dry_run: typeof raw.dry_run === 'boolean' ? raw.dry_run : status === 'dry_run',
    room_id: typeof raw.room_id === 'string' && raw.room_id ? raw.room_id : null,
    text: txt(raw.text, 200),
    rationale: txt(raw.rationale, 200),
    item_key: typeof raw.item_key === 'string' && raw.item_key ? raw.item_key : null,
    item_name: typeof raw.item_name === 'string' && raw.item_name ? txt(raw.item_name, 32) : null,
    list_price: numOrNull(raw.list_price),
    sale_price: numOrNull(raw.sale_price),
    discount_pct: numOrNull(raw.discount_pct),
    duration_min: numOrNull(raw.duration_min),
    starts_at: epochMs(raw.starts_at),
    expires_at: epochMs(raw.expires_at),
    room_event_id: numOrNull(raw.room_event_id),
    created_at: epochMs(raw.created_at, Date.now()),
  };
}

export function normalizeDirectorList(raw: unknown): { dry_run: boolean | null; events: DirectorEvent[] } {
  const o = isObj(raw) ? raw : {};
  const list = Array.isArray(o.events) ? o.events : Array.isArray(raw) ? raw : [];
  return {
    dry_run: typeof o.dry_run === 'boolean' ? o.dry_run : null,
    events: list.map(normalizeDirectorEvent).filter((x): x is DirectorEvent => !!x),
  };
}

export function normalizeDirectorRun(raw: unknown): DirectorRunResult {
  const o = isObj(raw) ? raw : {};
  return { status: str(o.status, 'none'), event: normalizeDirectorEvent(o.event) };
}

/** 按 id upsert，新→旧 */
export function upsertDirectorEvent(list: DirectorEvent[], ev: DirectorEvent, cap = 50): DirectorEvent[] {
  return [ev, ...list.filter((x) => x.id !== ev.id)].sort((a, b) => b.created_at - a.created_at || b.id - a.id).slice(0, cap);
}

/**
 * 展示用状态：只有 flash_sale 有时效。applied 但已过 expires_at 的折扣前端也当作 expired
 * （后端 expireFlashSales 只在下次读取时才落库）。ambient_event 的 expires_at 等于 starts_at，没有到期一说。
 */
export function directorEffectiveStatus(ev: DirectorEvent, now = Date.now()): string {
  if (ev.kind === 'flash_sale' && ev.status === 'applied' && ev.expires_at > 0 && ev.expires_at <= now) return 'expired';
  return ev.status;
}

/** 环境旁白在顶栏胶囊里停留的时长（它本身没有时效） */
export const AMBIENT_CAPSULE_MS = 30 * 60_000;

/** 顶栏胶囊用：未过期的正式折扣，或 30 分钟内的正式环境旁白；演练事件永远不算 */
export function isDirectorEventLive(ev: DirectorEvent, now = Date.now()): boolean {
  if (ev.dry_run || ev.status !== 'applied') return false;
  if (ev.kind === 'flash_sale') return directorEffectiveStatus(ev, now) === 'applied';
  return now - ev.created_at < AMBIENT_CAPSULE_MS;
}

// ---------------------------------------------------------------- clerk / shop

export function normalizeClerkLine(raw: unknown): ClerkLine | null {
  if (!isObj(raw)) return null;
  const line = txt(raw.line, 80);
  if (!line) return null;
  return { line, tone: str(raw.tone, 'polite') };
}

export function normalizeFlashSale(raw: unknown, now = Date.now()): ShopFlashSale | null {
  if (!isObj(raw)) return null;
  const pct = numOrNull(raw.discount_pct);
  const exp = epochMs(raw.expires_at);
  if (pct === null || pct <= 0 || pct >= 100 || exp <= now) return null;
  return { discount_pct: Math.round(pct), expires_at: exp };
}

export type ShopSaleBadge = { kind: 'flash'; discount_pct: number; expires_at: number } | { kind: 'deal' } | null;

/**
 * 商店卡片的折扣角标。后端成交价是 min(每日特价, 原价 × (1 − 折扣%))，但不管谁更便宜都会挂 flash_sale：
 * 只有成交价确实是限时折扣价时才显示「限时 -N%」，每日特价更便宜时显示特价角标。
 * flash_sale 已到期但还没重新拉商品时，不显示任何角标（on_sale 可能只是折扣留下的）。
 */
export function shopSaleBadge(
  item: { price: number; today_price: number; on_sale: boolean; flash_sale: ShopFlashSale | null },
  now = Date.now(),
): ShopSaleBadge {
  const fs = item.flash_sale;
  if (fs) {
    if (fs.expires_at <= now) return null;
    const flashPrice = Math.round(item.price * (1 - fs.discount_pct / 100) * 10) / 10;
    if (Math.abs(item.today_price - flashPrice) <= 0.05) return { kind: 'flash', discount_pct: fs.discount_pct, expires_at: fs.expires_at };
    return item.today_price < item.price ? { kind: 'deal' } : null;
  }
  return item.on_sale ? { kind: 'deal' } : null;
}

/** 倒计时文本：≥1 小时 → 1时05分；否则 12:05 */
export function countdownText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}时${String(m).padStart(2, '0')}分`;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
