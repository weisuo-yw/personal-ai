import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  formatWalletDelta,
  formatWalletTime,
  mergeWalletEntries,
  normalizeWalletLedgerPage,
  type WalletLedgerEntry,
} from '@/api/wallet-ledger';
import { ApiError, TerrariumApiClient } from '@/api/client';
import { useWorldStore } from '@/stores/world';

const entry = (id: number, extra: Partial<WalletLedgerEntry> = {}): WalletLedgerEntry => ({
  id,
  resident_id: 'gemini-c',
  display_name: '青禾',
  delta: -1,
  balance_after: 10,
  reason: '点外卖',
  source: 'orderTakeout',
  via: 'executeResidentAction',
  opening: false,
  detail: null,
  created_at: 1_796_000_000_000 + id,
  ...extra,
});

// 真实后端 /api/wallets/ledger 的返回形状（2026-12-06 部署后取到的那一份，节选）
const LIVE = {
  ok: true,
  residents: [
    { resident_id: 'claude-a', display_name: '知橘', wallet: 4.9, today_in: 0, today_out: 0, entry_count: 0 },
    { resident_id: 'gemini-c', display_name: '青禾', wallet: 276.4, today_in: 0, today_out: -16, entry_count: 1 },
  ],
  entries: [
    { id: 5, resident_id: 'gemini-c', display_name: '青禾', delta: -16, balance_after: 276.4, reason: '点外卖', source: 'orderTakeout', via: 'ResidentScheduler.runTurn', opening: false, detail: '青禾 点了外卖', created_at: 1796511275000 },
    { id: 3, resident_id: 'gemini-c', display_name: '青禾', delta: 0, balance_after: 292.4, reason: '开始记账时的余额', source: null, via: null, opening: true, detail: null, created_at: 1796511200000 },
  ],
  has_more: false,
  next_before: null,
};

describe('wallet ledger: normalize & format', () => {
  it('normalizes the live payload', () => {
    const page = normalizeWalletLedgerPage(LIVE)!;
    expect(page.entries).toHaveLength(2);
    expect(page.entries[0]).toMatchObject({ id: 5, delta: -16, balance_after: 276.4, reason: '点外卖', opening: false, detail: '青禾 点了外卖' });
    expect(page.entries[1].opening).toBe(true);
    expect(page.residents.find((r) => r.resident_id === 'gemini-c')).toMatchObject({ wallet: 276.4, today_in: 0, today_out: -16, entry_count: 1 });
    expect(page.has_more).toBe(false);
    expect(page.next_before).toBeNull();
  });

  it('drops broken rows instead of the whole page, and rejects non-pages', () => {
    const page = normalizeWalletLedgerPage({ entries: [{ id: 'x' }, null, { ...LIVE.entries[0], delta: '-2.26' }], residents: [{}], has_more: true, next_before: 5 })!;
    expect(page.entries).toHaveLength(1);
    expect(page.entries[0].delta).toBe(-2.3);
    expect(page.residents).toEqual([]);
    expect(page.has_more).toBe(true);
    expect(page.next_before).toBe(5);
    expect(normalizeWalletLedgerPage({ entries: [], has_more: true, next_before: null })!.has_more).toBe(false);
    expect(normalizeWalletLedgerPage({ ok: true })).toBeNull();
    expect(normalizeWalletLedgerPage('nope')).toBeNull();
  });

  it('formats deltas and Beijing times', () => {
    expect(formatWalletDelta(12)).toBe('+¥12.0');
    expect(formatWalletDelta(-3.46)).toBe('-¥3.5');
    expect(formatWalletDelta(0)).toBe('¥0');
    const now = Date.parse('2026-12-06T04:00:00Z'); // 北京 12:00
    expect(formatWalletTime(Date.parse('2026-12-05T22:54:00Z'), now)).toBe('06:54'); // 北京同一天 06:54
    expect(formatWalletTime(Date.parse('2026-12-05T10:05:00Z'), now)).toBe('12-05 18:05');
  });

  it('merges pages without duplicates, newest first', () => {
    const merged = mergeWalletEntries([entry(9), entry(8), entry(7)], [entry(7, { reason: '新' }), entry(6)]);
    expect(merged.map((e) => e.id)).toEqual([9, 8, 7, 6]);
    expect(merged.find((e) => e.id === 7)!.reason).toBe('新');
  });
});

