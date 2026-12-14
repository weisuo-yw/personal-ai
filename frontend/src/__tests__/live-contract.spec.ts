import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeMindReport, normalizeSnapshot, normalizeVenues } from '@/api/normalize';
import { ApiError, TerrariumApiClient } from '@/api/client';

/** 真机联调（2026-12-01）抓到的真实后端形态，已脱敏（仅保留字段名/类型与代表性数值）。 */
const REAL_MIND_REPORT = {
  ok: true,
  seasonKey: '2026-W48',
  days: 7,
  residents: [
    {
      resident_id: 'claude-a',
      display_name: 'A',
      msgs: 22,
      template_rate: 0.1,
      repeat_events: 1,
      dislike_events: 0,
      beg_events: 0,
      bets: { total: 4, resolved: 2, hit_rate: 0.5 },
      insights: {},
      owner_share: 0,
      joined: true,
      intent: '',
      scaffold: 'basic',
    },
    {
      resident_id: 'gemini-c',
      display_name: 'C',
      msgs: 8,
      template_rate: 0.3,
      repeat_events: 0,
      dislike_events: 2,
      beg_events: 1,
      bets: { total: 0, resolved: 0, hit_rate: 0 },
      insights: {},
      owner_share: 0,
      joined: false,
      intent: '',
      scaffold: 'basic',
    },
  ],
  style_distance: 0.9840000000000001,
  generated_at: 1796141177769,
};

describe('live contract: /api/mind-report (真实 V2 形态)', () => {
  it('把 residents[] 汇总为 creation_metrics，且不编造 wish_metrics', () => {
    const r = normalizeMindReport(REAL_MIND_REPORT);
    expect(r.season_key).toBe('2026-W48');
    expect(r.days).toBe(7);
    expect(r.residents).toHaveLength(2);
    expect(r.residents?.[0]).toMatchObject({ resident_id: 'claude-a', bets_total: 4, bets_hit_rate: 0.5 });
    expect(r.creation_metrics).toMatchObject({ total_msgs: 30, repeat_events: 1, dislike_events: 2, beg_events: 1 });
    expect(r.creation_metrics?.avg_template_rate).toBeCloseTo(0.2, 3);
    expect(r.creation_metrics?.style_distance).toBeCloseTo(0.984, 3);
    expect(r.wish_metrics).toBeUndefined();
    expect(r.summary).toContain('2026-W48');
  });

  it('v2.2 约定形态（summary / creation_metrics / wish_metrics）原样保留', () => {
    const r = normalizeMindReport({ summary: 's', creation_metrics: { crafts: 3 }, wish_metrics: { wishes: 5 } });
    expect(r.summary).toBe('s');
    expect(r.creation_metrics).toEqual({ crafts: 3 });
    expect(r.wish_metrics).toEqual({ wishes: 5 });
    expect(r.residents).toBeUndefined();
  });

  it('空 / 异常输入不抛错', () => {
    expect(normalizeMindReport(null)).toEqual({});
    expect(normalizeMindReport('oops')).toEqual({});
    expect(() => normalizeMindReport({ residents: [null, 3, {}] })).not.toThrow();
  });
});

describe('live contract: V2 快照里没有 v2.2 块', () => {
  it('无 weather / venues / placed_decorations 时降级为安全默认值', () => {
    const snap = normalizeSnapshot({
      latest_seq: 4181,
      spaces: [{ room_id: 'balcony', name: '阳台', weather: {}, host_presence: {} }],
      residents: [],
      outing_venues: [
        { venue_id: 'street_cafe', name: '街角咖啡奶茶铺', min_spend: 16, max_spend: 30, unlocked: true, open_now: true, hours: '24h' },
        { venue_id: 'arcade_plaza', name: '电玩抓娃娃厅', unlocked: false, open_now: true, hours: '24h' },
      ],
      decorations: [],
    });
    expect(snap.weather?.renderCondition).toBe('sunny');
    expect(snap.venues?.map((v) => [v.venue_id, v.status])).toEqual([
      ['street_cafe', 'unlocked'],
      ['arcade_plaza', 'locked'],
    ]);
    expect(snap.decorations).toEqual([]);
    expect(normalizeVenues(undefined)).toEqual([]);
  });
});

