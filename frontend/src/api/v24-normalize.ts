/**
 * v2.4 normalizers: tolerant of missing / mistyped fields, never throw. Pure functions (unit-testable).
 */
import type { RoomEvent } from './types';
import type {
  CommentPublishPolicy,
  LibraryCategory,
  LibraryEntry,
  LibraryKnowledgeList,
  LibraryQueryHit,
  LibraryQueryResult,
  LibraryRecentLearned,
  LibrarySnapshot,
  MemeCatalog,
  MemeCatalogItem,
  MemeCatalogResident,
  MemeRef,
  MemeSummary,
  PublishMode,
  QqRequestMeta,
  QqSeasonData,
  QqSeasonResident,
  SeasonReviewResult,
} from './v24-types';
import { EXPRESSION_KEYS, type ExpressionKey } from './v24-types';

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown, d = ''): string {
  return typeof v === 'string' ? v : v === null || v === undefined ? d : String(v);
}

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : d;
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function strList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => str(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean);
  return [];
}

function countMap(v: unknown): Record<string, number> {
  const o = asObj(v);
  const out: Record<string, number> = {};
  if (!o) return out;
  for (const [k, val] of Object.entries(o)) out[k] = Math.max(0, Math.round(num(val)));
  return out;
}

/** Only http(s) URLs are ever rendered as links / opened (blocks `javascript:` and friends). */
export function safeHttpUrl(v: unknown): string | null {
  const raw = str(v).trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------------------------- memes (A)

export function normalizeMemeRef(raw: unknown): MemeRef | null {
  const o = asObj(raw);
  if (!o) return null;
  const id = str(o.id).trim();
  const url = str(o.url).trim() || (id ? `/api/memes/file/${encodeURIComponent(id)}` : '');
  if (!id && !url) return null;
  return { id: id || url, label: str(o.label, id), file: str(o.file), url };
}

/** Meme of a speak payload or of a history row (`event.metadata.meme`, metadata may be a JSON string). */
export function memeFromMetadata(metadata: unknown): MemeRef | null {
  let m: unknown = metadata;
  if (typeof m === 'string') {
    try {
      m = JSON.parse(m);
    } catch {
      return null;
    }
  }
  const o = asObj(m);
  return o ? normalizeMemeRef(o.meme) : null;
}

export function normalizeMemeSummary(raw: unknown): MemeSummary | null {
  const o = asObj(raw);
  if (!o) return null;
  return { enabled: Boolean(o.enabled), total: Math.max(0, Math.round(num(o.total))), by_resident: countMap(o.by_resident) };
}

function normalizeMemeItem(raw: unknown): MemeCatalogItem | null {
  const o = asObj(raw);
  const id = o ? str(o.id).trim() : '';
  if (!o || !id) return null;
  return {
    id,
    label: str(o.label, id),
    description: str(o.description),
    aliases: strList(o.aliases),
    pure_image_ok: o.pure_image_ok !== false,
    url: str(o.url) || `/api/memes/file/${encodeURIComponent(id)}`,
    exists: o.exists !== false,
  };
}

export function normalizeMemeCatalog(raw: unknown): MemeCatalog {
  const o = asObj(raw) ?? {};
  const residents: MemeCatalogResident[] = (Array.isArray(o.residents) ? o.residents : [])
    .map((r): MemeCatalogResident | null => {
      const ro = asObj(r);
      const rid = ro ? str(ro.resident_id).trim() : '';
      if (!ro || !rid) return null;
      const items = (Array.isArray(ro.items) ? ro.items : []).map(normalizeMemeItem).filter((x): x is MemeCatalogItem => Boolean(x));
      return { resident_id: rid, display_name: str(ro.display_name, rid), count: Math.max(items.length, Math.round(num(ro.count))), items };
    })
    .filter((x): x is MemeCatalogResident => Boolean(x));
  return {
    enabled: Boolean(o.enabled),
    total: Math.max(0, Math.round(num(o.total))),
    by_resident: countMap(o.by_resident),
    residents,
  };
}

export function normalizeExpression(v: unknown): ExpressionKey | null {
  const s = str(v).trim().toLowerCase();
  return (EXPRESSION_KEYS as readonly string[]).includes(s) ? (s as ExpressionKey) : null;
}

// --------------------------------------------------------------------------------------- library (B)

function normalizeCategories(raw: unknown): Record<string, LibraryCategory> {
  const o = asObj(raw);
  const out: Record<string, LibraryCategory> = {};
  if (!o) return out;
  for (const [key, val] of Object.entries(o)) {
    const c = asObj(val);
    out[key] = { id: str(c?.id, key), label: str(c?.label, key), icon: str(c?.icon) };
  }
  return out;
}

export function normalizeLibraryEntry(raw: unknown): LibraryEntry | null {
  const o = asObj(raw);
  const id = o ? str(o.entry_id ?? o.id).trim() : '';
  if (!o || !id) return null;
  return {
    entry_id: id,
    category: str(o.category, 'custom'),
    category_label: str(o.category_label, str(o.category, 'custom')),
    title: str(o.title),
    keywords: strList(o.keywords),
    summary: str(o.summary),
    chat_tips: str(o.chat_tips),
    source: str(o.source, 'landlord'),
    added_by: str(o.added_by),
    hits: Math.max(0, Math.round(num(o.hits))),
    last_hit_at: numOrNull(o.last_hit_at),
    created_at: numOrNull(o.created_at),
    updated_at: numOrNull(o.updated_at),
  };
}

export function normalizeLibrarySnapshot(raw: unknown): LibrarySnapshot | null {
  const o = asObj(raw);
  if (!o) return null;
  const recent: LibraryRecentLearned[] = (Array.isArray(o.recent_learned) ? o.recent_learned : [])
    .map((r): LibraryRecentLearned | null => {
      const ro = asObj(r);
      const id = ro ? str(ro.entry_id).trim() : '';
      if (!ro || !id) return null;
      return {
        entry_id: id,
        category: str(ro.category),
        category_label: str(ro.category_label, str(ro.category)),
        title: str(ro.title),
        source: str(ro.source),
        added_by: str(ro.added_by),
        hits: Math.max(0, Math.round(num(ro.hits))),
        updated_at: numOrNull(ro.updated_at),
      };
    })
    .filter((x): x is LibraryRecentLearned => Boolean(x));
  return {
    categories: normalizeCategories(o.categories),
    total: Math.max(0, Math.round(num(o.total))),
    meme_lexicon_count: Math.max(0, Math.round(num(o.meme_lexicon_count))),
    by_category: countMap(o.by_category),
    by_source: countMap(o.by_source),
    recent_learned: recent,
  };
}

export function normalizeLibraryList(raw: unknown): LibraryKnowledgeList {
  const o = asObj(raw) ?? {};
  const entries = (Array.isArray(o.entries) ? o.entries : []).map(normalizeLibraryEntry).filter((x): x is LibraryEntry => Boolean(x));
  const st = asObj(o.stats);
  return {
    categories: normalizeCategories(o.categories),
    stats: st
      ? { ...st, total: Math.max(0, Math.round(num(st.total))), by_category: countMap(st.by_category), by_source: countMap(st.by_source) }
      : null,
    entries,
  };
}

export function normalizeLibraryQueryResult(raw: unknown): LibraryQueryResult {
  const o = asObj(raw) ?? {};
  const hits: LibraryQueryHit[] = (Array.isArray(o.hits) ? o.hits : [])
    .map((h): LibraryQueryHit | null => {
      const ho = asObj(h);
      if (!ho) return null;
      const sources = (Array.isArray(ho.sources) ? ho.sources : [])
        .map((s) => {
          if (typeof s === 'string') {
            const url = safeHttpUrl(s);
            return url ? { url } : null;
          }
          const so = asObj(s);
          const url = so ? safeHttpUrl(so.url ?? so.link) : null;
          return url ? { title: so ? str(so.title ?? so.name) || undefined : undefined, url } : null;
        })
        .filter((x): x is { title?: string; url: string } => Boolean(x));
      return { entry_id: str(ho.entry_id), title: str(ho.title), summary: str(ho.summary), source: str(ho.source), sources };
    })
    .filter((x): x is LibraryQueryHit => Boolean(x));
  return {
    ok: o.ok !== false,
    query: str(o.query),
    carryingPhone: Boolean(o.carryingPhone),
    movedToLibrary: Boolean(o.movedToLibrary),
    usedOnline: Boolean(o.usedOnline),
    freshness: str(o.freshness),
    onlineReason: o.onlineReason ? str(o.onlineReason) : null,
    archivedEntry: normalizeLibraryEntry(o.archivedEntry),
    hits,
    contextBlock: str(o.contextBlock),
  };
}

/** Upsert / delete one entry in a list (WS `library_knowledge_updated`). Pure. */
export function applyLibraryUpdate(
  entries: LibraryEntry[],
  payload: Record<string, unknown>,
): { entries: LibraryEntry[]; action: 'added' | 'updated' | 'deleted' | null } {
  const action = str(payload.action) as 'added' | 'updated' | 'deleted';
  if (action === 'deleted') {
    const id = str(payload.entry_id ?? asObj(payload.entry)?.entry_id);
    if (!id) return { entries, action: null };
    return { entries: entries.filter((e) => e.entry_id !== id), action };
  }
  const entry = normalizeLibraryEntry(payload.entry);
  if (!entry || (action !== 'added' && action !== 'updated')) return { entries, action: null };
  const idx = entries.findIndex((e) => e.entry_id === entry.entry_id);
  if (idx >= 0) {
    const next = entries.slice();
    next[idx] = entry;
    return { entries: next, action };
  }
  return { entries: [entry, ...entries], action };
}

// -------------------------------------------------------------------------------- publish policy (C)

export function normalizePublishPolicy(raw: unknown): CommentPublishPolicy | null {
  const o = asObj(raw);
  if (!o) return null;
  const publish = Boolean(o.publish_enabled);
  return {
    publish_enabled: publish,
    // Backend forces auto off when publishing is off
    auto_comment_enabled: publish && Boolean(o.auto_comment_enabled),
    tieba_enabled: o.tieba_enabled !== false,
    douyin_enabled: o.douyin_enabled !== false,
    max_per_hour: Math.min(6, Math.max(1, Math.round(num(o.max_per_hour, 2)))),
    max_per_day: Math.min(24, Math.max(1, Math.round(num(o.max_per_day, 8)))),
    updated_at: numOrNull(o.updated_at),
  };
}

export function publishModeOf(p: { publish_enabled?: boolean; auto_comment_enabled?: boolean } | null | undefined): PublishMode {
  if (!p || !p.publish_enabled) return 'off';
  return p.auto_comment_enabled ? 'auto' : 'approval';
}

export function policyForMode(mode: PublishMode): { publish_enabled: boolean; auto_comment_enabled: boolean } {
  if (mode === 'off') return { publish_enabled: false, auto_comment_enabled: false };
  return { publish_enabled: true, auto_comment_enabled: mode === 'auto' };
}

/** Chinese copy for the business status codes of `POST /api/drafts/:id/publish` and `/review?publish_now`. */
export function publishErrorMessage(status: number, reason: string): string {
  const key = reason.trim();
  const table: Record<string, string> = {
    publish_disabled: '发评论总开关未开启',
    platform_publish_disabled: '该平台的发评论开关未开启',
    feed_blocked: '该平台近期触发了安全验证 / 风控，正在冷却中（不会自动重试）',
    comment_hour_limit: '已达到每小时发评论上限',
    comment_day_limit: '已达到每日发评论上限',
    browser_unavailable: '本机浏览器未就绪',
    target_not_a_thread: '目标不是具体的贴吧帖子',
    target_not_a_video: '目标不是具体的抖音视频',
    need_login: '浏览器尚未登录该平台',
    need_login_or_layout_changed: '浏览器未登录或页面已改版',
  };
  if (table[key]) return table[key];
  for (const [code, msg] of Object.entries(table)) if (key.includes(code)) return msg;
  if (status === 403) return '没有发评论权限';
  if (status === 429) return '触发频率限制或风控冷却';
  if (status === 503) return '本机浏览器未就绪';
  return key ? `发布失败：${key.slice(0, 80)}` : `发布失败（HTTP ${status}）`;
}

// ------------------------------------------------------------------------------------ QQ request (D)

/** `target_ref` of a `qq_request` draft is a JSON string: parse defensively (also accepts an object). */
export function parseQqRequestMeta(raw: unknown): QqRequestMeta | null {
  let v: unknown = raw;
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return null;
    try {
      v = JSON.parse(t);
    } catch {
      return null;
    }
  }
  const o = asObj(v);
  if (!o) return null;
  const type = str(o.requestType ?? o.request_type).toLowerCase();
  if (type !== 'friend' && type !== 'group') return null;
  const opt = (k: string, k2: string): string | undefined => {
    const s = str(o[k] ?? o[k2]).trim();
    return s ? s : undefined;
  };
  return {
    requestType: type,
    subType: opt('subType', 'sub_type'),
    groupId: opt('groupId', 'group_id'),
    groupName: opt('groupName', 'group_name'),
    userId: opt('userId', 'user_id'),
    flag: str(o.flag),
  };
}

