/**
 * v2.8 打工与幸福感 mock：给 mock 快照补三栋打工场馆、每人的幸福感/心愿，
 * 并按后端 work.mjs 的规则模拟上班 / 下班 / 心愿更新（只改 mock 自己的内存）。
 */
import type { ResidentId, ResidentState, TownVenue } from './types';
import { happinessLabel, JOB_META, type JobInfo, type LifeGoal, type WorkBoard, type WorkBoardResident, type WorkShiftRow } from './v28-work';

export const MOCK_WORK_VENUES: TownVenue[] = [
  { venue_id: 'parcel_station', name: '快递驿站', category: 'work_site', description: '一排取件柜，忙的时候要帮着分拣上架' },
  { venue_id: 'flea_market', name: '跳蚤市场', category: 'work_site', description: '旧物摊子与社区布告栏' },
  { venue_id: 'night_stall', name: '夜市大排档', category: 'work_site', description: '傍晚起灶，炒锅一直响到后半夜' },
].map((v) => ({ ...v, scene_template: 'builtin', theme_palette: {}, occupants: [], active_npc: null, status: 'unlocked', unlocked: true }) as TownVenue);

/** 与后端 JOBS 同步的展示用职位表（mock 里 open_now 按本地小时算）。 */
const JOB_DEFS: Array<Omit<JobInfo, 'open_now' | 'available'> & { open: [number, number] }> = [
  { job_id: 'cafe_helper', name: '咖啡馆帮工', venue_id: 'cafe_corner', hours: '08:00-22:00', open: [8, 22], shift_minutes: [30, 45], wage_range: [14, 18], energy_cost: 9, blurb: '吧台帮千问咖啡师打奶泡、收杯子' },
  { job_id: 'library_assistant', name: '图书馆整理员', venue_id: 'community_library', hours: '09:00-21:00', open: [9, 21], shift_minutes: [30, 45], wage_range: [10, 13], energy_cost: 5, blurb: '把还回来的书分类上架，安静轻松' },
  { job_id: 'parcel_sorter', name: '快递驿站分拣', venue_id: 'parcel_station', hours: '07:00-23:00', open: [7, 23], shift_minutes: [35, 50], wage_range: [18, 22], energy_cost: 13, blurb: '搬包裹、扫码上架，体力活' },
  { job_id: 'flea_vendor', name: '跳蚤市场摆摊', venue_id: 'flea_market', hours: '10:00-20:00', open: [10, 20], shift_minutes: [30, 45], wage_range: [6, 28], energy_cost: 7, blurb: '替摊主看摊吆喝，按成交抽成' },
  { job_id: 'night_stall_cook', name: '夜市大排档帮厨', venue_id: 'night_stall', hours: '18:00-02:00', open: [18, 2], shift_minutes: [35, 50], wage_range: [20, 25], energy_cost: 12, blurb: '傍晚开灶后帮着备菜颠勺' },
];

const isOpen = ([from, to]: [number, number], hour: number) => (from > to ? hour >= from || hour < to : hour >= from && hour < to);

export function mockJobs(now = Date.now()): JobInfo[] {
  const hour = new Date(now).getHours();
  return JOB_DEFS.map(({ open, ...j }) => ({ ...j, open_now: isOpen(open, hour), available: true }));
}

/** 初始幸福感 / 心愿（四人各不相同，便于看界面）。 */
export function seedMockWorkState(residents: ResidentState[], now = Date.now()): void {
  const seeds: Record<string, Partial<ResidentState>> = {
    'claude-a': {
      happiness: 68,
      happiness_parts: { basics: 78, mood: 76, calm: 62, security: 39, fulfilment: 72, leisure: 78 },
      life_goal: { kind: 'buy_item', title: '买「复古黑胶唱机」', item_key: 'vinyl_player', target: 128, note: '想在客厅放老歌', status: 'active', set_at: now - 3600_000, achieved_at: null },
      dopamine: 66,
      dopamine_baseline: 52,
      dopamine_label: '干劲足',
      anticipation: ['手作「毛线小鸭」等房东审批', '众筹「阳台花架」凑齐'],
      dopamine_last: { kind: 'craft_made', delta: 9.4, at: now - 12 * 60_000 },
    },
    'claude-b': {
      happiness: 44,
      happiness_parts: { basics: 70, mood: 48, calm: 35, security: 28, fulfilment: 40, leisure: 52 },
      life_goal: null,
      dopamine: 31,
      dopamine_baseline: 38,
      dopamine_label: '有点空落',
      anticipation: [],
      dopamine_last: { kind: 'wish_rejected', delta: -4.2, at: now - 3 * 3600_000 },
    },
    'gemini-c': {
      happiness: 61,
      happiness_parts: { basics: 74, mood: 60, calm: 70, security: 46, fulfilment: 55, leisure: 61 },
      life_goal: { kind: 'save_money', title: '攒够 ¥200', item_key: null, target: 200, note: '给阳台换补光灯', status: 'active', set_at: now - 7200_000, achieved_at: null },
      dopamine: 47,
      dopamine_baseline: 48,
      dopamine_label: '平稳',
      anticipation: ['心愿「阳台补光灯」周日提报'],
      dopamine_last: null,
    },
    'deepseek-d': {
      happiness: 73,
      happiness_parts: { basics: 80, mood: 70, calm: 75, security: 52, fulfilment: 84, leisure: 66 },
      life_goal: { kind: 'buy_item', title: '买「懒人豆袋沙发」', item_key: 'bean_bag', target: 60, note: '', status: 'achieved', set_at: now - 86400_000, achieved_at: now - 1800_000 },
      dopamine: 78,
      dopamine_baseline: 55,
      dopamine_label: '兴奋',
      anticipation: [],
      dopamine_last: { kind: 'goal_achieved', delta: 21.5, at: now - 30 * 60_000 },
    },
  };
  for (const r of residents) Object.assign(r, { work: null, ...(seeds[r.resident_id] || { happiness: 55 }) });
}

