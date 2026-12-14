import type { ResidentId } from './types';

/**
 * v2.7 Gemini 异步旁路（Sidecar）契约。
 * 字段名与后端 `src/gemini/*.mjs` + `docs/FRONTEND-CONTRACT-PROMPT-v2.7-gemini-sidecar.md` 逐字一致；
 * 所有字段在线上都可能缺失，`v27-normalize.ts` 负责兜底。
 */

export type GeminiModule = 'vision' | 'digest' | 'director' | 'clerk';
/** 'unknown' 未拉取；'ready' 已启用；'disabled' 接口在但旁路未启用（无 key / SDK 不可用）；'missing' 404 或旁路未加载（后端未重启） */
export type GeminiAvailability = 'unknown' | 'ready' | 'disabled' | 'missing';

// ---------------------------------------------------------------- status

export interface GeminiBreaker {
  open: boolean;
  open_until: number | null;
  consecutive_failures: number;
  last_error: string | null;
}

export interface GeminiModuleLast {
  status: string;
  reason: string | null;
  at: number;
}

export interface GeminiDirectorState {
  /** true = 演练模式：导演事件只记表，世界里不发生 */
  dry_run: boolean;
  interval_ms: number;
  active_hours_bj: [number, number];
  last_run_at: number | null;
  next_run_at: number | null;
  last_result: { ok: boolean; status: string; reason: string | null; event_id: number | null } | null;
}

export interface GeminiDigestState {
  auto_after_bj_hour: number;
  latest_date: string | null;
  last_result: { at: number; ok: boolean; status: string; reason: string | null; date: string | null } | null;
}

export interface GeminiStatus {
  enabled: boolean;
  disabled_reason: string | null;
  key_source: string | null;
  models: { fast: string; batch: string; clerk: string };
  timeout_ms: number;
  /** 北京日期 YYYY-MM-DD */
  day: string;
  daily_cap: number;
  used_today: number;
  remaining_today: number;
  today_by_status: Record<string, number>;
  breaker: GeminiBreaker;
  last_by_module: Record<GeminiModule, GeminiModuleLast | null>;
  director: GeminiDirectorState;
  digest: GeminiDigestState;
  /** 正在跑的任务：'digest' | 'director' | 'clerk' */
  busy: string[];
}

// ---------------------------------------------------------------- digest

export interface DigestHighlight {
  /** HH:MM */
  time: string;
  text: string;
}

export interface DigestDiary {
  resident_id: ResidentId | string;
  display_name: string;
  text: string;
}

export interface DigestStats {
  total: number;
  by_type: Record<string, number>;
  speak_by_resident: Record<string, number>;
}

export interface WorldDigest {
  /** 北京日期 YYYY-MM-DD */
  date: string;
  headline: string;
  summary: string;
  highlights: DigestHighlight[];
  resident_diaries: DigestDiary[];
  tags: string[];
  stats: DigestStats;
  event_count: number;
  model: string;
  log_id: number | null;
  created_at: number;
  updated_at: number;
}

export interface DigestRunResult {
  digest: WorldDigest | null;
  /** true = 已有日报且没 force，后端直接返回了缓存 */
  cached: boolean;
}

// ---------------------------------------------------------------- vision

export type VisionScene = 'room' | 'food' | 'pet' | 'outdoor' | 'screenshot' | 'object' | 'person' | 'other';
export type VisionMime = 'image/png' | 'image/jpeg' | 'image/webp';
export type VisionUploader = 'landlord' | ResidentId;

export interface VisionIngestRequest {
  /** 纯 base64，或 data:image/...;base64,... */
  image_base64: string;
  mime_type: VisionMime;
  uploader?: VisionUploader;
  /** ≤100 字 */
  caption?: string;
  /** 小写字母+下划线，≤24 */
  source?: string;
}

export interface VisionDetectedItem {
  item_key: string;
  name: string;
}

export interface VisionAnalysis {
  description: string;
  scene: VisionScene;
  tags: string[];
  /** 画面氛围的一个中文词（自由文本） */
  mood: string;
  detected_items: VisionDetectedItem[];
}

export interface VisionRecord {
  vision_id: number;
  at: number;
  uploader: string;
  caption: string;
  source: string;
  mime_type: string;
  bytes: number;
  model: string | null;
  result: VisionAnalysis;
}

// ---------------------------------------------------------------- director

export type DirectorKind = 'ambient_event' | 'flash_sale';
export type DirectorStatus = 'dry_run' | 'applied' | 'expired';

export interface DirectorEvent {
  id: number;
  kind: DirectorKind | string;
  status: DirectorStatus | string;
  dry_run: boolean;
  /** ambient_event 才有 */
  room_id: string | null;
  /** 环境描写 或 超市广播 */
  text: string;
  rationale: string;
  /** flash_sale 才有 */
  item_key: string | null;
  item_name: string | null;
  list_price: number | null;
  sale_price: number | null;
  discount_pct: number | null;
  duration_min: number | null;
  starts_at: number;
  expires_at: number;
  /** 真正写进世界时对应的 room_events.id */
  room_event_id: number | null;
  created_at: number;
}

export interface DirectorRunResult {
  /** 'none' = 导演决定这次什么都不做（常态） */
  status: 'none' | DirectorStatus | string;
  event: DirectorEvent | null;
}

// ---------------------------------------------------------------- clerk

export type ClerkTone = 'warm' | 'brisk' | 'playful' | 'polite';

export interface ClerkPreviewRequest {
  /** ≤20 */
  venue?: string;
  /** ≤12 */
  resident_name?: string;
  /** ≤60 */
  topic?: string;
}

export interface ClerkLine {
  line: string;
  tone: ClerkTone | string;
}

// ---------------------------------------------------------------- shop / failures / capture

/** `shop.catalog[].flash_sale`：同一时间最多 1 件，到期后字段消失 */
export interface ShopFlashSale {
  discount_pct: number;
  expires_at: number;
}

export type SidecarFailureStatus =
  | 'rejected'
  | 'filtered'
  | 'error'
  | 'timeout'
  | 'skipped'
  | 'not_found'
  | 'unauthorized'
  | 'missing'
  | 'network';

/** 任一旁路接口失败后的统一形状；`message` 一定是中文，不会透出英文 reason key */
export interface SidecarFailure {
  http: number;
  status: SidecarFailureStatus;
  reason: string | null;
  message: string;
}

export type SidecarOutcome<T> = { ok: true; data: T } | { ok: false; error: SidecarFailure };

export interface SceneCaptureFrame {
  base64: string;
  dataUrl: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
}
