import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { normalizeResident, normalizeSnapshot } from '@/api/normalize';
import type { SnapshotResponse, WsEnvelope } from '@/api/types';
import { MockWorldAdapter } from '@/api/mock-adapter';
import {
  extractInnerLife,
  isQuietNow,
  isStressed,
  isThoughtActive,
  normalizeInnerThought,
  normalizeIntentions,
  normalizeTemperament,
  stressGlowLevel,
  THOUGHT_BUBBLE_MAX_MS,
  THOUGHT_BUBBLE_MIN_MS,
  THOUGHT_FADE_MS,
  THOUGHT_TTL_MS,
  ThoughtBubbleTracker,
  thoughtBubbleDurationMs,
  thoughtBubbleOpacity,
} from '@/scene/avatar/inner-life';

const NOW = 1_764_300_000_000;
const MIN = 60_000;

describe('inner thought validity (15 min, not while asleep)', () => {
  const thought = (ageMs: number, text = '要不要先别提了') => ({ text, at: NOW - ageMs });

  it('is shown up to 15 minutes after `at`, hidden after', () => {
    expect(isThoughtActive(thought(0), 'chatting', NOW)).toBe(true);
    expect(isThoughtActive(thought(14 * MIN), 'chatting', NOW)).toBe(true);
    expect(isThoughtActive(thought(THOUGHT_TTL_MS), 'chatting', NOW)).toBe(true);
    expect(isThoughtActive(thought(THOUGHT_TTL_MS + 1), 'chatting', NOW)).toBe(false);
    expect(isThoughtActive(thought(30 * MIN), 'chatting', NOW)).toBe(false);
  });

  it('is never shown while sleeping', () => {
    expect(isThoughtActive(thought(1_000), 'sleeping', NOW)).toBe(false);
    expect(isThoughtActive(thought(1_000), '睡觉', NOW)).toBe(false);
    expect(isThoughtActive(thought(1_000), 'browsing', NOW)).toBe(true);
  });

  it('accepts unix seconds and ISO / SQLite timestamps', () => {
    expect(isThoughtActive({ text: 'x', at: Math.floor((NOW - 2 * MIN) / 1000) }, 'idle', NOW)).toBe(true);
    expect(isThoughtActive({ text: 'x', at: new Date(NOW - 2 * MIN).toISOString() }, 'idle', NOW)).toBe(true);
    expect(isThoughtActive({ text: 'x', at: new Date(NOW - 20 * MIN).toISOString() }, 'idle', NOW)).toBe(false);
  });

  it('missing / empty / malformed thoughts are simply not shown', () => {
    expect(isThoughtActive(undefined, 'idle', NOW)).toBe(false);
    expect(isThoughtActive(null, 'idle', NOW)).toBe(false);
    expect(isThoughtActive({ text: '   ', at: NOW }, 'idle', NOW)).toBe(false);
    expect(isThoughtActive({ text: 'x', at: 'not a date' }, 'idle', NOW)).toBe(false);
  });
});

