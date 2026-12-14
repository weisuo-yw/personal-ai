import type { ResidentState, WorldSpace } from '@/api/types';
import type { SocialTension } from '@/api/v2-types';

/** Deep-observe bar computations: compute "traffic lights" and ecosystem health indicators. */

export type Light = 'green' | 'amber' | 'red' | 'grey';

export function lightFor(ratio: number | null | undefined, braked = false): Light {
  if (braked) return 'red';
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return 'grey';
  if (ratio < 0.6) return 'green';
  if (ratio < 0.85) return 'amber';
  return 'red';
}

export interface QuotaLight {
  key: 'claude' | 'gemini' | 'deepseek';
  label: string;
  light: Light;
  lines: string[];
}

/**
 * `unlimited` = the landlord paused the quota limits for a while (v2.5). While paused, spend may exceed the old
 * daily budget by design, so a daily-budget ratio must not paint the lamp red: show the real spend, grey lamp.
 */
export function computeQuotaLights(residents: ResidentState[], unlimited = false): QuotaLight[] {
  const claudes = residents.filter((r) => r.model_kind === 'claude_bridge' && r.quota);
  const gemini = residents.find((r) => r.model_kind === 'gemini_api')?.quota;
  const deepseek = residents.find((r) => r.model_kind === 'deepseek_api')?.quota;
  const out: QuotaLight[] = [];

  // Both Claude residents share one bridge: take the busiest window
  const c = claudes.map((r) => r.quota!).sort((a, b) => (b.window_5h_pct ?? 0) - (a.window_5h_pct ?? 0))[0];
  if (c) {
    const win = (c.window_5h_pct ?? 0) / 100;
    const weekly = c.weekly_pct;
    const ratio = Math.max(win, weekly !== undefined ? weekly / 100 : 0);
    out.push({
      key: 'claude',
      label: 'Claude',
      // the soft brake is one of the paused limits; the real window usage still colours the lamp
      light: lightFor(ratio, unlimited ? false : c.soft_braked),
      lines: [
        `5h 窗口 ${c.window_5h_pct ?? 0}%${c.limit ? `（${c.count ?? 0}/${c.limit}）` : ''}`,
        `周水位 ${weekly !== undefined ? `${weekly}%` : '—'}${c.soft_braked && !unlimited ? ' · 软刹车' : ''}${unlimited ? ' · 限制已暂停' : ''}`,
      ],
    });
  }
  if (gemini) {
    const cap = gemini.daily_limit_usd || 0.28;
    const spent = gemini.daily_spent_usd ?? 0;
    out.push({
      key: 'gemini',
      label: 'Gemini',
      light: unlimited ? 'grey' : lightFor(spent / cap),
      lines: [unlimited ? `当日 $${spent.toFixed(3)} · 限制已暂停（原日预算 $${cap.toFixed(2)}）` : `当日 $${spent.toFixed(3)} / $${cap.toFixed(2)}`],
    });
  }
  if (deepseek) {
    const budget = deepseek.monthly_budget_usd ?? (deepseek.daily_limit_usd ? deepseek.daily_limit_usd * 30 : undefined);
    const spent = deepseek.monthly_spent_usd;
    const fromMonthly = Boolean(budget && spent !== undefined);
    const ratio = fromMonthly ? spent! / budget! : deepseek.daily_limit_usd ? (deepseek.daily_spent_usd ?? 0) / deepseek.daily_limit_usd : null;
    out.push({
      key: 'deepseek',
      label: 'DeepSeek',
      // only the daily-budget ratio is distorted by the pause; a real monthly ratio stays meaningful
      light: unlimited && !fromMonthly ? 'grey' : lightFor(ratio),
      lines: [
        budget !== undefined
          ? `月预算 $${budget.toFixed(2)}${spent !== undefined ? ` · 已用 $${spent.toFixed(2)}` : `（推算）· 今日 $${(deepseek.daily_spent_usd ?? 0).toFixed(3)}`}`
          : `今日 $${(deepseek.daily_spent_usd ?? 0).toFixed(3)}`,
        `余额 ${deepseek.official_balance_text || '—'}${unlimited ? ' · 日限额已暂停' : ''}`,
      ],
    });
  }
  return out;
}

export interface HealthIndicator {
  key: 'tension' | 'conflict' | 'clean' | 'mood';
  label: string;
  value: number;
  /** below / inside / above the 30-65 healthy tension band */
  zone: 'low' | 'healthy' | 'high';
  hint: string;
}

export const HEALTH_BAND: [number, number] = [30, 65];

function zoneOf(v: number, band: [number, number]): HealthIndicator['zone'] {
  return v < band[0] ? 'low' : v > band[1] ? 'high' : 'healthy';
}

/** Four 0-100 indicators read against the same 30-65 "healthy tension" band. */
export function computeEcoHealth(
  tension: SocialTension,
  residents: ResidentState[],
  spaces: WorldSpace[],
): HealthIndicator[] {
  const band = tension.target_range || HEALTH_BAND;
  const s = tension.signals || {};
  const conflict = Math.min(100, Math.round((s.snatches_6h ?? 0) * 8 + (s.steals_6h ?? 0) * 12 + (s.avg_anger ?? 0) * 1.2 + 20));
  const clean = spaces.length ? Math.round(spaces.reduce((a, sp) => a + sp.cleanliness, 0) / spaces.length) : 0;
  const active = residents.filter((r) => r.enabled);
  // mood is roughly -50..+50 -> 0..100
  const mood = active.length ? Math.round(Math.max(0, Math.min(100, active.reduce((a, r) => a + r.mood, 0) / active.length + 50))) : 50;
  const tensionVal = Math.round(tension.score);
  return [
    { key: 'tension', label: '社交张力', value: tensionVal, zone: zoneOf(tensionVal, band), hint: '太低=各玩各的，太高=吵翻天' },
    { key: 'conflict', label: '冲突热度', value: conflict, zone: zoneOf(conflict, band), hint: '抢号 / 偷吃 / 怒气' },
    // Cleanliness / mood have no "too high": only falling under the band is a warning
    { key: 'clean', label: '公区整洁', value: clean, zone: clean < band[0] ? 'low' : 'healthy', hint: '整洁度均值' },
    { key: 'mood', label: '情绪均值', value: mood, zone: mood < band[0] ? 'low' : 'healthy', hint: '居民心情均值' },
  ];
}
