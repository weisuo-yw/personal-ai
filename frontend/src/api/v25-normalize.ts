import { safeHttpUrl } from './v24-normalize';
import type {
  CorpusBar,
  CorpusBoard,
  CorpusDigest,
  CorpusPhrase,
  CorpusPlatform,
  CorpusResidentFeatures,
  CorpusResidentStyle,
  CorpusRunCollected,
  CorpusRunResult,
  CorpusRunUnderstood,
  CorpusSharedStyle,
  CorpusStats,
  CorpusStyle,
  CorpusTerm,
  CorpusTermUsage,
} from './v25-types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const num = (v: unknown, d = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};
const strList = (v: unknown, max = 40): string[] =>
  Array.isArray(v) ? v.map((x) => str(x).trim()).filter(Boolean).slice(0, max) : [];

// ---------------------------------------------------------------------------
// Privacy: the backend already de-identifies content; this is a last line of defence on the display side.
// ---------------------------------------------------------------------------

/** Mask mainland phone numbers and "QQ: 12345" style contact ids. Plain numbers (years, scores) are kept. */
export function scrubPrivate(text: string): string {
  return text
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '***')
    .replace(/((?:QQ|qq|Qq|扣扣|企鹅|加群|群号|微信|vx|VX|wx)[\s:：=号是为]*)\d{5,12}/g, '$1***');
}
const txt = (v: unknown, max = 400): string => scrubPrivate(str(v)).trim().slice(0, max);

// ---------------------------------------------------------------------------
// K. quota "unlimited until"
// ---------------------------------------------------------------------------

/** ms epoch, accepting seconds / numeric strings / ISO strings. `null` = not set. */
export function normalizeQuotaUntil(v: unknown): number | null {
  if (v === null || v === undefined || v === '' || v === false) return null;
  let n = typeof v === 'number' ? v : NaN;
  if (typeof v === 'string') {
    const t = v.trim();
    n = /^\d+(\.\d+)?$/.test(t) ? Number(t) : Date.parse(t);
  }
  if (!Number.isFinite(n) || n <= 0) return null;
  // 10-digit values are epoch seconds
  return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
}

/**
 * Find `quotaUnlimitedUntil` in a snapshot / `cognition_status` payload.
 * `present` tells "the backend said something" (so an explicit null clears the banner)
 * from "this payload does not carry the field" (leave state alone).
 */
export function extractQuotaUnlimitedUntil(raw: unknown): { present: boolean; value: number | null } {
  if (!isObj(raw)) return { present: false, value: null };
  const keys = ['quotaUnlimitedUntil', 'quota_unlimited_until'];
  const holders: unknown[] = [raw, raw.cognition_stats, raw.stats, raw.cognition, raw.payload];
  for (const h of holders) {
    if (!isObj(h)) continue;
    for (const k of keys) {
      if (k in h) return { present: true, value: normalizeQuotaUntil(h[k]) };
    }
  }
  return { present: false, value: null };
}

export function quotaUnlimitedActive(until: number | null | undefined, now = Date.now()): boolean {
  return typeof until === 'number' && until > now;
}

const BJ_FMT = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
export function formatBeijing(ms: number): string {
  return BJ_FMT.format(new Date(ms)).replace(/\s+/g, ' ');
}

export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 60_000));
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  if (d > 0) return `${d}天${h}小时`;
  if (h > 0) return `${h}小时${m}分`;
  return `${Math.max(1, m)}分钟`;
}

export interface QuotaBanner {
  untilText: string;
  leftText: string;
  /** warn = under 24h left */
  tone: 'info' | 'warn';
}

/** `null` when there is nothing to show (not set, or already expired: never show a stale banner). */
export function quotaBannerOf(until: number | null | undefined, now = Date.now()): QuotaBanner | null {
  if (!quotaUnlimitedActive(until, now)) return null;
  const left = (until as number) - now;
  return { untilText: formatBeijing(until as number), leftText: formatRemaining(left), tone: left < 24 * 3600_000 ? 'warn' : 'info' };
}

const SKIP_REASON_TEXT: Record<string, string> = {
  unlimited_fuse_reached: '今日熔断线已到，已自动停止',
};
/** Chinese copy for a resident skip reason, or null when it is not one we know. */
export function skipReasonText(reason: unknown): string | null {
  return SKIP_REASON_TEXT[str(reason)] ?? null;
}