describe('wallet ledger: store', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('mock mode: tips, outings and shifts each leave a row after the opening balance', () => {
    setActivePinia(createPinia());
    vi.stubGlobal('window', {
      location: { search: '', origin: 'http://localhost:5173' },
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    const store = useWorldStore();
    store.configureConnection({ mode: 'mock', baseUrl: '', token: '', perfProfile: 'standard' }, { persist: false });
    const adapter = store.getMockAdapter()!;
    const before = store.residents.find((r) => r.resident_id === 'claude-a')!.pocket_money;

    adapter.landlordTip('claude-a', 20);
    const page = adapter.getWalletLedger({ residentId: 'claude-a' });
    const [tip, opening] = page.entries;
    expect(opening).toMatchObject({ opening: true, delta: 0, balance_after: Math.round(before * 10) / 10 });
    expect(tip).toMatchObject({ reason: '房东打赏', delta: 20, balance_after: Math.round((before + 20) * 10) / 10 });
    expect(page.residents.find((r) => r.resident_id === 'claude-a')!.today_in).toBe(20);

    // 没走 noteWallet 的变化也会被兜底记成「余额变化」
    const res = (adapter as unknown as { snapshot: { residents: Array<{ resident_id: string; pocket_money: number }> } }).snapshot.residents.find((r) => r.resident_id === 'claude-a')!;
    res.pocket_money -= 5;
    const again = adapter.getWalletLedger({ residentId: 'claude-a', limit: 1 });
    expect(again.entries[0]).toMatchObject({ reason: '余额变化', delta: -5 });
    expect(again.has_more).toBe(true);
    const older = adapter.getWalletLedger({ residentId: 'claude-a', before: again.next_before });
    expect(older.entries.map((e) => e.reason)).toEqual(['房东打赏', '开始记账时的余额']);
  });

  it('api mode: passes the query through, and a 404 reads as "backend not updated yet"', async () => {
    setActivePinia(createPinia());
    const store = useWorldStore();
    store.connectionMode = 'direct';
    const spy = vi.spyOn(TerrariumApiClient.prototype, 'getWalletLedger').mockResolvedValueOnce(normalizeWalletLedgerPage(LIVE));
    const ok = await store.fetchWalletLedger({ residentId: 'gemini-c', limit: 30, before: 99 });
    expect(spy).toHaveBeenCalledWith({ residentId: 'gemini-c', limit: 30, before: 99 });
    expect(ok.page?.entries[0].reason).toBe('点外卖');

    spy.mockRejectedValueOnce(new ApiError(404, 'Cannot GET /api/wallets/ledger'));
    expect(await store.fetchWalletLedger({ residentId: 'gemini-c' })).toEqual({ page: null, unsupported: true });

    spy.mockRejectedValueOnce(new ApiError(404, JSON.stringify({ ok: false, error: 'resident_not_found' })));
    const missing = await store.fetchWalletLedger({ residentId: 'nobody' });
    expect(missing.unsupported).toBeUndefined();
    expect(missing.error).toMatch(/resident_not_found/);
  });

  it('client builds the query string', async () => {
    const client = new TerrariumApiClient('http://x', 't');
    const req = vi.spyOn(client as unknown as { request: (p: string) => Promise<unknown> }, 'request').mockResolvedValue(LIVE);
    await client.getWalletLedger({ residentId: 'gemini-c', limit: 30, before: 12 });
    expect(req).toHaveBeenCalledWith('/api/wallets/ledger?resident_id=gemini-c&limit=30&before=12');
    await client.getWalletLedger();
    expect(req).toHaveBeenLastCalledWith('/api/wallets/ledger');
  });
});
