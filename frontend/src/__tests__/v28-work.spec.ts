import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { ResidentState, WsEnvelope } from '@/api/types';
import { normalizeResident } from '@/api/normalize';
import {
  displayActivity,
  extractWorkState,
  goalProgress,
  happinessDrags,
  happinessLabel,
  isWorkingActivity,
  JOB_META,
  normalizeLifeGoal,
  normalizeWorkBoard,
  shiftMinutesLeft,
  workSpotWaypoint,
} from '@/api/v28-work';
import { buildMockWorkBoard, newMockWorkLedger, seedMockWorkState, settleMockShift } from '@/api/mock-v28';
import { activityBase, activityClip } from '@/scene/activities';
import { TOWN_WAYPOINTS, TOWN_EDGES, VENUE_SPOT_WAYPOINTS } from '@/scene/town/town-spec';
import { useWorldStore } from '@/stores/world';

const ev = (seq: number, type: string, payload: Record<string, unknown>): WsEnvelope => ({ seq, type, ts: Date.now(), payload }) as unknown as WsEnvelope;

const baseResident = (id: string, extra: Partial<ResidentState> = {}): ResidentState =>
  ({
    resident_id: id,
    name: id,
    model_kind: 'claude_bridge',
    enabled: true,
    room_id: 'living_room',
    activity: 'idle',
    energy: 80,
    hunger: 70,
    social: 70,
    boredom: 20,
    mood: 10,
    pocket_money: 40,
    venue_id: 'apartment',
    ...extra,
  }) as ResidentState;

describe('v2.8 work & happiness: normalizers', () => {
  it('only extracts the keys the backend sent (older backends leave the resident untouched)', () => {
    expect(extractWorkState({ energy: 50 })).toEqual({});
    const s = extractWorkState({
      happiness: 61.37,
      happiness_parts: { basics: 80, mood: 55, calm: 140, security: '20', junk: 5 },
      work: null,
      life_goal: null,
    });
    expect(s.happiness).toBeCloseTo(61.37);
    expect(s.happiness_parts).toEqual({ basics: 80, mood: 55, calm: 100, security: 20 });
    expect(s.work).toBeNull();
    expect(s.life_goal).toBeNull();
  });

  it('normalizes a resident row from the real snapshot shape', () => {
    const r = normalizeResident({
      resident_id: 'claude-a',
      display_name: '知橘',
      model_provider: 'claude_bridge',
      current_room: 'living_room',
      activity: 'working:parcel_sorter',
      wallet: 52.3,
      venue_id: 'parcel_station',
      happiness: 58.2,
      happiness_parts: { basics: 70, mood: 55, calm: 80, security: 40, fulfilment: 50, leisure: 60 },
      work: { job_id: 'parcel_sorter', job_name: '快递驿站分拣', venue_id: 'parcel_station', started_at: 1000, ends_at: 2_401_000 },
      life_goal: { kind: 'buy_item', title: '买「复古黑胶唱机」', item_key: 'vinyl_player', target: 128, note: '', status: 'active', set_at: 1, achieved_at: null, progress: 0.41 },
    } as unknown as Record<string, unknown>);
    expect(r.happiness).toBeCloseTo(58.2);
    expect(r.work?.venue_id).toBe('parcel_station');
    expect(r.life_goal?.progress).toBe(0.41);
    expect(r.venue_id).toBe('parcel_station');
  });

  it('rejects malformed goals and fills sensible titles', () => {
    expect(normalizeLifeGoal({ kind: 'nope' })).toBeNull();
    expect(normalizeLifeGoal(null)).toBeNull();
    const g = normalizeLifeGoal({ kind: 'save_money', target: 200 });
    expect(g?.title).toBe('攒够 ¥200');
    expect(g?.status).toBe('active');
  });

  it('labels, drags, progress and countdown', () => {
    expect(happinessLabel(85)).toBe('很幸福');
    expect(happinessLabel(30)).toBe('过得不开心');
    expect(happinessDrags({ basics: 80, security: 20, calm: 45, mood: 30 })).toEqual(['security', 'mood']);
    expect(happinessDrags(undefined)).toEqual([]);
    const goal = normalizeLifeGoal({ kind: 'save_money', target: 200, status: 'active' });
    expect(goalProgress(goal, 50)).toBe(0.25);
    expect(goalProgress({ ...goal!, status: 'achieved' }, 0)).toBe(1);
    expect(shiftMinutesLeft({ job_id: 'x', job_name: 'x', venue_id: 'x', started_at: 0, ends_at: 10 * 60_000 }, 61_000)).toBe(9);
    expect(shiftMinutesLeft(null, 0)).toBeNull();
  });

  it('display + scene helpers know the working:<job> activity', () => {
    expect(isWorkingActivity('working:cafe_helper')).toBe(true);
    expect(isWorkingActivity('outing:night_market')).toBe(false);
    expect(displayActivity('working:parcel_sorter')).toBe('快递驿站分拣中');
    expect(displayActivity('reading')).toBe('reading');
    expect(activityBase('working:flea_vendor')).toBe('working');
    expect(activityClip('working:flea_vendor')).toBe('focused');
    expect(workSpotWaypoint({ activity: 'working:cafe_helper' })).toBe('WP_cafe_bar_1');
    expect(workSpotWaypoint({ activity: 'idle', work: null })).toBeNull();
  });

  it('every job venue has town standing spots and every job station is a linked town waypoint', () => {
    const linked = new Set(TOWN_EDGES.flat());
    for (const job of Object.values(JOB_META)) {
      expect(VENUE_SPOT_WAYPOINTS[job.venue_id]?.length, job.venue_id).toBeGreaterThan(0);
      for (const wp of [...VENUE_SPOT_WAYPOINTS[job.venue_id], job.spot]) {
        expect(TOWN_WAYPOINTS[wp], wp).toBeDefined();
        expect(linked.has(wp), `${wp} reachable`).toBe(true);
      }
    }
  });

  it('normalizes the /api/work board', () => {
    const b = normalizeWorkBoard({
      ts: 5,
      rules: { max_shifts_per_day: 3 },
      jobs: [{ job_id: 'cafe_helper', name: '咖啡馆帮工', venue_id: 'cafe_corner', hours: '08:00-22:00', open_now: true, wage_range: [14, 18] }],
      residents: [{ resident_id: 'claude-a', display_name: '知橘', wallet: 30, happiness: 70, shifts_today: 1, jobs: [{ job_id: 'cafe_helper', level: 2, shifts: 3 }] }],
      recent_shifts: [{ resident_id: 'claude-a', job_id: 'cafe_helper', wage: 16.5 }],
    });
    expect(b?.jobs[0].open_now).toBe(true);
    expect(b?.residents[0].happiness_label).toBe('挺满足');
    expect(b?.residents[0].jobs[0].level).toBe(2);
    expect(b?.recent_shifts[0].job_name).toBe('咖啡馆帮工');
    expect(normalizeWorkBoard({})).toBeNull();
  });
});