// ---------------------------------------------------------------------------
// J. corpus
// ---------------------------------------------------------------------------

const platformOf = (v: unknown): CorpusPlatform => (v === 'douyin' ? 'douyin' : 'tieba');
const platformsOf = (v: unknown): CorpusPlatform[] => {
  // already an array on the wire; tolerate a JSON string anyway
  let list: unknown = v;
  if (typeof v === 'string') {
    try {
      list = JSON.parse(v);
    } catch {
      list = [];
    }
  }
  return Array.isArray(list) ? [...new Set(list.map(platformOf))] : [];
};

function normalizeStats(v: unknown): CorpusStats {
  const o = isObj(v) ? v : {};
  return { raw: num(o.raw), understood: num(o.understood), skipped: num(o.skipped), failed: num(o.failed) };
}

function normalizePhrases(v: unknown): CorpusPhrase[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter(isObj)
    .map((p) => ({ scene: txt(p.scene, 40), pattern: txt(p.pattern, 80), ...(p.n !== undefined ? { n: num(p.n) } : {}) }))
    .filter((p) => p.pattern)
    .slice(0, 12);
}

export function normalizeDigest(v: unknown): CorpusDigest | null {
  if (!isObj(v)) return null;
  const id = str(v.id);
  const title = txt(v.title, 160);
  if (!id && !title) return null;
  return {
    id: id || title,
    platform: platformOf(v.platform),
    community: txt(v.community, 40),
    title,
    url: safeHttpUrl(v.url) ?? '',
    topic: txt(v.topic, 80),
    summary: txt(v.summary, 600),
    key_points: strList(v.key_points, 8).map((s) => scrubPrivate(s).slice(0, 120)),
    mood: txt(v.mood, 40),
    background: txt(v.background, 300),
    at: num(v.at),
  };
}

const USAGES: CorpusTermUsage[] = ['candidate', 'can_use', 'understand_only'];
/** An unknown usage is treated as the safest one: "observing" (never "can use"). */
export function normalizeTermUsage(v: unknown): CorpusTermUsage {
  return USAGES.includes(v as CorpusTermUsage) ? (v as CorpusTermUsage) : 'candidate';
}

export function normalizeTerm(v: unknown): CorpusTerm | null {
  if (!isObj(v)) return null;
  const term = txt(v.term, 40);
  if (!term) return null;
  return {
    term,
    meaning: txt(v.meaning, 200),
    vibe: txt(v.vibe, 60),
    usage: normalizeTermUsage(v.usage),
    source_count: num(v.source_count),
    occurrences: num(v.occurrences),
    platforms: platformsOf(v.platforms),
    last_seen: num(v.last_seen),
  };
}

export function normalizeSharedStyle(v: unknown): CorpusSharedStyle | null {
  if (!isObj(v)) return null;
  const key = str(v.key);
  if (!key) return null;
  return {
    key,
    samples: num(v.samples),
    avg_len: num(v.avg_len),
    short_ratio: Math.min(1, Math.max(0, num(v.short_ratio))),
    particles: strList(v.particles, 16),
    registers: strList(v.registers, 8),
    phrases: normalizePhrases(v.phrases),
  };
}

export function normalizeBar(v: unknown): CorpusBar | null {
  if (!isObj(v)) return null;
  const name = str(v.name).trim();
  if (!name) return null;
  return {
    name,
    score: num(v.score),
    from: strList(v.from, 8),
    valid: v.valid === true ? true : v.valid === false ? false : null,
    checked_at: num(v.checked_at),
    last_collect_at: num(v.last_collect_at),
    seen: num(v.seen),
  };
}

const list = <T>(v: unknown, fn: (x: unknown) => T | null): T[] =>
  Array.isArray(v) ? v.map(fn).filter((x): x is T => x !== null) : [];

export function normalizeCorpusBoard(raw: unknown): CorpusBoard | null {
  if (!isObj(raw)) return null;
  return {
    enabled: raw.enabled !== false,
    use_active: raw.use_active === true,
    use_after: num(raw.use_after),
    generated_at: num(raw.generated_at),
    stats: normalizeStats(raw.stats),
    digests: list(raw.digests, normalizeDigest),
    terms: list(raw.terms, normalizeTerm).slice(0, 60),
    styles: list(raw.styles, normalizeSharedStyle),
    bars: list(raw.bars, normalizeBar),
    spend_today_usd: num(raw.spend_today_usd),
  };
}

