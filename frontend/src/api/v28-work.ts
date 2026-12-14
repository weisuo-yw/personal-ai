/**
 * v2.8 打工与幸福感（后端 src/world/work.mjs）：
 *  - residents[] / resident_vitals 增量字段：happiness(0-100) / happiness_parts(六项 0-100) / work(上班中才有) / life_goal
 *  - WS：work.shift_started / work.shift_ended / resident.goal_updated
 *  - GET /api/work：职位表 + 每人熟练度、今日班数、幸福感明细、心愿 + 最近班次流水
 * 字段都可缺省：老后端不发这些 key 时，前端什么都不显示、什么都不覆盖。
 */
import type { ResidentId } from './types';
import { extractDopamineState, type DopamineFields } from './emotion';

export const WORK_PREFIX = 'working:';

export type HappinessPartKey = 'basics' | 'mood' | 'calm' | 'security' | 'fulfilment' | 'leisure';
export type HappinessParts = Partial<Record<HappinessPartKey, number>>;

export const HAPPINESS_PART_LABELS: Record<HappinessPartKey, string> = {
  basics: '吃饱睡好',
  mood: '心情',
  calm: '压力小',
  security: '手头宽裕',
  fulfilment: '充实感',
  leisure: '不无聊',
};
export const HAPPINESS_PART_ORDER: HappinessPartKey[] = ['basics', 'mood', 'calm', 'security', 'fulfilment', 'leisure'];

/** `residents[].work`：上班中才有值 */
export interface ResidentWork {
  job_id: string;
  job_name: string;
  venue_id: string;
  started_at: number;
  ends_at: number;
}

/** `residents[].life_goal`：正在追求（或刚实现）的心愿 */
export interface LifeGoal {
  kind: 'buy_item' | 'save_money';
  title: string;
  item_key: string | null;
  target: number;
  note: string;
  status: 'active' | 'achieved';
  set_at: number;
  achieved_at: number | null;
  /** 0-1，钱包 / 目标金额（只有 active 时有） */
  progress?: number;
}

export interface WorkStateFields extends DopamineFields {
  happiness?: number;
  happiness_parts?: HappinessParts;
  work?: ResidentWork | null;
  life_goal?: LifeGoal | null;
}

export interface JobInfo {
  job_id: string;
  name: string;
  venue_id: string;
  hours: string;
  open_now: boolean;
  available: boolean;
  shift_minutes: [number, number];
  wage_range: [number, number];
  energy_cost: number;
  blurb: string;
}

export interface ResidentJobRecord {
  job_id: string;
  level: number;
  shifts: number;
  total_earned: number;
  last_shift_at: number;
}

export interface HappinessEventRow {
  kind: string;
  delta: number;
  note: string;
  created_at: number;
}

export interface WorkBoardResident extends WorkStateFields {
  resident_id: ResidentId;
  display_name: string;
  wallet: number;
  happiness_label: string;
  shifts_today: number;
  jobs: ResidentJobRecord[];
  recent_happiness_events: HappinessEventRow[];
}

export interface WorkShiftRow {
  resident_id: ResidentId;
  job_id: string;
  job_name: string;
  venue_id: string;
  started_at: number;
  ended_at: number;
  wage: number;
  level: number;
}

export interface WorkBoard {
  ts: number;
  rules: { max_shifts_per_day: number; rest_minutes: number; min_energy: number; min_hunger: number; wallet_comfort: number };
  jobs: JobInfo[];
  residents: WorkBoardResident[];
  recent_shifts: WorkShiftRow[];
}

/** 前端兜底职位表（老快照没有 /api/work 时，只用来把 job_id 翻成中文和找站位）。与后端 JOBS 保持一致。 */
export const JOB_META: Record<string, { name: string; venue_id: string; spot: string }> = {
  cafe_helper: { name: '咖啡馆帮工', venue_id: 'cafe_corner', spot: 'WP_cafe_bar_1' },
  library_assistant: { name: '图书馆整理员', venue_id: 'community_library', spot: 'WP_lib_shelf' },
  parcel_sorter: { name: '快递驿站分拣', venue_id: 'parcel_station', spot: 'WP_parcel_lockers' },
  flea_vendor: { name: '跳蚤市场摆摊', venue_id: 'flea_market', spot: 'WP_flea_stall' },
  night_stall_cook: { name: '夜市大排档帮厨', venue_id: 'night_stall', spot: 'WP_nightmarket_stove' },
};