// ------------------------------------------------------------------------- room_event_updated (D)

/**
 * Replace-by-id merge of an async vision result into an event list. The matching row keeps its position and
 * identity, only `content` / `metadata` change. An unknown id is ignored (never appended: the snapshot or the
 * original `room_event` owns insertion), so a late update can never create a duplicate.
 */
export function mergeRoomEventUpdate(events: RoomEvent[], payload: Record<string, unknown>): { events: RoomEvent[]; changed: boolean } {
  const rawId = payload.id;
  if (rawId === undefined || rawId === null || rawId === '') return { events, changed: false };
  const idx = events.findIndex((e) => String(e.id) === String(rawId));
  if (idx < 0) return { events, changed: false };
  const prev = events[idx];
  let prevMeta: Record<string, unknown> = {};
  if (typeof prev.metadata_json === 'string') {
    try {
      prevMeta = asObj(JSON.parse(prev.metadata_json)) ?? {};
    } catch {
      prevMeta = {};
    }
  } else if (prev.metadata_json) prevMeta = prev.metadata_json;
  const nextMeta = asObj(payload.metadata);
  const merged: RoomEvent = {
    ...prev,
    content: typeof payload.content === 'string' ? payload.content : prev.content,
    metadata_json: nextMeta ? { ...prevMeta, ...nextMeta } : prev.metadata_json,
  };
  const next = events.slice();
  next[idx] = merged;
  return { events: next, changed: true };
}