function normalizeFeatures(v: unknown): CorpusResidentFeatures | null {
  if (!isObj(v)) return null;
  const len = Array.isArray(v.len) ? v.len : [];
  return {
    len: [num(len[0]), num(len[1])],
    particles: strList(v.particles, 12),
    short_ratio: Math.min(1, Math.max(0, num(v.short_ratio))),
    phrases: normalizePhrases(v.phrases).slice(0, 4),
    note: txt(v.note, 200),
    day: str(v.day),
  };
}

export function normalizeCorpusStyle(raw: unknown): CorpusStyle | null {
  if (!isObj(raw)) return null;
  const residents: CorpusResidentStyle[] = list(raw.residents, (r) => {
    if (!isObj(r)) return null;
    const id = str(r.resident_id);
    if (!id) return null;
    return { resident_id: id, lines: strList(r.lines, 3).map((s) => scrubPrivate(s).slice(0, 200)), features: normalizeFeatures(r.features) };
  });
  return { use_active: raw.use_active === true, residents };
}

/** The effective phase: the server flag OR the local clock having passed `use_after` (no refresh needed). */
export function corpusPhase(
  board: Pick<CorpusBoard, 'use_active' | 'use_after'>,
  now = Date.now(),
): { active: boolean; leftMs: number } {
  const passed = board.use_after > 0 && now >= board.use_after;
  return { active: board.use_active || passed, leftMs: board.use_after > now ? board.use_after - now : 0 };
}

export const TERM_USAGE_META: Record<CorpusTermUsage, { label: string; tone: 'ok' | 'wait' | 'mute'; hint: string }> = {
  can_use: { label: '可使用', tone: 'ok', hint: '已在 2 个以上不同内容中出现并有释义，自动晋升，无人工审核' },
  candidate: { label: '观察中', tone: 'wait', hint: '还没满足晋升条件，只用来听懂' },
  understand_only: { label: '仅听懂', tone: 'mute', hint: '攻击 / 低俗类，永远不会晋升，不会说出口' },
};

/** Chinese copy for every `RunResult` key. Unknown keys fall back to a generic line (never the raw English key). */
const COLLECT_SKIPPED: Record<string, string> = {
  disabled: '语料采集总开关未开启',
  busy: '上一个采集周期还在进行',
  interval: '距离上次采集太近，稍后再试',
  browser_unavailable: '本机浏览器未就绪',
  blocked: '触发安全验证，冷却中（约 30 分钟），不会重试',
  daily_cap: '今日抓取次数已达上限',
  no_bar: '暂无可用的吧',
  bar_invalid: '该吧抓不到帖子',
  nothing_new: '暂无新内容',
};
const COLLECT_ERROR: Record<string, string> = {
  need_login: '浏览器登录已过期，请房东在本机执行 npm run browser:login',
  empty_thread: '该帖没有可读内容',
  bad_thread_id: '帖子编号无效，已跳过',
};
const SKIP_REASON: Record<string, string> = {
  adult: '已自动跳过：低俗',
  spam: '已自动跳过：垃圾帖',
  too_short: '已自动跳过：内容过短',
};
const UNDERSTAND_REASON: Record<string, string> = {
  no_backend: '暂无可用的理解模型（预算用完或额度吃紧），内容已排队',
};