describe('live contract: client 404 回退与错误消息', () => {
  const calls: string[] = [];
  const respond = (routes: Record<string, { status: number; body: unknown }>) =>
    vi.fn(async (url: string) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '');
      calls.push(path);
      const r = routes[path] ?? { status: 404, body: '<!DOCTYPE html><html><body>Cannot GET</body></html>' };
      const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
      return {
        ok: r.status >= 200 && r.status < 300,
        status: r.status,
        statusText: String(r.status),
        text: async () => text,
        json: async () => JSON.parse(text),
      } as unknown as Response;
    });

  beforeEach(() => {
    calls.length = 0;
    (globalThis as unknown as { window: unknown }).window = globalThis;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('HTML 404 页不会进入 ApiError.message', async () => {
    vi.stubGlobal('fetch', respond({}));
    const c = new TerrariumApiClient('http://x.test', '');
    const err = await c.getWishes().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(404);
    expect(err.message).toBe('HTTP 404 /api/wishes?stage=submitted');
  });

  it('待审场馆 / 天气设置：主路径 404 时回退到备用路径，其他状态码不回退', async () => {
    vi.stubGlobal('fetch', respond({ '/api/venues/pending': { status: 200, body: { items: [{ venue_id: 'v1' }] } }, '/api/settings/weather': { status: 200, body: { ok: true } } }));
    const c = new TerrariumApiClient('http://x.test', '');
    expect(await c.getPendingVenues('pending')).toEqual([{ venue_id: 'v1' }]);
    expect((await c.updateWeatherSettings({ city: '上海' })).ok).toBe(true);
    expect(calls).toEqual(['/api/venues?status=pending', '/api/venues/pending', '/api/weather/settings', '/api/settings/weather']);

    calls.length = 0;
    vi.stubGlobal('fetch', respond({ '/api/weather/settings': { status: 401, body: { error: 'unauthorized' } } }));
    const err = await new TerrariumApiClient('http://x.test', '').updateWeatherSettings({ city: 'x' }).catch((e) => e);
    expect(err.status).toBe(401);
    expect(calls).toEqual(['/api/weather/settings']);
  });

  it('getMindReport 经过归一化', async () => {
    vi.stubGlobal('fetch', respond({ '/api/mind-report': { status: 200, body: REAL_MIND_REPORT } }));
    const r = await new TerrariumApiClient('http://x.test', '').getMindReport();
    expect(r.creation_metrics?.total_msgs).toBe(30);
  });
});

describe('resident.venue_moved：小镇场馆不再被当成 outing（否则居民只会在门口消失）', () => {
  it('咖啡馆 / 图书馆：保持可见（outing=null），并能回到公寓；无路点的未知场馆仍走旧的 outing 隐藏', async () => {
    const { createPinia, setActivePinia } = await import('pinia');
    const { useWorldStore } = await import('@/stores/world');
    setActivePinia(createPinia());
    vi.stubGlobal('window', {
      location: { search: '', origin: 'http://localhost:5173' },
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    try {
      const store = useWorldStore();
      store.configureConnection({ mode: 'mock', baseUrl: '', token: '', perfProfile: 'standard' }, { persist: false });
      const adapter = store.getMockAdapter()!;
      const a = () => store.residents.find((r) => r.resident_id === 'claude-a')!;

      adapter.triggerVenueMove('claude-a', 'cafe_corner');
      expect(a().venue_id).toBe('cafe_corner');
      expect(a().outing ?? null).toBeNull();
      expect(String(a().activity)).not.toMatch(/^outing:/);

      adapter.triggerVenueMove('claude-a', 'community_library');
      expect(a().venue_id).toBe('community_library');
      expect(a().outing ?? null).toBeNull();

      adapter.triggerVenueMove('claude-a', 'apartment');
      expect(a().venue_id).toBe('apartment');
      expect(a().outing ?? null).toBeNull();

      adapter.triggerVenueMove('claude-a', 'some_unknown_venue');
      expect(a().outing?.venueId).toBe('some_unknown_venue');
      expect(a().activity).toBe('outing:some_unknown_venue');
      store.stopRuntime();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