describe('thought bubble lifetime (12-18 s, fades out, then a corner badge)', () => {
  it('duration grows with the text but stays within 12-18 s', () => {
    expect(thoughtBubbleDurationMs('')).toBe(THOUGHT_BUBBLE_MIN_MS);
    expect(thoughtBubbleDurationMs('短')).toBeGreaterThanOrEqual(12_000);
    expect(thoughtBubbleDurationMs('这是一句稍微长一点的心里话')).toBeGreaterThan(thoughtBubbleDurationMs('短'));
    expect(thoughtBubbleDurationMs('很'.repeat(200))).toBe(THOUGHT_BUBBLE_MAX_MS);
    expect(THOUGHT_BUBBLE_MIN_MS).toBe(12_000);
    expect(THOUGHT_BUBBLE_MAX_MS).toBe(18_000);
  });

  it('opacity is 1, then fades linearly over the last stretch, then 0', () => {
    const d = 15_000;
    expect(thoughtBubbleOpacity(0, d)).toBe(1);
    expect(thoughtBubbleOpacity(d - THOUGHT_FADE_MS, d)).toBe(1);
    expect(thoughtBubbleOpacity(d - THOUGHT_FADE_MS / 2, d)).toBeCloseTo(0.5, 5);
    expect(thoughtBubbleOpacity(d, d)).toBe(0);
    expect(thoughtBubbleOpacity(d + 5_000, d)).toBe(0);
  });

  it('tracker: bubble -> fading -> badge -> gone at 15 min; re-delivery does not restart', () => {
    const tr = new ThoughtBubbleTracker();
    const t = { text: '咖啡豆只剩半袋', at: NOW };
    const dur = thoughtBubbleDurationMs(t.text);

    expect(tr.view('a', t, 'idle', NOW)).toMatchObject({ mode: 'bubble', opacity: 1, text: t.text });
    const fading = tr.view('a', t, 'idle', NOW + dur - 400);
    expect(fading.mode).toBe('bubble');
    expect(fading.opacity).toBeGreaterThan(0);
    expect(fading.opacity).toBeLessThan(1);
    expect(tr.view('a', t, 'idle', NOW + dur).mode).toBe('badge');
    // The same thought again (snapshot refresh / vitals tick) keeps the badge
    expect(tr.view('a', { ...t }, 'idle', NOW + dur + 30_000).mode).toBe('badge');
    expect(tr.view('a', t, 'idle', NOW + THOUGHT_TTL_MS + 1).mode).toBe('none');
  });

  it('tracker: a new thought pops a fresh bubble; speaking collapses it to the badge', () => {
    const tr = new ThoughtBubbleTracker();
    tr.view('a', { text: '旧念头', at: NOW }, 'idle', NOW);
    expect(tr.view('a', { text: '旧念头', at: NOW }, 'idle', NOW + 20_000).mode).toBe('badge');
    expect(tr.view('a', { text: '新念头', at: NOW + 20_000 }, 'idle', NOW + 20_000)).toMatchObject({ mode: 'bubble', opacity: 1 });
    tr.collapse('a', NOW + 21_000);
    expect(tr.view('a', { text: '新念头', at: NOW + 20_000 }, 'idle', NOW + 21_000).mode).toBe('badge');
    // Residents are tracked independently
    expect(tr.view('b', { text: '新念头', at: NOW + 20_000 }, 'idle', NOW + 21_000).mode).toBe('bubble');
  });

  it('tracker: nothing while sleeping; a thought first seen asleep still pops once she wakes (within 15 min)', () => {
    const tr = new ThoughtBubbleTracker();
    const t = { text: '再熬一会儿就去睡', at: NOW };
    expect(tr.view('d', t, 'sleeping', NOW).mode).toBe('none');
    expect(tr.view('d', t, 'reading', NOW + 5 * MIN).mode).toBe('bubble');
    expect(tr.view('d', t, 'sleeping', NOW + 5 * MIN + 1_000).mode).toBe('none');
  });
});

describe('quiet period and stress markers', () => {
  it('quiet only while quiet_until is in the future and she is awake', () => {
    expect(isQuietNow(NOW + 10 * MIN, 'reading', NOW)).toBe(true);
    expect(isQuietNow(NOW - 1, 'reading', NOW)).toBe(false);
    expect(isQuietNow(NOW, 'reading', NOW)).toBe(false);
    expect(isQuietNow(NOW + 10 * MIN, 'sleeping', NOW)).toBe(false);
    expect(isQuietNow(Math.floor((NOW + 10 * MIN) / 1000), 'reading', NOW)).toBe(true); // unix seconds
    expect(isQuietNow(null, 'reading', NOW)).toBe(false);
    expect(isQuietNow(undefined, 'reading', NOW)).toBe(false);
    expect(isQuietNow('garbage', 'reading', NOW)).toBe(false);
  });

  it('stress >= 60 is agitated; glow strength 0.4 -> 1 from 60 to 100', () => {
    expect(isStressed(59.9)).toBe(false);
    expect(isStressed(60)).toBe(true);
    expect(isStressed(95)).toBe(true);
    expect(isStressed(undefined)).toBe(false);
    expect(isStressed(Number.NaN)).toBe(false);
    expect(isStressed('80')).toBe(false);
    expect(stressGlowLevel(30)).toBe(0);
    expect(stressGlowLevel(60)).toBeCloseTo(0.4, 5);
    expect(stressGlowLevel(100)).toBeCloseTo(1, 5);
    expect(stressGlowLevel(140)).toBeCloseTo(1, 5);
  });
});

