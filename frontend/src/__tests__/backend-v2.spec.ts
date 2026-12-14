import { describe, expect, it } from 'vitest';
import { normalizeContract, normalizeRelations, normalizeSnapshot } from '@/api/normalize';
import type { SnapshotResponse, WsEnvelope } from '@/api/types';
import { normalizeV2Extras } from '@/api/v2-normalize';
import { WsSeqSynchronizer } from '@/api/ws';
import { reduceV2Event, type RawV2State } from '@/stores/v2-events';
import { deriveItemChange, formatRoomEvent } from '@/utils/event-format';

/** Shapes captured from the live V2 backend (/api/snapshot, /ws) on 2026-11-28. */

const env = (type: string, payload: Record<string, unknown>, seq = 10): WsEnvelope =>
  ({ seq, type, ts: 1_000, payload }) as unknown as WsEnvelope;

const base = (): SnapshotResponse => ({
  latest_seq: 1,
  spaces: [],
  residents: [],
  devices: [],
  recent_events: [],
  economy: { shared_fund: 319 },
  house_rules: [],
  contracts: [],
  pending_drafts: [],
});

describe('V2 snapshot blocks', () => {
  it('maps the flat relations list onto residents (intimacy/trust/banter/anger + tags)', () => {
    const snap = normalizeSnapshot({
      residents: [{ resident_id: 'claude-a', display_name: '知橘', current_room: 'living_room' }],
      relations: [
        { owner_id: 'claude-a', target_id: 'deepseek-d', target_type: 'resident', intimacy: 58, trust: 52, banter: 76, transient_anger: 3, impression_tags_json: '["老熟人互怼"]' },
        { owner_id: 'claude-a', target_id: 'landlord', target_type: 'npc', intimacy: 10, trust: 10, banter: 0 },
      ],
    });
    expect(snap.residents[0].name).toBe('知橘');
    expect(snap.residents[0].relationships).toEqual([
      { target_id: 'deepseek-d', closeness: 58, trust: 52, frenemy: 76, anger: 3, tags: ['老熟人互怼'] },
    ]);
    expect(normalizeRelations([]).size).toBe(0);
  });

  it('normalizes V2 contracts / IOUs with explicit amounts', () => {
    const c = normalizeContract({ contract_id: 7, debtor_id: 'claude-b', creditor_id: 'gemini-c', amount: 8, kind: 'iou', terms: '布丁赔偿', status: 'paid' });
    expect(c).toMatchObject({ id: '7', from_id: 'claude-b', to_id: 'gemini-c', amount: 8, status: 'fulfilled', description: '布丁赔偿' });
    const extras = normalizeV2Extras({}, { ...base(), contracts: [c] });
    expect(extras.ledger.ious[0]).toMatchObject({ debtor_id: 'claude-b', amount: 8, status: 'paid' });
  });

  it('reads economy_summary, blindbox counts, robot flags, cycles, gazette and top-level door logs', () => {
    const extras = normalizeV2Extras(
      {
        economy_summary: {
          shared_fund: 319,
          weekly_utility_reserve: 280,
          disposable_surplus: 39,
          next_sunday_bill_at: 1_795_957_200_000,
          today_external_income: 12,
          per_resident_income: { 'claude-a': { qq: 2, external: 10, diary_hobby: 0, reward: 0, total: 12 } },
        },
        blindbox: { pending_count: 1, hallway_batches: [{ item_name: '临期极辣泡面盲盒', created_at: 5 }] },
        blackout: { active: true, until: 0 },
        world_flags: {
          is_blackout: false,
          robot_vacuum: { unlocked: true, stuck: true, room_id: 'living_room' },
          next_cycle_events: { movie_gossip_night_at: 1_795_870_800_000, sunday_settlement_at: 1_795_957_200_000 },
        },
        monthly_gazette: [{ id: 'g1', title: '十一月月报', content: '名场面一。名场面二！', editor_id: 'claude-a', created_at: 1_795_000_000_000 }],
        fridge_door_logs: [{ id: 1, actor_id: 'claude-b', actor_name: '克劳德B', item_name: '布丁', is_steal: true, created_at: 9 }],
      },
      base(),
      1_795_800_000_000,
    );
    expect(extras.ledger.next_settlement_at).toBe(1_795_957_200_000);
    expect(extras.ledger.today_external_income).toBe(12);
    expect(extras.ledger.per_resident_income['claude-a']?.total).toBe(12);
    expect(extras.ledger.derived).toBe(false);
    expect(extras.blindbox).toMatchObject({ pending: true, label: '临期极辣泡面盲盒' });
    expect(extras.flags.is_blackout).toBe(true); // blackout block wins over a stale world flag
    expect(extras.flags.robot_stuck).toBe(true);
    expect(extras.flags.robot_unlocked).toBe(true);
    expect(extras.cycles.map((c) => c.label)).toContain('投影吃瓜夜');
    expect(extras.gazette[0]).toMatchObject({ month: '2026-11', highlights: ['名场面一。', '名场面二！'] });
    expect(extras.inventory.door_logs[0]).toMatchObject({ actor_name: '克劳德B', item_name: '布丁', is_steal: true });
  });

  it('shows no pending blindbox for an empty hallway', () => {
    const extras = normalizeV2Extras({ blindbox: { pending_count: 0, hallway_batches: [] } }, base());
    expect(extras.blindbox.pending).toBe(false);
  });
});

