import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { ResidentState, WsEnvelope } from '@/api/types';
import { normalizeResident } from '@/api/normalize';
import {
  agoLabel,
  dopamineKindLabel,
  dopamineLabel,
  extractDopamineState,
  feelingHints,
  moodBaseline,
  moodDrift,
  moodLabel,
} from '@/api/emotion';
import { extractWorkState } from '@/api/v28-work';
import { useWorldStore } from '@/stores/world';

const ev = (seq: number, type: string, payload: Record<string, unknown>): WsEnvelope => ({ seq, type, ts: Date.now(), payload }) as unknown as WsEnvelope;

describe('emotion: dopamine fields', () => {
  it('extracts only the keys the backend sent, clamps and cleans them', () => {
    expect(extractDopamineState({ energy: 50 })).toEqual({});
    const s = extractDopamineState({
      dopamine: 112,
      dopamine_baseline: '48.5',
      dopamine_label: ' 兴奋 ',
      anticipation: ['手作「小鸭」等房东审批', 3, '', '众筹「花架」凑齐', '心愿「灯」等房东批', 'x'],
      dopamine_last: { kind: 'craft_approved', delta: 12.34, at: 1000 },
    });
    expect(s.dopamine).toBe(100);
    expect(s.dopamine_baseline).toBe(48.5);
    expect(s.dopamine_label).toBe('兴奋');
    expect(s.anticipation).toEqual(['手作「小鸭」等房东审批', '众筹「花架」凑齐', '心愿「灯」等房东批']);
    expect(s.dopamine_last).toEqual({ kind: 'craft_approved', delta: 12.34, at: 1000 });
    expect(extractDopamineState({ dopamine_last: null }).dopamine_last).toBeNull();
    expect(extractDopamineState({ dopamine_last: { kind: 'x' } }).dopamine_last).toBeNull();
  });

  it('rides through extractWorkState and normalizeResident (live backend shape)', () => {
    expect(extractWorkState({ dopamine: 52.1, anticipation: [] })).toEqual({ dopamine: 52.1, anticipation: [] });
    const r = normalizeResident({
      resident_id: 'gemini-c',
      display_name: '青禾',
      model_provider: 'gemini_api',
      current_room: 'living_room',
      activity: 'idle',
      mood: -39.3,
      happiness: 27.8,
      dopamine: 31.1,
      dopamine_baseline: 34,
      dopamine_label: '有点空落',
      anticipation: ['手作「藤编杯垫」等房东审批'],
      dopamine_last: { kind: 'craft_made', delta: 4.5, at: 5 },
    } as unknown as Record<string, unknown>);
    expect(r.dopamine).toBeCloseTo(31.1);
    expect(r.dopamine_label).toBe('有点空落');
    expect(r.anticipation).toHaveLength(1);
    expect(r.dopamine_last?.kind).toBe('craft_made');
  });

  it('labels mirror the backend thresholds', () => {
    expect(dopamineLabel(80)).toBe('兴奋');
    expect(dopamineLabel(65)).toBe('干劲足');
    expect(dopamineLabel(20)).toBe('提不起劲');
    expect(dopamineLabel(40, 55)).toBe('有点空落');
    expect(dopamineLabel(46)).toBe('平稳');
    expect(dopamineKindLabel('goal_achieved')).toBe('心愿达成');
    expect(dopamineKindLabel('mystery_kind')).toBe('mystery_kind');
  });
});

describe('emotion: mood', () => {
  it('baseline follows happiness exactly like backend vitals.mjs', () => {
    expect(moodBaseline(55)).toBe(0);
    expect(moodBaseline(80)).toBe(15);
    expect(moodBaseline(0)).toBe(-25);
    expect(moodBaseline(100)).toBe(25);
    expect(moodBaseline(undefined)).toBeNull();
  });

  it('drift direction and labels', () => {
    expect(moodDrift(49.8, 13)).toBe('down');
    expect(moodDrift(-39.6, -16.4)).toBe('up');
    expect(moodDrift(14, 13)).toBe('steady');
    expect(moodDrift(10, null)).toBeNull();
    expect(moodLabel(40)).toBe('特别开心');
    expect(moodLabel(0)).toBe('平平常常');
    expect(moodLabel(-40)).toBe('很难过');
  });

  it('feeling hints use the backend implicit-hint thresholds', () => {
    expect(feelingHints({ boredom: 96, social: 100, hunger: 70, energy: 80 })).toEqual(['闲得发慌，特别想找点有意思的事做']);
    expect(feelingHints({ boredom: 10, social: 15 })).toEqual(['今天聊得有点累了，更想一个人安静待会儿']);
    expect(feelingHints({ boredom: 10, social: 60, hunger: 80, energy: 80 })).toEqual([]);
  });

  it('ago labels', () => {
    const now = 10 * 86400_000;
    expect(agoLabel(now - 20_000, now)).toBe('刚刚');
    expect(agoLabel(now - 12 * 60_000, now)).toBe('12 分钟前');
    expect(agoLabel(now - 3 * 3600_000, now)).toBe('3 小时前');
    expect(agoLabel(now - 2 * 86400_000, now)).toBe('2 天前');
    expect(agoLabel(0, now)).toBe('');
  });
});

describe('emotion: store WS handling', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('vitals ticks update dopamine; ticks without the keys leave it alone', () => {
    const store = useWorldStore();
    store.residents = [
      { resident_id: 'claude-a', name: '知橘', model_kind: 'claude_bridge', enabled: true, room_id: 'living_room', activity: 'idle', energy: 80, hunger: 70, social: 70, boredom: 20, mood: 10, pocket_money: 40, dopamine: 45 } as ResidentState,
    ];
    store.handleWsEvent(ev(1, 'resident_vitals', { residents: [{ resident_id: 'claude-a', mood: 48.7, dopamine: 52.9, dopamine_baseline: 50, dopamine_label: '平稳', anticipation: ['众筹「花架」凑齐'] }] }));
    let a = store.residents[0];
    expect(a.mood).toBeCloseTo(48.7);
    expect(a.dopamine).toBeCloseTo(52.9);
    expect(a.anticipation).toEqual(['众筹「花架」凑齐']);
    store.handleWsEvent(ev(2, 'resident_vitals', { residents: [{ resident_id: 'claude-a', energy: 70 }] }));
    a = store.residents[0];
    expect(a.dopamine).toBeCloseTo(52.9);
    expect(a.dopamine_label).toBe('平稳');
  });
});