describe('backward compatibility: missing / odd inner-life fields', () => {
  const oldRow = { resident_id: 'deepseek-d', name: '深寻D', model_kind: 'deepseek_api', room_id: 'study', activity: 'browsing' };

  it('an old resident row normalizes with none of the new keys and shows nothing', () => {
    const res = normalizeResident(oldRow);
    for (const key of ['inner_thought', 'stress', 'quiet_until', 'open_intentions', 'temperament']) {
      expect(key in res).toBe(false);
    }
    expect(isThoughtActive(res.inner_thought, res.activity, NOW)).toBe(false);
    expect(isQuietNow(res.quiet_until, res.activity, NOW)).toBe(false);
    expect(isStressed(res.stress)).toBe(false);
    expect(new ThoughtBubbleTracker().view('deepseek-d', res.inner_thought, res.activity, NOW).mode).toBe('none');
  });

  it('a new resident row is normalized (JSON strings, seconds, aliases, bad items dropped)', () => {
    const res = normalizeResident({
      ...oldRow,
      inner_thought: JSON.stringify({ text: ' 账还差一笔 ', at: NOW - MIN, stress: 140 }),
      stress: '72',
      quiet_until: Math.floor((NOW + 5 * MIN) / 1000),
      open_intentions: [{ id: 7, topic: '对账', tension: 66 }, { id: 8 }, '回帖', null],
      temperament: { sensitivity: 0.4, trait_tags: '较真，慢热、守序' },
    });
    expect(res.inner_thought).toEqual({ text: '账还差一笔', at: NOW - MIN, stress: 100 });
    expect(res.stress).toBe(72);
    expect(res.quiet_until).toBe(Math.floor((NOW + 5 * MIN) / 1000) * 1000);
    expect(res.open_intentions).toEqual([
      { id: 7, topic: '对账', tension: 66 },
      { id: 'i-2', topic: '回帖' },
    ]);
    expect(res.temperament).toEqual({ sensitivity: 0.4, trait_tags: ['较真', '慢热', '守序'] });
  });

  it('null / garbage values never throw', () => {
    expect(normalizeInnerThought(null)).toBeNull();
    expect(normalizeInnerThought('{broken')).toBeNull();
    expect(normalizeInnerThought({ text: 'no time' })).toBeNull();
    expect(normalizeIntentions(undefined)).toEqual([]);
    expect(normalizeIntentions({ not: 'a list' })).toEqual([]);
    expect(normalizeTemperament(42)).toBeUndefined();
    expect(normalizeTemperament({})).toEqual({ trait_tags: [] });
    expect(extractInnerLife({ inner_thought: null, quiet_until: null })).toEqual({ inner_thought: null, quiet_until: null });
  });

  it('a partial vitals tick only carries the keys it has (never wipes the snapshot values)', () => {
    expect(extractInnerLife({ resident_id: 'claude-a', energy: 50 })).toEqual({});
    expect(extractInnerLife({ stress: 61 })).toEqual({ stress: 61 });
  });

  it('the Mock snapshot demos every field, and one resident keeps the old shape', () => {
    const snap = normalizeSnapshot(new MockWorldAdapter(() => {}).getSnapshot());
    const byId = new Map(snap.residents.map((r) => [r.resident_id, r]));
    const now = Date.now();
    expect(isThoughtActive(byId.get('claude-a')!.inner_thought, byId.get('claude-a')!.activity, now)).toBe(true);
    expect(isStressed(byId.get('claude-b')!.stress)).toBe(true);
    expect(isQuietNow(byId.get('gemini-c')!.quiet_until, byId.get('gemini-c')!.activity, now)).toBe(true);
    // gemini-c's thought is 30 min old: expired
    expect(isThoughtActive(byId.get('gemini-c')!.inner_thought, byId.get('gemini-c')!.activity, now)).toBe(false);
    expect(byId.get('claude-a')!.temperament?.trait_tags?.length).toBeGreaterThan(0);
    expect(byId.get('claude-a')!.open_intentions?.length).toBeGreaterThan(0);
    expect('inner_thought' in byId.get('deepseek-d')!).toBe(false);
  });
});

