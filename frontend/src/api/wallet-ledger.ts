// 居民钱包流水：GET /api/wallets/ledger 的类型、归一化与展示助手。
// 后端在 SQLite 上用触发器自动记下每一笔 residents.wallet 变化（原因来自业务函数名映射的中文标签），
// 第一次启用时给每人记一行「开始记账时的余额」，之前的历史没有。

export interface WalletLedgerEntry {
  id: number;
  resident_id: string;
  display_name: string;
  /** 这一笔的变化（正 = 进账，负 = 花出去；开账行为 0） */
  delta: number;
  /** 这一笔之后的余额 */
  balance_after: number;
  /** 中文原因：点外卖 / 商店购物 / 打工工资 / 室友转账 …… */
  reason: string;
  /** 后端业务函数名（排查用，可能为空） */
  source: string | null;
  /** 最外层入口（executeResidentAction / tick 等，可能为空） */
  via: string | null;
  /** 开始记账时的余额行 */
  opening: boolean;
  /** 就近挂上的房间事件原文，如「花 ¥22.4 买下了「多肉小盆栽」」 */
  detail: string | null;
  created_at: number;
}

export interface WalletLedgerResidentSummary {
  resident_id: string;
  display_name: string;
  wallet: number;
  /** 今天（北京时间）进账合计，>= 0 */
  today_in: number;
  /** 今天（北京时间）支出合计，<= 0 */
  today_out: number;
  /** 不含开账行的笔数 */
  entry_count: number;
}

export interface WalletLedgerPage {
  residents: WalletLedgerResidentSummary[];
  entries: WalletLedgerEntry[];
  has_more: boolean;
  /** 下一页的游标（本页最后一条的 id）；没有下一页时为 null */
  next_before: number | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const r1 = (n: number) => Math.round(n * 10) / 10;

export function normalizeWalletLedgerEntry(raw: unknown): WalletLedgerEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = num(o.id);
  const residentId = str(o.resident_id);
  const delta = num(o.delta);
  const balance = num(o.balance_after);
  const at = num(o.created_at);
  if (id === null || !residentId || delta === null || balance === null || at === null) return null;
  return {
    id,
    resident_id: residentId,
    display_name: str(o.display_name) || residentId,
    delta: r1(delta),
    balance_after: r1(balance),
    reason: str(o.reason) || '其他',
    source: str(o.source),
    via: str(o.via),
    opening: o.opening === true,
    detail: str(o.detail),
    created_at: at,
  };
}

export function normalizeWalletLedgerSummary(raw: unknown): WalletLedgerResidentSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const residentId = str(o.resident_id);
  if (!residentId) return null;
  return {
    resident_id: residentId,
    display_name: str(o.display_name) || residentId,
    wallet: r1(num(o.wallet) ?? 0),
    today_in: r1(Math.max(0, num(o.today_in) ?? 0)),
    today_out: r1(Math.min(0, num(o.today_out) ?? 0)),
    entry_count: Math.max(0, Math.floor(num(o.entry_count) ?? 0)),
  };
}

/** 后端返回不像样时给 null（调用方保留旧数据）；单条坏数据跳过，不拖垮整页。 */
export function normalizeWalletLedgerPage(raw: unknown): WalletLedgerPage | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.entries)) return null;
  const entries = o.entries.map(normalizeWalletLedgerEntry).filter((e): e is WalletLedgerEntry => !!e);
  const residents = Array.isArray(o.residents)
    ? o.residents.map(normalizeWalletLedgerSummary).filter((r): r is WalletLedgerResidentSummary => !!r)
    : [];
  const hasMore = o.has_more === true;
  const nextBefore = num(o.next_before);
  return { residents, entries, has_more: hasMore && nextBefore !== null, next_before: hasMore ? nextBefore : null };
}

/** 「+¥12.0」/「-¥3.5」/「¥0」 */
export function formatWalletDelta(delta: number): string {
  if (!delta) return '¥0';
  return `${delta > 0 ? '+' : '-'}¥${Math.abs(delta).toFixed(1)}`;
}

/** 列表时间：今天只写「HH:mm」，否则「MM-DD HH:mm」（北京时间） */
export function formatWalletTime(ts: number, now = Date.now()): string {
  const bj = (t: number) => new Date(t + 8 * 3600_000);
  const d = bj(ts);
  const hm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  const today = bj(now);
  const sameDay = d.getUTCFullYear() === today.getUTCFullYear() && d.getUTCMonth() === today.getUTCMonth() && d.getUTCDate() === today.getUTCDate();
  return sameDay ? hm : `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${hm}`;
}

/** 合并分页：新一页接在后面，按 id 去重并保持 id 倒序 */
export function mergeWalletEntries(prev: WalletLedgerEntry[], next: WalletLedgerEntry[]): WalletLedgerEntry[] {
  const byId = new Map<number, WalletLedgerEntry>();
  for (const e of [...prev, ...next]) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => b.id - a.id);
}
