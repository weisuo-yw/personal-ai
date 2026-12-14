import { describe, expect, it } from 'vitest';
import { normalizeInventory, normalizeInventoryItem, normalizeV2Extras } from '@/api/v2-normalize';
import type { SnapshotResponse } from '@/api/types';
import {
  classifyStock,
  computeDaysLeft,
  computeFridgeWarning,
  computeGrocerySurplus,
  computeItemSurplus,
  formatSigned,
  safetyStockFor,
  stapleSurplus,
} from '@/utils/surplus';

function baseSnap(partial: Partial<SnapshotResponse> = {}): SnapshotResponse {
  return {
    latest_seq: 1,
    spaces: [],
    residents: [],
    devices: [],
    recent_events: [],
    economy: { shared_fund: 0 },
    house_rules: [],
    contracts: [],
    pending_drafts: [],
    ...partial,
  };
}

describe('grocery surplus (买菜盈余)', () => {
  it('is shared_fund minus the 280 CNY Sunday reserve', () => {
    expect(computeGrocerySurplus(327)).toBe(47);
    expect(computeGrocerySurplus(186.5)).toBe(-93.5);
    expect(computeGrocerySurplus(280)).toBe(0);
  });

  it('never returns NaN for a missing fund', () => {
    expect(computeGrocerySurplus(Number.NaN)).toBe(-280);
  });

  it('is derived from economy.shared_fund when the backend has no inventory.budget', () => {
    const inv = normalizeInventory(undefined, baseSnap({ economy: { shared_fund: 312.5 } }));
    expect(inv.budget.disposable_surplus).toBe(32.5);
    expect(inv.budget.weekly_utility_reserve).toBe(280);
    expect(inv.derived).toBe(true);
  });

  it('prefers the backend budget when present', () => {
    const inv = normalizeInventory(
      { items: [], budget: { shared_fund: 327, weekly_utility_reserve: 280, disposable_surplus: 47 } },
      baseSnap({ economy: { shared_fund: 1 } }),
    );
    expect(inv.budget.disposable_surplus).toBe(47);
    expect(inv.derived).toBe(false);
  });
});

describe('safety line & shortfall (安全线 / 缺口)', () => {
  it('computes surplus as usable - safety, negative meaning shortfall', () => {
    expect(computeItemSurplus(5.5, 5)).toBe(0.5);
    expect(computeItemSurplus(2, 3)).toBe(-1);
  });

  it('falls back to default safety lines for old backends', () => {
    expect(safetyStockFor('rice')).toBe(4);
    expect(safetyStockFor('unknown_thing')).toBe(2);
    expect(safetyStockFor('rice', 7)).toBe(7);
  });

  it('classifies stock levels against the safety line', () => {
    expect(classifyStock(0, 4)).toBe('empty');
    expect(classifyStock(1, 4)).toBe('critical');
    expect(classifyStock(3, 4)).toBe('warn');
    expect(classifyStock(5, 4)).toBe('ok');
    expect(classifyStock(9, 4)).toBe('abundant');
  });

  it('estimates days left from daily burn', () => {
    expect(computeDaysLeft(9, 3)).toBe(3);
    expect(computeDaysLeft(5, 0)).toBeNull();
  });

  it('derives surplus for a V1 economy row (rice 10 -> safety 4 -> +6)', () => {
    const item = normalizeInventoryItem({ item_key: 'rice', category: 'fridge', quantity: 10, unit: '份' });
    expect(item.safety_stock).toBe(4);
    expect(item.surplus).toBe(6);
    expect(item.is_staple).toBe(true);
    expect(item.derived).toBe(true);
  });

  it('keeps backend surplus and does not label a below-line item as abundant', () => {
    const item = normalizeInventoryItem({
      item_key: 'greens',
      usable_qty: 2,
      safety_stock: 3,
      surplus: -1,
      status: 'abundant',
    });
    expect(item.surplus).toBe(-1);
    expect(item.level).toBe('warn');
  });

  it('sums staple surplus to detect the staple line turning negative', () => {
    const items = [
      { is_staple: true, surplus: 0.5, safety_stock: 5 },
      { is_staple: true, surplus: -1.5, safety_stock: 4 },
      { is_staple: false, surplus: -9, safety_stock: 2 },
    ];
    expect(stapleSurplus(items)).toBe(-1);
  });

  it('formats signed deltas', () => {
    expect(formatSigned(0.5)).toBe('+0.5');
    expect(formatSigned(-1.5)).toBe('-1.5');
    expect(formatSigned(0)).toBe('0');
  });
});

