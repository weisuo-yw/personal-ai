import type { InventoryItemV2, StockLevel } from '@/api/v2-types';

/** Every Sunday the house sets aside 280 CNY for groceries + utilities; anything above is disposable. */
export const WEEKLY_GROCERY_RESERVE = 280;

/**
 * Default safety lines (units of the item) used when the backend has no `safety_stock` yet.
 * Values follow the backend seed so derived surplus matches the real thing once it arrives.
 */
export const DEFAULT_SAFETY_STOCK: Record<string, number> = {
  rice: 4,
  noodles: 3,
  instant_noodles: 4,
  eggs: 6,
  milk: 3,
  greens: 3,
  fresh_meat: 2,
  coffee_beans: 4,
  coffee_filter: 6,
  snacks: 4,
  oat_milk: 2,
  sparkling_water: 4,
  dish_soap: 5,
  tissues: 3,
  trash_bags: 6,
  dried_fish: 2,
};
export const FALLBACK_SAFETY_STOCK = 2;

/** Default daily burn (units/day) for days-left estimates on old backends. */
export const DEFAULT_DAILY_BURN: Record<string, number> = {
  rice: 2.8,
  noodles: 1.7,
  instant_noodles: 1.7,
  eggs: 2.5,
  milk: 1.2,
  greens: 1.5,
  fresh_meat: 1,
  coffee_beans: 2,
  coffee_filter: 2,
  snacks: 2,
  dish_soap: 1.5,
  tissues: 0.5,
  trash_bags: 1.5,
};

export const STAPLE_KEYS = new Set(['rice', 'noodles', 'instant_noodles', 'spicy_noodles_box']);

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** 买菜盈余 = 公用基金 - 每周 280 元预留 */
export function computeGrocerySurplus(sharedFund: number, reserve = WEEKLY_GROCERY_RESERVE): number {
  if (!Number.isFinite(sharedFund)) return -reserve;
  return round1(sharedFund - reserve);
}

export function safetyStockFor(itemKey: string, backendValue?: unknown): number {
  if (typeof backendValue === 'number' && Number.isFinite(backendValue)) return backendValue;
  return DEFAULT_SAFETY_STOCK[itemKey] ?? FALLBACK_SAFETY_STOCK;
}

/** 盈余 (positive) / 缺口 (negative) against the safety line */
export function computeItemSurplus(usable: number, safety: number): number {
  return round1((Number(usable) || 0) - (Number(safety) || 0));
}

export function computeDaysLeft(usable: number, dailyBurn: number): number | null {
  if (!(dailyBurn > 0)) return null;
  return round1(Math.max(0, usable) / dailyBurn);
}

export function classifyStock(usable: number, safety: number): StockLevel {
  if (usable <= 0) return 'empty';
  if (safety <= 0) return 'abundant';
  if (usable < safety * 0.5) return 'critical';
  if (usable < safety) return 'warn';
  if (usable >= safety * 2) return 'abundant';
  return 'ok';
}

/** Sum of staple surplus; < 0 means the staples as a whole dropped below the safety line. */
export function stapleSurplus(items: Pick<InventoryItemV2, 'is_staple' | 'surplus' | 'safety_stock'>[]): number {
  return round1(
    items.filter((i) => i.is_staple && i.safety_stock > 0).reduce((acc, i) => acc + i.surplus, 0),
  );
}

export function formatSigned(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return '0';
  const fixed = Math.abs(n) < 1e-9 ? '0' : Number(n.toFixed(digits)).toString();
  return n > 0 ? `+${fixed}` : fixed;
}

const DAY_MS = 86_400_000;

export interface FridgeWarning {
  show: boolean;
  text: string;
  reasons: Array<'expiring' | 'staple_shortfall' | 'grocery_negative' | 'backend'>;
}

/**
 * Yellow fridge-door sticky note: expiring/rotten fresh food, or staple surplus turning negative,
 * or the grocery budget dipping below the Sunday reserve.
 */
export function computeFridgeWarning(
  items: InventoryItemV2[],
  grocerySurplus: number,
  backend?: { show?: boolean; text?: string },
  now = Date.now(),
): FridgeWarning {
  const reasons: FridgeWarning['reasons'] = [];
  const lines: string[] = [];

  if (backend?.show) {
    reasons.push('backend');
    if (backend.text) lines.push(backend.text);
  }

  const expiring = items.filter(
    (i) =>
      i.rotten_qty > 0 ||
      i.expiring_qty > 0 ||
      (i.earliest_expires_at !== null && i.usable_qty > 0 && i.earliest_expires_at - now < DAY_MS),
  );
  if (expiring.length) {
    reasons.push('expiring');
    lines.push(`临期：${expiring.slice(0, 3).map((i) => i.display_name).join('、')}`);
  }

  const staple = items.filter((i) => i.is_staple && i.safety_stock > 0 && i.surplus < 0);
  if (staple.length) {
    reasons.push('staple_shortfall');
    lines.push(`主食缺口：${staple.map((i) => `${i.display_name}${formatSigned(i.surplus)}`).join(' ')}`);
  }

  if (grocerySurplus < 0) {
    reasons.push('grocery_negative');
    lines.push(`买菜盈余 ${formatSigned(grocerySurplus)} 元`);
  }

  return { show: reasons.length > 0, text: lines.join('\n'), reasons };
}