// ---------------------------------------------------------------- store: WS `resident_thought` + vitals tick

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  onopen: ((ev?: unknown) => unknown) | null = null;
  onmessage: ((ev: { data: string }) => unknown) | null = null;
  onclose: ((ev?: unknown) => unknown) | null = null;
  onerror: ((ev?: unknown) => unknown) | null = null;
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  close(): void {
    this.readyState = 3;
  }
  send(): void {}
  serverOpen(): unknown {
    this.readyState = 1;
    return this.onopen?.();
  }
  push(frame: WsEnvelope): unknown {
    return this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

function snapWithResidents(seq: number): SnapshotResponse {
  return {
    latest_seq: seq,
    spaces: [],
    residents: [
      { resident_id: 'claude-a', name: '克劳德A', model_kind: 'claude_bridge', room_id: 'living_room', activity: 'chatting', stress: 40 },
      { resident_id: 'deepseek-d', name: '深寻D', model_kind: 'deepseek_api', room_id: 'study', activity: 'browsing' },
    ] as unknown as SnapshotResponse['residents'],
    devices: [],
    recent_events: [],
    economy: { shared_fund: 0 },
    house_rules: [],
    contracts: [],
    pending_drafts: [],
  };
}

describe('world store (Live): resident_thought and inner-life vitals', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      location: { protocol: 'http:', host: 'localhost:5173', search: '' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => snapWithResidents(10), text: async () => '' })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('a thought event sets inner_thought + stress, lands in the feed once, and an old-style tick leaves it alone', async () => {
    setActivePinia(createPinia());
    const { useWorldStore } = await import('@/stores/world');
    const store = useWorldStore();
    store.configureConnection({ mode: 'direct', baseUrl: 'http://backend:3456', token: 'tok', perfProfile: 'standard' }, { persist: false });
    const sock = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
    await sock.serverOpen();
    await vi.runOnlyPendingTimersAsync();
    expect(store.residents.map((r) => r.resident_id)).toEqual(['claude-a', 'deepseek-d']);

    const now = Date.now();
    const scene: string[] = [];
    store.onSceneEvent((ev) => scene.push(ev.type));
    const frame: WsEnvelope = {
      seq: 11,
      type: 'resident_thought',
      ts: now,
      payload: { id: 501, residentId: 'claude-a', display_name: '克劳德A', thought: '刚才是不是说重了', stress: 66, mood: 'uneasy', room_id: 'living_room', ts: now },
    };
    await sock.push(frame);
    const a = store.residents.find((r) => r.resident_id === 'claude-a')!;
    expect(a.inner_thought).toEqual({ text: '刚才是不是说重了', at: now, stress: 66 });
    expect(a.stress).toBe(66);
    expect(isStressed(a.stress)).toBe(true);
    expect(scene).toContain('thought');
    // mood as a label does not overwrite the numeric mood
    expect(typeof a.mood).toBe('number');
    expect(store.recentEvents.filter((e) => e.event_type === 'resident_thought').map((e) => e.id)).toEqual([501]);

    // Same DB row echoed again -> still one feed row
    await sock.push({ ...frame, seq: 12 });
    expect(store.recentEvents.filter((e) => e.event_type === 'resident_thought')).toHaveLength(1);

    // An old backend tick without the new keys leaves them untouched; a new one updates quiet / intentions
    await sock.push({ seq: 13, type: 'resident_vitals', ts: now + 1, payload: { residents: [{ resident_id: 'claude-a', energy: 50 }] } });
    expect(a.inner_thought?.text).toBe('刚才是不是说重了');
    expect(a.stress).toBe(66);
    await sock.push({
      seq: 14,
      type: 'resident_vitals',
      ts: now + 2,
      payload: { residents: [{ resident_id: 'claude-a', quiet_until: now + 10 * MIN, open_intentions: [{ id: 1, topic: '道歉', tension: 70 }], stress: 30 }] },
    });
    expect(isQuietNow(a.quiet_until, a.activity, now)).toBe(true);
    expect(a.open_intentions).toEqual([{ id: 1, topic: '道歉', tension: 70 }]);
    expect(isStressed(a.stress)).toBe(false);

    // Residents without any new field are unaffected
    const d = store.residents.find((r) => r.resident_id === 'deepseek-d')!;
    expect(d.inner_thought).toBeUndefined();
    expect(d.stress).toBeUndefined();

    // A thought for an unknown resident / without text is ignored without throwing
    await sock.push({ seq: 15, type: 'resident_thought', ts: now + 3, payload: { residentId: 'nobody', thought: '' } });
    expect(store.recentEvents.filter((e) => e.event_type === 'resident_thought')).toHaveLength(1);
    store.stopRuntime();
  });
});