describe('fridge warning note', () => {
  const now = 1_800_000_000_000;
  it('shows for expiring food or a staple shortfall, not otherwise', () => {
    const ok = normalizeInventoryItem({ item_key: 'rice', usable_qty: 6, safety_stock: 4, is_staple: true });
    expect(computeFridgeWarning([ok], 20, undefined, now).show).toBe(false);

    const expiring = normalizeInventoryItem({ item_key: 'milk', display_name: '鲜奶', usable_qty: 2, safety_stock: 2, earliest_expires_at: now + 3600_000 });
    const w1 = computeFridgeWarning([ok, expiring], 20, undefined, now);
    expect(w1.show).toBe(true);
    expect(w1.reasons).toContain('expiring');

    const short = normalizeInventoryItem({ item_key: 'instant_noodles', display_name: '泡面', usable_qty: 1, safety_stock: 4, is_staple: true });
    const w2 = computeFridgeWarning([short], 20, undefined, now);
    expect(w2.reasons).toContain('staple_shortfall');
    expect(w2.text).toContain('泡面-3');
  });

  it('turns on when the grocery surplus goes negative', () => {
    expect(computeFridgeWarning([], -12, undefined, now).reasons).toContain('grocery_negative');
  });
});

describe('normalizeV2Extras on the real backend shape', () => {
  it('maps inventory, scores, upgrades, flags and stays error-free with partial data', () => {
    const extras = normalizeV2Extras(
      {
        inventory: {
          summary: { hallway_count: 0, fridge_sticky_note: false },
          fridge: { capacity: 12, used_slots: 9, tier: 1 },
          budget: { shared_fund: 327, weekly_utility_reserve: 280, disposable_surplus: 47 },
          items: [{ item_key: 'rice', display_name: '大米', usable_qty: 10, safety_stock: 4, surplus: 6, is_staple: true, status: 'abundant' }],
        },
        daily_scores: { today_preview: { day: '2026-11-28', house_score: 43.1, house_grade: 'C', ind_avg: 25.1, env_score: 69.1, eco_score: 60, residents: [{ resident_id: 'claude-b', score: 22, dims: { self_care: 10 }, target_scale: 0.99 }] }, history: [] },
        upgrades: [{ upgrade_id: 'ergonomic_chair', tier: 2, name: '书房人体工学椅', target_cost: 180, funded_amount: 45, status: 'locked' }],
        world_flags: { is_blackout: false, potted_plant_stage: 'bloom', social_tension: { score: 47, band: 'healthy', target_range: [30, 65], signals: {} } },
      },
      baseSnap({ economy: { shared_fund: 327 } }),
    );
    expect(extras.inventory.fridge.used_slots).toBe(9);
    expect(extras.dailyScores.today?.house_grade).toBe('C');
    expect(extras.dailyScores.today?.residents[0].throttle_exempt).toBe(true);
    expect(extras.upgrades[0].status).toBe('funding');
    expect(extras.upgrades[0].progress_pct).toBe(25);
    expect(extras.flags.potted_plant_stage).toBe('bloom');
    expect(extras.flags.social_tension.score).toBe(47);
  });

  it('derives everything from a V1-only snapshot', () => {
    const extras = normalizeV2Extras(
      {},
      baseSnap({
        economy: { shared_fund: 250, inventory: [{ item_key: 'rice', quantity: 3, category: 'fridge' }] },
        spaces: [{ room_id: 'balcony', name: '阳台', is_private: 0, cleanliness: 80 }],
      }),
    );
    expect(extras.inventory.budget.disposable_surplus).toBe(-30);
    expect(extras.inventory.sticky_note.show).toBe(true);
    expect(extras.dailyScores.derived).toBe(true);
    expect(extras.flags.is_blackout).toBe(false);
    expect(extras.cycles.length).toBeGreaterThan(0);
    expect(extras.upgrades).toEqual([]);
  });
});
