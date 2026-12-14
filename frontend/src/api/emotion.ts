/**
 * 情绪与多巴胺（后端 src/world/dopamine.mjs + src/world/vitals.mjs，12-10 上线）：
 *  - residents[] / resident_vitals 增量字段（随 buildPublicWorkState 一起下发）：
 *      dopamine(0-100 快变量，40 分钟半衰期) / dopamine_baseline / dopamine_label /
 *      anticipation(盼头，最多 3 条) / dopamine_last({kind, delta, at})
 *  - 心情 -50~50：以 4 小时半衰期回落到幸福感决定的基线 clamp((幸福感-55)*0.6, ±25)；
 *    后端不下发这个基线，这里按同一公式现算（与 vitals.mjs 的 moodBaseline 保持一致）。
 * 字段都可缺省：老后端不发这些 key 时，前端不显示、不覆盖。
 */

export interface DopamineLast {
  kind: string;
  delta: number;
  at: number;
}

export interface DopamineFields {
  dopamine?: number;
  dopamine_baseline?: number;
  dopamine_label?: string;
  anticipation?: string[];
  dopamine_last?: DopamineLast | null;
}

/** 与后端 vitals.mjs 一致 */
export const MOOD_BASELINE_GAIN = 0.6;
export const MOOD_BASELINE_CAP = 25;
export const DOPAMINE_NEUTRAL = 45;

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 只摘出后端真的发了的 key，缺省的 key 不出现，免得覆盖已有值。 */
export function extractDopamineState(raw: Record<string, unknown>): DopamineFields {
  const out: DopamineFields = {};
  const d = num(raw.dopamine);
  if (d !== null) out.dopamine = clamp(d, 0, 100);
  const b = num(raw.dopamine_baseline);
  if (b !== null) out.dopamine_baseline = clamp(b, 0, 100);
  if (typeof raw.dopamine_label === 'string' && raw.dopamine_label.trim()) out.dopamine_label = raw.dopamine_label.trim();
  if (raw.anticipation !== undefined) {
    out.anticipation = Array.isArray(raw.anticipation)
      ? raw.anticipation.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, 3)
      : [];
  }
  if (raw.dopamine_last !== undefined) {
    const l = raw.dopamine_last as Record<string, unknown> | null;
    const delta = num(l?.delta);
    out.dopamine_last = l && typeof l === 'object' && l.kind && delta !== null ? { kind: String(l.kind), delta, at: num(l.at) ?? 0 } : null;
  }
  return out;
}

/** 后端没给标签时按同一阈值现算（dopamine.mjs dopamineLabel）。 */
export function dopamineLabel(v: number, baseline: number = DOPAMINE_NEUTRAL): string {
  if (v >= 75) return '兴奋';
  if (v >= 62) return '干劲足';
  if (v <= 25) return '提不起劲';
  if (v <= baseline - 10 || v < 38) return '有点空落';
  return '平稳';
}

/** 0-100 → 灰（提不起劲）到饱和的暖橙（兴奋）；与心情的红绿色系分开 */
export function dopamineColor(v: number): string {
  const t = clamp(v, 0, 100) / 100;
  return `hsl(${Math.round(30 - 8 * t)}, ${Math.round(10 + 82 * t)}%, ${Math.round(58 - 8 * t)}%)`;
}

/** 心情会慢慢回到的位置（由幸福感决定）。幸福感缺省 → null。 */
export function moodBaseline(happiness: number | null | undefined): number | null {
  if (typeof happiness !== 'number' || !Number.isFinite(happiness)) return null;
  return clamp((happiness - 55) * MOOD_BASELINE_GAIN, -MOOD_BASELINE_CAP, MOOD_BASELINE_CAP);
}

export function moodLabel(mood: number): string {
  if (mood >= 35) return '特别开心';
  if (mood >= 15) return '心情不错';
  if (mood > -10) return '平平常常';
  if (mood > -30) return '有点低落';
  return '很难过';
}

/** 心情 -50~50 → 红到绿 */
export function moodColor(mood: number): string {
  return `hsl(${Math.round(((clamp(mood, -50, 50) + 50) / 100) * 130)}, 62%, 48%)`;
}

/** 心情相对基线的走向：会往上回 / 往下回 / 稳住（差 3 以内） */
export function moodDrift(mood: number, baseline: number | null): 'up' | 'down' | 'steady' | null {
  if (baseline === null) return null;
  const gap = baseline - mood;
  if (Math.abs(gap) < 3) return 'steady';
  return gap > 0 ? 'up' : 'down';
}

export const DOPAMINE_KIND_LABELS: Record<string, string> = {
  goal_achieved: '心愿达成',
  payday: '领到工资',
  job_level_up: '工作升级',
  overwork: '连轴转太累',
  fun: '玩得开心',
  treat: '吃到好吃的',
  gift: '收到礼物',
  outing: '出门逛了逛',
  craft_made: '做成一件手作',
  craft_approved: '手作被房东批准',
  craft_rejected: '手作被驳回',
  wish_made: '许了个心愿',
  wish_approved: '心愿被批准',
  wish_crowdfund: '心愿转成众筹',
  wish_rejected: '心愿被驳回',
  crowdfund_contribute: '给众筹出了钱',
  crowdfund_milestone: '众筹又凑近一截',
  upgrade_unlocked: '自己出钱的众筹凑齐了',
  upgrade_unlocked_house: '家里解锁了新东西',
};

export function dopamineKindLabel(kind: string): string {
  return DOPAMINE_KIND_LABELS[kind] || kind;
}

/** 「刚刚 / 12 分钟前 / 3 小时前 / 2 天前」 */
export function agoLabel(at: number, now: number): string {
  if (!at) return '';
  const min = Math.max(0, Math.round((now - at) / 60_000));
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.round(h / 24)} 天前`;
}

/** 与后端隐性提示同一阈值（drives.mjs buildImplicitDriveHint）：给抽屉一句「她现在的感受」。 */
export function feelingHints(r: { boredom?: number; social?: number; hunger?: number; energy?: number }): string[] {
  const out: string[] = [];
  if (typeof r.boredom === 'number' && r.boredom >= 80) out.push('闲得发慌，特别想找点有意思的事做');
  if (typeof r.social === 'number' && r.social <= 20) out.push('今天聊得有点累了，更想一个人安静待会儿');
  if (typeof r.hunger === 'number' && r.hunger <= 25) out.push('肚子空得发慌');
  if (typeof r.energy === 'number' && r.energy <= 28) out.push('身子发沉，只想找个地方躺下');
  return out;
}