describe('v2.8 work & happiness: store WS handling', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('shift started -> working at the venue; shift ended -> wage in wallet, still at the venue', () => {
    const store = useWorldStore();
    store.residents = [baseResident('claude-b'), baseResident('claude-a')];
    store.handleWsEvent(ev(1, 'work.shift_started', { resident_id: 'claude-b', job_id: 'parcel_sorter', job_name: '快递驿站分拣', venue_id: 'parcel_station', activity: 'working:parcel_sorter', started_at: 1, ends_at: 2 }));
    let b = store.residents.find((r) => r.resident_id === 'claude-b')!;
    expect(b.activity).toBe('working:parcel_sorter');
    expect(b.work?.job_id).toBe('parcel_sorter');
    expect(b.venue_id).toBe('parcel_station');

    const feedBefore = store.recentEvents.length;
    store.handleWsEvent(ev(2, 'resident.venue_moved', { resident_id: 'claude-b', from_venue_id: 'apartment', to_venue_id: 'parcel_station', room_id: null }));
    expect(store.recentEvents.length).toBe(feedBefore);
    b = store.residents.find((r) => r.resident_id === 'claude-b')!;
    expect(b.outing ?? null).toBeNull();

    store.handleWsEvent(ev(3, 'work.shift_ended', { resident_id: 'claude-b', job_id: 'parcel_sorter', wage: 21.4, wallet: 61.4, activity: 'idle' }));
    b = store.residents.find((r) => r.resident_id === 'claude-b')!;
    expect(b.work).toBeNull();
    expect(b.activity).toBe('idle');
    expect(b.pocket_money).toBe(61.4);
    expect(b.venue_id).toBe('parcel_station');
  });

  it('vitals ticks carry happiness; goal updates replace the goal', () => {
    const store = useWorldStore();
    store.residents = [baseResident('claude-a', { happiness: 50 })];
    store.handleWsEvent(ev(1, 'resident_vitals', { residents: [{ resident_id: 'claude-a', energy: 60, happiness: 66.6, happiness_parts: { security: 30 } }] }));
    let a = store.residents[0];
    expect(a.happiness).toBeCloseTo(66.6);
    expect(a.happiness_parts?.security).toBe(30);
    // a tick without the keys leaves them alone
    store.handleWsEvent(ev(2, 'resident_vitals', { residents: [{ resident_id: 'claude-a', energy: 59 }] }));
    a = store.residents[0];
    expect(a.happiness).toBeCloseTo(66.6);

    store.handleWsEvent(ev(3, 'resident.goal_updated', { resident_id: 'claude-a', goal: { kind: 'save_money', title: '攒够 ¥80', target: 80, status: 'achieved' }, achieved: true }));
    expect(store.residents[0].life_goal?.status).toBe('achieved');
  });
});

describe('v2.8 mock', () => {
  it('seeds happiness, settles a shift into the wallet and builds a board', () => {
    const residents = [baseResident('claude-a'), baseResident('claude-b')];
    seedMockWorkState(residents, 1000);
    expect(residents[0].life_goal?.kind).toBe('buy_item');
    const ledger = newMockWorkLedger();
    residents[1].work = { job_id: 'parcel_sorter', job_name: '快递驿站分拣', venue_id: 'parcel_station', started_at: 0, ends_at: 1 };
    residents[1].activity = 'working:parcel_sorter';
    const row = settleMockShift(residents[1], ledger);
    expect(row && row.wage >= 18 && row.wage <= 22).toBe(true);
    expect(residents[1].pocket_money).toBeCloseTo(40 + (row?.wage ?? 0));
    expect(residents[1].activity).toBe('idle');
    const board = buildMockWorkBoard(residents, ledger);
    expect(board.jobs).toHaveLength(5);
    expect(board.recent_shifts).toHaveLength(1);
  });
});