export function isWorkingActivity(activity: string | null | undefined): boolean {
  return String(activity || '').startsWith(WORK_PREFIX);
}

export function jobIdOfActivity(activity: string | null | undefined): string | null {
  return isWorkingActivity(activity) ? String(activity).slice(WORK_PREFIX.length) || null : null;
}

/** 头部「在干嘛」：working:parcel_sorter → 「快递驿站分拣中」，其余原样。 */
export function displayActivity(activity: string | null | undefined): string {
  const job = jobIdOfActivity(activity);
  if (job) return `${JOB_META[job]?.name || job}中`;
  return String(activity || '');
}

/** 上班中的居民该站在哪个路点（按职位，比按场馆人数轮转更像在工位上）。 */
export function workSpotWaypoint(state: { activity?: string | null; work?: ResidentWork | null }): string | null {
  const job = state.work?.job_id || jobIdOfActivity(state.activity);
  return job ? JOB_META[job]?.spot || null : null;
}

export function happinessLabel(v: number): string {
  if (v >= 80) return '很幸福';
  if (v >= 65) return '挺满足';
  if (v >= 50) return '还行';
  if (v >= 35) return '有点低落';
  return '过得不开心';
}

/** 拖后腿的两项（< 50 才算），从低到高。 */
export function happinessDrags(parts: HappinessParts | undefined): HappinessPartKey[] {
  if (!parts) return [];
  return HAPPINESS_PART_ORDER.filter((k) => typeof parts[k] === 'number' && (parts[k] as number) < 50)
    .sort((a, b) => (parts[a] as number) - (parts[b] as number))
    .slice(0, 2);
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

const clamp100 = (n: number) => Math.max(0, Math.min(100, n));

export function normalizeHappinessParts(raw: unknown): HappinessParts | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: HappinessParts = {};
  for (const k of HAPPINESS_PART_ORDER) {
    const v = num((raw as Record<string, unknown>)[k]);
    if (v !== null) out[k] = clamp100(v);
  }
  return Object.keys(out).length ? out : undefined;
}

export function normalizeWork(raw: unknown): ResidentWork | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const jobId = String(o.job_id ?? o.jobId ?? '');
  if (!jobId) return null;
  return {
    job_id: jobId,
    job_name: String(o.job_name ?? o.jobName ?? JOB_META[jobId]?.name ?? jobId),
    venue_id: String(o.venue_id ?? o.venueId ?? JOB_META[jobId]?.venue_id ?? ''),
    started_at: num(o.started_at ?? o.startedAt) ?? 0,
    ends_at: num(o.ends_at ?? o.endsAt) ?? 0,
  };
}

export function normalizeLifeGoal(raw: unknown): LifeGoal | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const kind = o.kind === 'buy_item' || o.kind === 'save_money' ? o.kind : null;
  if (!kind) return null;
  const target = num(o.target) ?? 0;
  const progress = num(o.progress);
  return {
    kind,
    title: String(o.title || (kind === 'save_money' ? `攒够 ¥${target}` : '攒钱买东西')),
    item_key: o.item_key ? String(o.item_key) : null,
    target,
    note: String(o.note || ''),
    status: o.status === 'achieved' ? 'achieved' : 'active',
    set_at: num(o.set_at) ?? 0,
    achieved_at: num(o.achieved_at),
    ...(progress !== null ? { progress: Math.max(0, Math.min(1, progress)) } : {}),
  };
}

/** 只摘出后端真的发了的 key（resident 快照 / vitals 行通用），缺省的 key 不出现，免得覆盖已有值。 */
export function extractWorkState(raw: Record<string, unknown>): WorkStateFields {
  const out: WorkStateFields = {};
  const h = num(raw.happiness);
  if (h !== null) out.happiness = clamp100(h);
  if (raw.happiness_parts !== undefined) {
    const parts = normalizeHappinessParts(raw.happiness_parts);
    if (parts) out.happiness_parts = parts;
  }
  if (raw.work !== undefined) out.work = normalizeWork(raw.work);
  if (raw.life_goal !== undefined) out.life_goal = normalizeLifeGoal(raw.life_goal);
  // 多巴胺字段随 buildPublicWorkState 一起下发（12-10 起）
  Object.assign(out, extractDopamineState(raw));
  return out;
}

