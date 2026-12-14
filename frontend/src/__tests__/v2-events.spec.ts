import { describe, expect, it } from 'vitest';
import type { WsEnvelope } from '@/api/types';
import { classifyV2Event, reduceV2Event, type RawV2State } from '@/stores/v2-events';
import { resolveActionClip, resolveExpression } from '@/scene/avatar/expression';

const env = (type: string, payload: Record<string, unknown>, seq = 10): WsEnvelope =>
  ({ seq, type, ts: 1_000, payload }) as unknown as WsEnvelope;

describe('V2 WS reducer', () => {
  it('classifies the 6 event families', () => {
    expect(classifyV2Event('resident_action')).toBe('action');
    expect(classifyV2Event('inventory_delta')).toBe('inventory');
    expect(classifyV2Event('blackout')).toBe('world');
    expect(classifyV2Event('ledger_entry')).toBe('economy');
    expect(classifyV2Event('crowdfund_update')).toBe('upgrade');
    expect(classifyV2Event('daily_score')).toBe('wall');
  });

  it('applies an inventory delta, recomputes surplus and emits a feed card', () => {
    const state: RawV2State = {
      inventory: { items: [{ item_key: 'rice', display_name: '大米', usable_qty: 7, safety_stock: 5, surplus: 2 }] },
    };
    const eff = reduceV2Event(state, env('inventory_delta', { residentId: 'claude-a', content: '克劳德A 取用了 大米', item: { item_key: 'rice', delta_qty: -1.5 } }));
    const rice = (state.inventory!.items as Array<Record<string, unknown>>)[0];
    expect(rice.usable_qty).toBe(5.5);
    expect(rice.surplus).toBe(0.5);
    expect(eff.feed?.event_type).toBe('object');
    expect((eff.feed?.metadata_json as Record<string, unknown>).surplus_after).toBe(0.5);
  });

  it('flags a private-stash theft as an inventory alert', () => {
    const state: RawV2State = { inventory: { items: [{ item_key: 'dried_fish', usable_qty: 4, safety_stock: 2 }] } };
    const eff = reduceV2Event(state, env('inventory_delta', { residentId: 'claude-b', content: '克劳德B 偷吃了小鱼干', item: { item_key: 'dried_fish', delta_qty: -1, is_steal: true } }));
    expect(eff.scene?.type).toBe('inventory_alert');
    expect((eff.feed?.metadata_json as Record<string, unknown>).is_steal).toBe(true);
  });

  it('merges recognised top-level blocks from any (even unknown) event type', () => {
    const state: RawV2State = { world_flags: { is_blackout: false, potted_plant_stage: 'bloom' } };
    const eff = reduceV2Event(state, env('some_future_event', { world_flags: { is_blackout: true }, crowdfunding: [{ upgrade_id: 'x' }] }));
    expect(eff.touched).toBe(true);
    expect(state.world_flags).toEqual({ is_blackout: true, potted_plant_stage: 'bloom' });
    expect(state.upgrades).toEqual([{ upgrade_id: 'x' }]);
  });

  it('unlocks an upgrade and announces it to the scene', () => {
    const state: RawV2State = { upgrades: [{ upgrade_id: 'robot_vacuum', name: '扫地机器人', status: 'funding' }] };
    const eff = reduceV2Event(state, env('upgrade_unlocked', { upgrade_id: 'robot_vacuum' }));
    expect(state.upgrades![0].status).toBe('unlocked');
    expect(eff.scene).toEqual({ type: 'upgrade_unlocked', payload: { upgradeId: 'robot_vacuum' } });
  });

  it('toggles blackout and pins / removes wall cards', () => {
    const state: RawV2State = {};
    reduceV2Event(state, env('blackout', { active: true, until: 5000 }));
    expect(state.world_flags?.is_blackout).toBe(true);
    reduceV2Event(state, env('wall_pin', { pin: { pin_id: 'p1', title: 't' } }));
    expect(state.wall_pins).toHaveLength(1);
    reduceV2Event(state, env('wall_pin', { pin: { pin_id: 'p1' }, removed: true }));
    expect(state.wall_pins).toHaveLength(0);
  });
});

describe('shamed / rage expressions', () => {
  it('maps caught-stealing to shamed and failed snatch spiral to rage', () => {
    const now = 50_000;
    const base = { activity: 'idle', energy: 80, hunger: 80, mood: 0 };
    expect(resolveExpression(base, { kind: 'caught_stealing', triggeredAt: now - 500 }, now)).toBe('shamed');
    expect(resolveExpression(base, { kind: 'snatch_failed', triggeredAt: now - 500 }, now)).toBe('panic');
    expect(resolveExpression(base, { kind: 'snatch_failed', triggeredAt: now - 3000 }, now)).toBe('rage');
    expect(resolveExpression({ ...base, activity: '玩游戏', mood: -20 }, null)).toBe('rage');
    expect(
      resolveActionClip({ moving: false, pose: 'stand', face: 'neutral', activity: 'idle', transient: { kind: 'rage', triggeredAt: now - 100 }, now }),
    ).toBe('rage');
    expect(resolveActionClip({ moving: false, pose: 'stand', face: 'shamed', activity: 'idle', transient: null })).toBe('shamed');
  });
});