export function normalizeCorpusRun(raw: unknown): CorpusRunResult {
  const o = isObj(raw) ? raw : {};
  let collected: CorpusRunCollected | null = null;
  if (isObj(o.collected)) {
    const c = o.collected;
    const saved = isObj(c.saved)
      ? {
          status: (c.saved.status === 'skipped' ? 'skipped' : 'raw') as 'raw' | 'skipped',
          ...(c.saved.chars !== undefined ? { chars: num(c.saved.chars) } : {}),
          ...(c.saved.skipReason !== undefined ? { skipReason: str(c.saved.skipReason) } : {}),
        }
      : undefined;
    collected = {
      ...(c.platform !== undefined ? { platform: platformOf(c.platform) } : {}),
      ...(c.bar !== undefined ? { bar: str(c.bar).slice(0, 40) } : {}),
      ...(saved ? { saved } : {}),
      ...(c.blocked ? { blocked: true } : {}),
      ...(c.error !== undefined ? { error: str(c.error) } : {}),
      ...(c.skipped !== undefined ? { skipped: str(c.skipped) } : {}),
    };
  }
  const understood: CorpusRunUnderstood[] = list(o.understood, (u) => {
    if (!isObj(u)) return null;
    return {
      id: str(u.id),
      ok: u.ok === true,
      ...(u.status === 'understood' || u.status === 'skipped' ? { status: u.status } : {}),
      ...(u.reason !== undefined ? { reason: str(u.reason) } : {}),
      ...(u.by !== undefined ? { by: str(u.by) } : {}),
      ...(u.terms !== undefined ? { terms: num(u.terms) } : {}),
    };
  });
  return { ok: o.ok !== false, collected, understood, purged: num(o.purged) };
}

/** One-line-per-fact Chinese summary of a manual run (never contains post content). */
export function describeCorpusRun(res: CorpusRunResult): string[] {
  const out: string[] = [];
  const c = res.collected;
  if (c) {
    const where = c.platform ? `${c.platform === 'douyin' ? '抖音' : '贴吧'}${c.bar ? `「${c.bar}」` : ''}` : '';
    if (c.blocked) out.push(COLLECT_SKIPPED.blocked);
    else if (c.skipped) out.push(COLLECT_SKIPPED[c.skipped] ?? '本次未采集');
    else if (c.error) out.push(COLLECT_ERROR[c.error] ?? '采集失败，已跳过');
    else if (c.saved) {
      if (c.saved.status === 'skipped') out.push(`${where}${SKIP_REASON[c.saved.skipReason ?? ''] ?? '已自动跳过'}`);
      else out.push(`${where}已采集 1 篇${c.saved.chars ? `（${c.saved.chars} 字）` : ''}`);
    }
  } else {
    out.push('本次没有采集新内容');
  }
  const okCount = res.understood.filter((u) => u.ok && u.status !== 'skipped').length;
  const skipCount = res.understood.filter((u) => u.status === 'skipped').length;
  if (okCount) out.push(`已理解 ${okCount} 篇`);
  if (skipCount) out.push(`理解阶段跳过 ${skipCount} 篇`);
  const reasons = new Set<string>();
  for (const u of res.understood) {
    if (!u.ok && u.reason) reasons.add(UNDERSTAND_REASON[u.reason] ?? '理解失败，稍后会重试');
  }
  out.push(...reasons);
  if (res.purged) out.push(`清理了 ${res.purged} 条过期内容`);
  return out;
}

/** HTTP-level failure -> copy. 404 means "the backend has not been restarted onto v2.5 yet". */
export function corpusHttpMessage(status: number): string {
  if (status === 404) return '后端尚未启用语料库（需要重启到 v2.5）';
  if (status === 401 || status === 403) return '没有权限访问语料库，请检查访问 Token';
  if (status === 0) return '无法连接后端';
  return `语料库请求失败（HTTP ${status}）`;
}

/**
 * C': opening the publish door needs a second confirmation (off -> approval/auto, approval -> auto).
 * Closing it (any move towards "off", or auto -> approval) never asks. Returns the confirm text, or null.
 */
export function publishConfirmText(from: 'off' | 'approval' | 'auto', to: 'off' | 'approval' | 'auto'): string | null {
  const rank = { off: 0, approval: 1, auto: 2 } as const;
  if (rank[to] <= rank[from]) return null;
  if (to === 'auto') {
    return '开启「AI 自主直发」：居民会不经审批，直接用已登录的贴吧 / 抖音账号发评论。评论将用已登录的贴吧/抖音账号发出，不可撤回。确定开启？';
  }
  return '开启评论发布：批准后的评论将用已登录的贴吧/抖音账号发出，不可撤回。确定开启？';
}

/** Bar source tags -> Chinese. Unknown tags are shown as-is (they are short backend labels, never post content). */
export const BAR_SOURCE_LABEL: Record<string, string> = {
  library_hits: '图书馆命中',
  douyin_tag: '抖音话题',
  tieba_hot: '贴吧热门',
  seed: '种子',
  corpus_feedback: '语料反馈',
  resident_reads: '居民在看',
};