/** 心愿进度：后端给了 progress 用后端的；否则用钱包现算（achieved = 1）。 */
export function goalProgress(goal: LifeGoal | null | undefined, wallet: number): number | null {
  if (!goal) return null;
  if (goal.status === 'achieved') return 1;
  if (typeof goal.progress === 'number') return goal.progress;
  return goal.target > 0 ? Math.max(0, Math.min(1, wallet / goal.target)) : null;
}

/** 下班倒计时（分钟，向上取整；已到点 = 0）。 */
export function shiftMinutesLeft(work: ResidentWork | null | undefined, now: number): number | null {
  if (!work || !work.ends_at) return null;
  return Math.max(0, Math.ceil((work.ends_at - now) / 60_000));
}

export function normalizeWorkBoard(raw: unknown): WorkBoard | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.jobs)) return null;
  const rules = (o.rules || {}) as Record<string, unknown>;
  return {
    ts: num(o.ts) ?? Date.now(),
    rules: {
      max_shifts_per_day: num(rules.max_shifts_per_day) ?? 3,
      rest_minutes: num(rules.rest_minutes) ?? 40,
      min_energy: num(rules.min_energy) ?? 30,
      min_hunger: num(rules.min_hunger) ?? 20,
      wallet_comfort: num(rules.wallet_comfort) ?? 150,
    },
    jobs: (o.jobs as Array<Record<string, unknown>>).map((j) => ({
      job_id: String(j.job_id),
      name: String(j.name || JOB_META[String(j.job_id)]?.name || j.job_id),
      venue_id: String(j.venue_id || ''),
      hours: String(j.hours || ''),
      open_now: Boolean(j.open_now),
      available: j.available === undefined ? true : Boolean(j.available),
      shift_minutes: (Array.isArray(j.shift_minutes) ? j.shift_minutes.map(Number) : [30, 45]) as [number, number],
      wage_range: (Array.isArray(j.wage_range) ? j.wage_range.map(Number) : [0, 0]) as [number, number],
      energy_cost: num(j.energy_cost) ?? 0,
      blurb: String(j.blurb || ''),
    })),
    residents: (Array.isArray(o.residents) ? (o.residents as Array<Record<string, unknown>>) : []).map((r) => {
      const ws = extractWorkState(r);
      return {
        resident_id: String(r.resident_id) as ResidentId,
        display_name: String(r.display_name || r.resident_id),
        wallet: num(r.wallet) ?? 0,
        ...ws,
        happiness_label: String(r.happiness_label || happinessLabel(ws.happiness ?? 55)),
        shifts_today: num(r.shifts_today) ?? 0,
        jobs: (Array.isArray(r.jobs) ? (r.jobs as Array<Record<string, unknown>>) : []).map((j) => ({
          job_id: String(j.job_id),
          level: num(j.level) ?? 1,
          shifts: num(j.shifts) ?? 0,
          total_earned: num(j.total_earned) ?? 0,
          last_shift_at: num(j.last_shift_at) ?? 0,
        })),
        recent_happiness_events: (Array.isArray(r.recent_happiness_events) ? (r.recent_happiness_events as Array<Record<string, unknown>>) : []).map((e) => ({
          kind: String(e.kind),
          delta: num(e.delta) ?? 0,
          note: String(e.note || ''),
          created_at: num(e.created_at) ?? 0,
        })),
      };
    }),
    recent_shifts: (Array.isArray(o.recent_shifts) ? (o.recent_shifts as Array<Record<string, unknown>>) : []).map((s) => ({
      resident_id: String(s.resident_id) as ResidentId,
      job_id: String(s.job_id),
      job_name: String(s.job_name || JOB_META[String(s.job_id)]?.name || s.job_id),
      venue_id: String(s.venue_id || ''),
      started_at: num(s.started_at) ?? 0,
      ended_at: num(s.ended_at) ?? 0,
      wage: num(s.wage) ?? 0,
      level: num(s.level) ?? 1,
    })),
  };
}
