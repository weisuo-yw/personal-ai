import { describe, expect, it } from 'vitest';
import { normalizeSnapshot } from '@/api/normalize';

describe('normalizeSnapshot (laptop backend alignment)', () => {
  it('normalizes real laptop /api/snapshot schema cleanly', () => {
    const raw = {
      ok: true,
      latest_seq: 4,
      spaces: [
        { room_id: 'living_room', name: '客厅', is_private: false, cleanliness: 87.9, host_presence: {}, weather: {} },
        { room_id: 'bedroom_claude_a', name: '克劳德A卧室', is_private: true, cleanliness: 95 },
      ],
      residents: [
        {
          resident_id: 'claude-a',
          display_name: '克劳德A',
          model_provider: 'claude_bridge',
          enabled: true,
          current_room: 'living_room',
          activity: 'drinking_coffee',
          energy: 81.5,
          hunger: 79.4,
          social_battery: 85.5,
          boredom: 18.7,
          mood: 12,
          wallet: 100,
          quota_ledger: { enabled: true, active: false, count: 28, limit: 80 },
        },
        {
          resident_id: 'deepseek-d',
          display_name: '深寻D',
          model_provider: 'deepseek_api',
          enabled: true,
          current_room: 'study',
          activity: 'browsing',
          energy: 81.5,
          hunger: 79.4,
          social_battery: 85.5,
          boredom: 18.7,
          mood: 12,
          wallet: 100,
          quota_ledger: {
            spent_usd: 0.00017,
            cap_usd: 0.5,
            official_balance: { currency: 'CNY', total_balance: '26.25' },
          },
        },
      ],
      devices: [
        { device_id: 'shared_qq_phone', room_id: 'living_room', status: 'HELD', holder_id: 'claude-a', grace_lock_until: 0, queue: [] },
      ],
      economy: [
        { item_key: 'coffee_beans', quantity: 15 },
        { item_key: 'shared_fund', quantity: 500 },
      ],
      house_rules: [
        { rule_id: 1, proposer_id: 'claude-a', rule_text: '公用手机默认单次使用 20 分钟', status: 'active' },
      ],
      drafts: [],
      recent_events: [],
    };

    const snap = normalizeSnapshot(raw);
    expect(snap.latest_seq).toBe(4);
    expect(snap.economy.shared_fund).toBe(500);
    expect(snap.spaces[1].is_private).toBe(1);

    expect(snap.residents[0].name).toBe('克劳德A');
    expect(snap.residents[0].room_id).toBe('living_room');
    expect(snap.residents[0].social).toBe(85.5);
    expect(snap.residents[0].pocket_money).toBe(100);
    expect(snap.residents[0].quota?.window_5h_pct).toBe(35);
    expect(snap.residents[0].quota?.count).toBe(28);

    expect(snap.residents[1].quota?.official_balance_text).toBe('¥26.25 CNY');
    expect(snap.devices[0].name).toBe('共用 QQ 手机');
    expect(snap.devices[0].status).toBe('in_use');
    expect(snap.house_rules[0].title).toContain('20 分钟');
  });
});