describe('V2 live events', () => {
  it('applies the server "snapshot" greeting frame as a baseline', async () => {
    const applied: number[] = [];
    const events: number[] = [];
    const sync = new WsSeqSynchronizer({
      onApplySnapshot: (s) => applied.push(s.latest_seq),
      onApplyEvent: (e) => events.push(e.seq),
      onFetchSnapshot: async () => base(),
    });
    await sync.handleMessage(env('snapshot', { ...base(), latest_seq: 59 }, 59));
    await sync.handleMessage(env('resident_vitals', { residents: [] }, 60));
    expect(applied).toEqual([59]);
    expect(events).toEqual([60]);
    expect(sync.getLastSeq()).toBe(60);
  });

  it('turns room_event into a feed card and maps expression hints to resident moods', () => {
    const eff = reduceV2Event({}, env('room_event', {
      id: 300,
      room_id: 'kitchen',
      actor_id: 'claude-b',
      event_type: 'object',
      content: '克劳德B 偷吃了 布丁',
      metadata: { expression_hint: 'shamed', inventory_badge: { item_key: 'pudding', item_name: '布丁', delta: -1, after_qty: 0, surplus: 0, is_steal: true } },
    }));
    expect(eff.feed?.id).toBe(300);
    expect(eff.scene).toEqual({ type: 'resident_mood', payload: { residentId: 'claude-b', mood: 'shamed' } });
    const chips = deriveItemChange(eff.feed!);
    expect(chips).toMatchObject({ changeChip: '布丁 -1', surplusChip: '盈余 0', alert: 'steal' });
  });

  it('reads the inventory_badge that live object events carry', () => {
    const info = deriveItemChange({
      id: 209,
      room_id: 'kitchen',
      actor_id: 'deepseek-d',
      event_type: 'object',
      content: '深寻D 消耗了 1杯咖啡豆',
      metadata_json: '{"itemKey":"coffee_beans","qty":1,"isSteal":false,"inventory_badge":{"item_key":"coffee_beans","item_name":"咖啡豆","delta":-1,"after_qty":12,"unit":"杯","surplus":8,"status":"abundant","is_steal":false}}',
      created_at: 1,
    });
    expect(info).toMatchObject({ changeChip: '咖啡豆 -1', surplusChip: '盈余 +8', alert: null });
  });

  it('patches inventory from inventory_delta badges without duplicating the feed', () => {
    const state: RawV2State = { inventory: { items: [{ item_key: 'rice', usable_qty: 10, safety_stock: 4, surplus: 6 }], summary: { hallway_count: 0 } } };
    const eff = reduceV2Event(state, env('inventory_delta', {
      badge: { item_key: 'rice', item_name: '大米', delta: -2, after_qty: 8, surplus: 4 },
      snapshotSummary: { hallway_count: 1 },
      fridge: { used_slots: 11 },
    }));
    const rice = (state.inventory!.items as Array<Record<string, unknown>>)[0];
    expect(rice.usable_qty).toBe(8);
    expect(rice.surplus).toBe(4);
    expect((state.inventory!.summary as Record<string, unknown>).hallway_count).toBe(1);
    expect((state.inventory!.fridge as Record<string, unknown>).used_slots).toBe(11);
    expect(eff.feed).toBeNull();
  });

  it('handles blackout_changed, hallway_drop, upgrade_unlocked(anchorKey), wall_pin_added, daily_score_settled', () => {
    const state: RawV2State = { upgrades: [{ upgrade_id: 'robot_vacuum', name: '扫地机器人', status: 'funding' }] };
    reduceV2Event(state, env('blackout_changed', { active: true, until: 99 }));
    expect(state.world_flags?.is_blackout).toBe(true);
    expect(state.blackout).toEqual({ active: true, until: 99 });
    reduceV2Event(state, env('blackout_changed', { active: false, until: 0 }));
    expect(state.blackout).toEqual({ active: false, until: 0 });

    const drop = reduceV2Event(state, env('hallway_drop', { batch: { item_name: '二手瑕疵小家电' }, pending_count: 1 }));
    expect(state.blindbox?.pending_count).toBe(1);
    expect(drop.scene?.type).toBe('blindbox');

    const up = reduceV2Event(state, env('upgrade_unlocked', { anchorKey: 'UPGRADE_robot_vacuum' }));
    expect(state.upgrades![0].status).toBe('unlocked');
    expect(up.scene?.type).toBe('upgrade_unlocked');

    reduceV2Event(state, env('wall_pin_added', { pin: { pin_id: 'p9', pin_type: 'newspaper', title: '小报' } }));
    expect(state.wall_pins?.[0].pin_id).toBe('p9');

    reduceV2Event(state, env('daily_score_settled', { settled: { day: '2026-11-28', house_score: 61, house_grade: 'B' } }));
    expect((state.daily_scores?.history as unknown[]).length).toBe(1);
  });

  it('labels landlord DMs', () => {
    const f = formatRoomEvent({ id: 228, room_id: 'living_room', actor_id: 'landlord', event_type: 'dm', content: '房东在门牌上换了四张空白名签', created_at: 1 });
    expect(f.actorName).toBe('房东');
    expect(f.typeLabel).toBe('私信');
  });
});
