import { describe, expect, it } from 'vitest';
import type { RoomEvent } from '@/api/types';
import { deriveItemChange } from '@/utils/event-format';
import { computeEcoHealth, computeQuotaLights, lightFor } from '@/utils/observe';

const ev = (partial: Partial<RoomEvent>): RoomEvent => ({
  id: 1,
  room_id: 'kitchen',
  actor_id: 'claude-a',
  event_type: 'object',
  content: '',
  created_at: 1_795_830_292_268,
  ...partial,
});

describe('item change chips (物品卡片变动胶囊)', () => {
  it('renders "大米 -1.5 · 盈余 +0.5" from V2 metadata', () => {
    const info = deriveItemChange(
      ev({ content: '克劳德A 取用了 大米', metadata_json: { itemKey: 'rice', delta: -1.5, surplus_after: 0.5 } }),
    );
    expect(info?.changeChip).toBe('大米 -1.5');
    expect(info?.surplusChip).toBe('盈余 +0.5');
    expect(info?.alert).toBeNull();
  });

  it('parses the live V1 object event and falls back to the current inventory surplus', () => {
    const info = deriveItemChange(
      ev({ content: '双子C 消耗了 1份 noodles', metadata_json: '{"itemKey":"noodles","qty":1}' }),
      (key) => (key === 'noodles' ? { display_name: '挂面', surplus: 6, usable_qty: 9 } : undefined),
    );
    expect(info?.changeChip).toBe('挂面 -1');
    expect(info?.surplusChip).toBe('盈余 +6');
  });

  it('parses content even without metadata and labels shortfalls as 缺口', () => {
    const info = deriveItemChange(ev({ content: '深寻D 消耗了 2袋 snacks' }), () => ({
      display_name: '网红零食',
      surplus: -1,
      usable_qty: 3,
    }));
    expect(info?.delta).toBe(-2);
    expect(info?.surplusChip).toBe('缺口 -1');
  });

  it('treats restock / blindbox as positive changes', () => {
    const info = deriveItemChange(ev({ metadata_json: { itemKey: 'rice', qty: 4, action: 'restock' } }));
    expect(info?.changeChip).toBe('大米 +4');
  });

  it('ignores device and chore object events', () => {
    expect(deriveItemChange(ev({ content: '克劳德A 拿起了 shared_qq_phone', metadata_json: { deviceId: 'shared_qq_phone', action: 'acquire' } }))).toBeNull();
    expect(deriveItemChange(ev({ content: '双子C 打扫了厨房（整洁度 -> 71.5，悬赏 +15）', metadata_json: { roomId: 'kitchen', paid: 15 } }))).toBeNull();
  });
});

describe('red alert bar (红条判定)', () => {
  it('flags a stolen private stash', () => {
    expect(deriveItemChange(ev({ metadata_json: { itemKey: 'dried_fish', delta: -1, is_steal: true } }))?.alert).toBe('steal');
    expect(deriveItemChange(ev({ content: '克劳德B 偷吃了 1包 dried_fish' }))?.alert).toBe('steal');
    expect(deriveItemChange(ev({ metadata_json: { itemKey: 'pudding', delta: -1, is_steal: 1 } }))?.alert).toBe('steal');
  });

  it('flags depletion and spoilage', () => {
    expect(deriveItemChange(ev({ metadata_json: { itemKey: 'instant_noodles', delta: -3, action: 'deplete' } }))?.alert).toBe('depleted');
    expect(deriveItemChange(ev({ metadata_json: { itemKey: 'rice', delta: -1, after_qty: 0 } }))?.alert).toBe('depleted');
    expect(deriveItemChange(ev({ content: '冰箱里的鲜奶过期变质了 2 盒', metadata_json: { itemKey: 'milk', delta: -2 } }))?.alert).toBe('spoiled');
  });

  it('keeps ordinary consumption unflagged', () => {
    expect(deriveItemChange(ev({ metadata_json: { itemKey: 'coffee_beans', delta: -1, surplus_after: 8 } }))?.alert).toBeNull();
  });
});

describe('deep observe computations', () => {
  it('maps ratios to traffic lights', () => {
    expect(lightFor(0.3)).toBe('green');
    expect(lightFor(0.7)).toBe('amber');
    expect(lightFor(0.95)).toBe('red');
    expect(lightFor(0.1, true)).toBe('red');
    expect(lightFor(null)).toBe('grey');
  });

  it('builds Claude / Gemini / DeepSeek lights from quotas', () => {
    const lights = computeQuotaLights([
      { resident_id: 'claude-a', name: 'A', model_kind: 'claude_bridge', enabled: true, room_id: 'study', activity: '', energy: 1, hunger: 1, social: 1, boredom: 1, mood: 0, pocket_money: 0, quota: { provider: 'claude_bridge', window_5h_pct: 90, count: 72, limit: 80 } },
      { resident_id: 'gemini-c', name: 'C', model_kind: 'gemini_api', enabled: true, room_id: 'study', activity: '', energy: 1, hunger: 1, social: 1, boredom: 1, mood: 0, pocket_money: 0, quota: { provider: 'gemini_api', daily_spent_usd: 0.03, daily_limit_usd: 0.28 } },
    ]);
    expect(lights.map((l) => [l.key, l.light])).toEqual([
      ['claude', 'red'],
      ['gemini', 'green'],
    ]);
  });

  it('places indicators against the 30-65 band', () => {
    const health = computeEcoHealth({ score: 70, band: 'high', target_range: [30, 65], signals: {} }, [], [{ room_id: 'kitchen', name: 'k', is_private: 0, cleanliness: 20 }]);
    expect(health.find((h) => h.key === 'tension')?.zone).toBe('high');
    expect(health.find((h) => h.key === 'clean')?.zone).toBe('low');
  });
});