export interface MockWorkLedger {
  shifts: WorkShiftRow[];
  levels: Record<string, Record<string, { shifts: number; total: number }>>;
}

export function newMockWorkLedger(): MockWorkLedger {
  return {
    shifts: [],
    levels: { 'claude-a': { cafe_helper: { shifts: 4, total: 66.2 } }, 'deepseek-d': { parcel_sorter: { shifts: 9, total: 205.4 } } },
  };
}

/** 下班结算：工资（不含熟练度加成的简化版）、精力扣减、幸福感小涨。 */
export function settleMockShift(res: ResidentState, ledger: MockWorkLedger, now = Date.now()): WorkShiftRow | null {
  const work = res.work;
  if (!work) return null;
  const def = JOB_DEFS.find((j) => j.job_id === work.job_id);
  const [lo, hi] = def?.wage_range ?? [10, 15];
  const wage = Math.round((lo + Math.random() * (hi - lo)) * 10) / 10;
  res.pocket_money = Math.round((res.pocket_money + wage) * 10) / 10;
  res.energy = Math.max(5, res.energy - (def?.energy_cost ?? 8));
  res.happiness = Math.min(100, (res.happiness ?? 55) + 2);
  if (res.happiness_parts) res.happiness_parts = { ...res.happiness_parts, security: Math.min(100, (res.happiness_parts.security ?? 40) + 8) };
  res.work = null;
  res.activity = 'idle';
  const lv = (ledger.levels[res.resident_id] ||= {});
  const rec = (lv[work.job_id] ||= { shifts: 0, total: 0 });
  rec.shifts += 1;
  rec.total = Math.round((rec.total + wage) * 10) / 10;
  const row: WorkShiftRow = { resident_id: res.resident_id, job_id: work.job_id, job_name: work.job_name, venue_id: work.venue_id, started_at: work.started_at, ended_at: now, wage, level: 1 };
  ledger.shifts.unshift(row);
  ledger.shifts = ledger.shifts.slice(0, 20);
  return row;
}

const levelOf = (shifts: number) => [0, 3, 8, 15, 25].filter((n) => shifts >= n).length;

export function buildMockWorkBoard(residents: ResidentState[], ledger: MockWorkLedger, now = Date.now()): WorkBoard {
  const today = new Date(now).toDateString();
  return {
    ts: now,
    rules: { max_shifts_per_day: 3, rest_minutes: 40, min_energy: 30, min_hunger: 20, wallet_comfort: 150 },
    jobs: mockJobs(now),
    residents: residents
      .filter((r) => r.enabled)
      .map(
        (r): WorkBoardResident => ({
          resident_id: r.resident_id as ResidentId,
          display_name: r.name,
          wallet: r.pocket_money,
          happiness: r.happiness,
          happiness_parts: r.happiness_parts,
          work: r.work ?? null,
          life_goal: (r.life_goal as LifeGoal | null) ?? null,
          happiness_label: happinessLabel(r.happiness ?? 55),
          shifts_today: ledger.shifts.filter((s) => s.resident_id === r.resident_id && new Date(s.ended_at).toDateString() === today).length,
          jobs: Object.entries(ledger.levels[r.resident_id] || {}).map(([job_id, v]) => ({ job_id, level: levelOf(v.shifts), shifts: v.shifts, total_earned: v.total, last_shift_at: now })),
          recent_happiness_events: [],
        }),
      ),
    recent_shifts: ledger.shifts.map((s) => ({ ...s, job_name: s.job_name || JOB_META[s.job_id]?.name || s.job_id })),
  };
}