/** Vision summary tag of an event (`metadata.visionSummary`), for the "识图" chip. */
export function visionSummaryOf(ev: Pick<RoomEvent, 'metadata_json' | 'content'>): string | null {
  let m: unknown = ev.metadata_json;
  if (typeof m === 'string') {
    try {
      m = JSON.parse(m);
    } catch {
      m = null;
    }
  }
  const o = asObj(m);
  const fromMeta = o ? str(o.visionSummary).trim() : '';
  if (fromMeta) return fromMeta;
  const match = /\[图片\|([^\]]+)\]/.exec(ev.content || '');
  return match ? match[1].trim() : null;
}

// -------------------------------------------------------------------------------- season / QQ (I)

export function normalizeQqSeason(raw: unknown): QqSeasonData {
  const o = asObj(raw) ?? {};
  const list = Array.isArray(o.residents) ? o.residents : Array.isArray(o.ranking) ? o.ranking : Array.isArray(o.board) ? o.board : [];
  const residents: QqSeasonResident[] = list
    .map((r, i): QqSeasonResident | null => {
      const ro = asObj(r);
      const id = ro ? str(ro.resident_id ?? ro.residentId).trim() : '';
      if (!ro || !id) return null;
      return {
        ...ro,
        resident_id: id,
        name: str(ro.name ?? ro.display_name, id),
        score: numOrNull(ro.score ?? ro.points),
        rank: numOrNull(ro.rank) ?? i + 1,
        opted_out: Boolean(ro.optedOut ?? ro.opted_out),
      };
    })
    .filter((x): x is QqSeasonResident => Boolean(x));
  const payout = asObj(o.payout);
  return {
    enabled: o.enabled !== false,
    payout: numOrNull(o.payout) ?? (payout ? numOrNull(payout.amount ?? payout.total) : null),
    residents,
    raw: o,
  };
}

export function normalizeSeasonReviewResult(raw: unknown): SeasonReviewResult {
  const o = asObj(raw) ?? {};
  const date = str(o.report_date ?? o.reportDate ?? asObj(o.report)?.report_date).trim();
  return {
    ok: o.ok !== false,
    report_date: date || null,
    message: str(o.message ?? o.reason ?? (o.skipped ? '本日报告已存在，已跳过' : '')),
    raw: o,
  };
}
