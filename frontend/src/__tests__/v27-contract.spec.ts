import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { TerrariumApiClient } from '@/api/client';
import { normalizeWallPin } from '@/api/v2-normalize';
import { normalizeShopItem } from '@/api/v26-normalize';
import {
  AMBIENT_CAPSULE_MS,
  directorEffectiveStatus,
  isDirectorEventLive,
  shopSaleBadge,
  mergeVisionRecords,
  normalizeDigestList,
  normalizeDigestRun,
  normalizeDirectorEvent,
  normalizeDirectorList,
  normalizeDirectorRun,
  normalizeFlashSale,
  normalizeGeminiStatus,
  normalizeVisionList,
  normalizeVisionRecord,
  normalizeWorldDigest,
  sidecarFailure,
  sidecarReasonText,
} from '@/api/v27-normalize';
import { mockDirectorEvent, mockGeminiStatus, mockVisionIngest } from '@/api/mock-v27';
import type { WsEnvelope } from '@/api/types';
import { formatRoomEvent } from '@/utils/event-format';
import { useWorldStore } from '@/stores/world';
// 以下三份是 2026-12-04 从真实后端（只读 GET）抓下来的原始响应
import statusFixture from './fixtures/v27/status.json';
import digestFixture from './fixtures/v27/digest-latest.json';
import visionFixture from './fixtures/v27/vision-recent.json';

const BASE = 'http://localhost:3456';

function stubWindow(search = ''): void {
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    location: { search, hostname: 'localhost' },
  });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('v2.7 normalizers against real backend responses', () => {
  it('reads GET /ipc/admin/gemini/status (nested breaker / director / digest)', () => {
    const st = normalizeGeminiStatus(statusFixture)!;
    expect(st.enabled).toBe(true);
    expect(st.key_source).toBe('GEMINI_SIDECAR_API_KEY');
    expect(st.models).toEqual({ fast: 'gemini-4-hydrogen', batch: 'gemini-4-hydrogen', clerk: 'gemini-3.5-flash-lite' });
    expect(st.used_today).toBe(4);
    expect(st.remaining_today).toBe(196);
    expect(st.today_by_status).toEqual({ ok: 4 });
    expect(st.breaker).toEqual({ open: false, open_until: null, consecutive_failures: 0, last_error: null });
    expect(st.director.dry_run).toBe(false);
    expect(st.director.active_hours_bj).toEqual([8, 24]);
    expect(st.director.last_result?.status).toBe('none');
    expect(st.digest.latest_date).toBe('2026-12-03');
    expect(st.last_by_module.clerk).toBeNull();
    expect(st.last_by_module.vision?.status).toBe('ok');
  });

  it('reads an open breaker and a disabled sidecar', () => {
    const open = normalizeGeminiStatus({ ...statusFixture, breaker: { open: true, open_until: 1_796_400_000_000, consecutive_failures: 3, last_error: 'timeout' } })!;
    expect(open.breaker.open).toBe(true);
    expect(open.breaker.open_until).toBe(1_796_400_000_000);
    const off = normalizeGeminiStatus({ ok: true, enabled: false, disabled_reason: 'missing_api_key' })!;
    expect(off.enabled).toBe(false);
    expect(off.disabled_reason).toBe('missing_api_key');
    // dry_run 缺省按后端默认（演练）
    expect(off.director.dry_run).toBe(true);
  });

  it('reads GET /api/digest/latest: date / summary / highlights / display_name diaries / tags / stats', () => {
    const d = normalizeWorldDigest(digestFixture)!;
    expect(d.date).toBe('2026-12-03');
    expect(d.headline).toContain('十八块');
    expect(d.summary.length).toBeGreaterThan(100);
    expect(d.highlights).toHaveLength(8);
    expect(d.highlights[0]).toEqual({ time: '02:42', text: '凌晨苦等外卖骑手未果，夜猫小深最终在手机上点击退单。' });
    expect(d.resident_diaries.map((x) => x.display_name)).toEqual(['知橘', '阿砚', '青禾', '夜猫小深']);
    expect(d.resident_diaries[0].text).toContain('知橘凌晨煮面');
    expect(d.tags).toHaveLength(6);
    expect(d.stats.total).toBe(897);
    expect(d.stats.speak_by_resident['deepseek-d']).toBe(165);
    expect(d.event_count).toBe(897);
    expect(d.log_id).toBe(1);
    // 列表接口同构
    expect(normalizeDigestList({ ok: true, digests: [digestFixture.digest] })[0].date).toBe('2026-12-03');
    expect(normalizeWorldDigest({ ok: true, digest: { date: 'bad', headline: 'x' } })).toBeNull();
  });

  it('reads POST run-digest (cached flag) and scrubs private numbers in text', () => {
    const run = normalizeDigestRun({ ok: true, cached: true, digest: digestFixture.digest });
    expect(run.cached).toBe(true);
    expect(run.digest?.date).toBe('2026-12-03');
    const scrub = normalizeWorldDigest({ date: '2026-12-01', headline: '有人留了手机号 13812345678', summary: '加 QQ: 123456789' })!;
    expect(scrub.headline).not.toContain('13812345678');
    expect(scrub.summary).not.toContain('123456789');
  });

  it('reads GET /api/vision/recent and the ingest body (result.scene / mood / detected_items)', () => {
    const list = normalizeVisionList(visionFixture);
    expect(list).toHaveLength(1);
    expect(list[0].vision_id).toBe(2);
    expect(list[0].result.scene).toBe('other');
    expect(list[0].result.mood).toBe('平静');
    expect(list[0].result.tags).toContain('珊瑚红');
    const rec = normalizeVisionRecord({
      ok: true,
      vision_id: 7,
      at: 1_796_356_746_282,
      uploader: 'landlord',
      caption: '',
      source: 'webui_capture',
      mime_type: 'image/jpeg',
      bytes: 1024,
      result: { description: '客厅', scene: 'room', tags: [], mood: '温馨', detected_items: [{ item_key: 'cat_paw_mug', name: '猫爪马克杯' }], safe: true },
    })!;
    expect(rec.result.detected_items).toEqual([{ item_key: 'cat_paw_mug', name: '猫爪马克杯' }]);
    expect(mergeVisionRecords(list, [rec, rec]).map((r) => r.vision_id)).toEqual([7, 2]);
  });

  it('reads director events by `kind` / `status` / `text`, and treats past-due applied as expired', () => {
    const now = 1_796_360_000_000;
    const ev = normalizeDirectorEvent({
      id: 5,
      kind: 'flash_sale',
      status: 'applied',
      dry_run: false,
      room_id: null,
      text: '超市广播：猫爪马克杯限时八五折',
      rationale: '没人买',
      item_key: 'cat_paw_mug',
      item_name: '猫爪马克杯',
      list_price: 38,
      sale_price: 32.3,
      discount_pct: 15,
      duration_min: 60,
      starts_at: now - 10 * 60_000,
      expires_at: now + 50 * 60_000,
      room_event_id: 901,
      created_at: now - 10 * 60_000,
    })!;
    expect(ev.kind).toBe('flash_sale');
    expect(ev.text).toContain('八五折');
    expect(ev.sale_price).toBe(32.3);
    expect(directorEffectiveStatus(ev, now)).toBe('applied');
    expect(directorEffectiveStatus(ev, now + 3600_000)).toBe('expired');
    expect(normalizeDirectorList({ ok: true, dry_run: false, events: [] })).toEqual({ dry_run: false, events: [] });
    expect(normalizeDirectorRun({ ok: true, status: 'none' })).toEqual({ status: 'none', event: null });
    // 旧草案的 action_type 不再被认
    expect(normalizeDirectorEvent({ id: 1, action_type: 'flash_sale' })).toBeNull();
  });

  it('reads shop catalog flash_sale and drops expired ones', () => {
    const now = Date.now();
    const item = normalizeShopItem({
      item_key: 'cat_paw_mug',
      name: '猫爪马克杯',
      shelf: 'decor_personal',
      price: 38,
      today_price: 32.3,
      on_sale: true,
      flash_sale: { discount_pct: 15, expires_at: now + 60_000 },
    })!;
    expect(item.flash_sale).toEqual({ discount_pct: 15, expires_at: now + 60_000 });
    expect(normalizeFlashSale({ discount_pct: 15, expires_at: now - 1 })).toBeNull();
    expect(normalizeShopItem({ item_key: 'x', price: 1 })!.flash_sale).toBeNull();
  });
});

describe('v2.7 failures → 中文文案（不透出英文 reason key）', () => {
  it.each([
    [400, { ok: false, status: 'rejected', reason: 'bad_uploader' }, 'rejected', '上传者无效'],
    [400, { ok: false, status: 'rejected', reason: 'unsupported_mime_type' }, 'rejected', '不支持的图片格式（仅 PNG / JPEG / WebP）'],
    [422, { ok: false, status: 'filtered', reason: 'model_unsafe' }, 'filtered', '该图片未通过内容检查，已丢弃'],
    [422, { ok: false, status: 'filtered', reason: 'redline:sexual' }, 'filtered', '生成内容命中红线，已丢弃'],
    [502, { ok: false, status: 'timeout', reason: 'timeout' }, 'timeout', '模型响应超时'],
    [502, { ok: false, status: 'error', reason: 'schema missing headline' }, 'error', '模型输出不合格，已丢弃'],
    [502, { ok: false, status: 'error', reason: 'item_not_whitelisted:foo' }, 'error', '模型提到了不存在的物品，已丢弃'],
    [503, { ok: false, status: 'skipped', reason: 'daily_cap' }, 'skipped', '今日额度已用完'],
    [503, { ok: false, status: 'skipped', reason: 'breaker_open' }, 'skipped', '连续失败，已暂停 10 分钟'],
    [503, { ok: false, status: 'skipped', reason: 'no_events' }, 'skipped', '这一天没有可写的记录'],
    [503, { ok: false, reason: 'gemini_sidecar_not_loaded' }, 'missing', '旁路未加载（后端还没重启到 v2.7）'],
    [404, { ok: false, reason: 'no_digest' }, 'not_found', '这一天还没有日报'],
    [404, '<!doctype html><title>404</title>', 'missing', '旁路未启用 / 后端未重启'],
    [401, 'unauthorized', 'unauthorized', '需要有效的房东 Token'],
  ])('HTTP %i %j → %s', (http, body, status, message) => {
    const f = sidecarFailure(http, typeof body === 'string' ? body : JSON.stringify(body));
    expect(f.status).toBe(status);
    expect(f.message).toBe(message);
    expect(f.message).not.toMatch(/[a-z]{3,}_[a-z]/);
  });

  it('unknown reasons still fall back to Chinese', () => {
    expect(sidecarReasonText('some_new_reason', 'skipped')).toBe('旁路本次跳过');
    expect(sidecarReasonText('api_error_500', 'error')).toBe('模型服务返回错误');
    expect(sidecarFailure(0, null, { aborted: true }).message).toContain('后端可能仍在处理');
  });
});

describe('v2.7 API client: paths, methods, token, timeouts', () => {
  const origFetch = globalThis.fetch;
  beforeEach(() => stubWindow());
  afterEach(() => {
    globalThis.fetch = origFetch;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('hits every documented endpoint with X-Terrarium-Token', async () => {
    const calls: Array<{ url: string; method: string; token: string | null; body?: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url: url.replace(BASE, ''),
        method: init?.method || 'GET',
        token: new Headers(init?.headers).get('X-Terrarium-Token'),
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      if (url.includes('/gemini/status')) return json(statusFixture);
      if (url.includes('/api/digest/latest') || url.includes('date=')) return json(digestFixture);
      if (url.includes('/api/digest?limit')) return json({ ok: true, digests: [digestFixture.digest] });
      if (url.includes('run-digest')) return json({ ok: true, cached: false, digest: digestFixture.digest });
      if (url.includes('/api/vision/recent')) return json(visionFixture);
      if (url.includes('/api/vision/ingest')) return json({ ok: true, ...visionFixture.items[0] });
      if (url.includes('/api/director/events')) return json({ ok: true, dry_run: false, events: [] });
      if (url.includes('run-director')) return json({ ok: true, status: 'none' });
      if (url.includes('clerk-preview')) return json({ ok: true, line: '今天想喝点什么？', tone: 'warm' });
      return json({}, 500);
    }) as typeof fetch;

    const c = new TerrariumApiClient(BASE, 'tok');
    expect((await c.getGeminiStatus())?.director.dry_run).toBe(false);
    expect((await c.getLatestDigest())?.date).toBe('2026-12-03');
    expect((await c.getDigest('2026-12-03'))?.date).toBe('2026-12-03');
    expect(await c.listDigests(14)).toHaveLength(1);
    expect((await c.runGeminiDigest({ date: '2026-12-03', force: true })).cached).toBe(false);
    expect((await c.ingestVision({ image_base64: 'AAAA', mime_type: 'image/jpeg', uploader: 'landlord' }))?.vision_id).toBe(2);
    expect(await c.listRecentVision(12)).toHaveLength(1);
    expect((await c.listDirectorEvents(20)).dry_run).toBe(false);
    expect((await c.runDirector()).status).toBe('none');
    expect((await c.clerkPreview({ venue: '便利店' }))?.tone).toBe('warm');

    expect(calls.map((x) => `${x.method} ${x.url}`)).toEqual([
      'GET /ipc/admin/gemini/status',
      'GET /api/digest/latest',
      'GET /api/digest?date=2026-12-03',
      'GET /api/digest?limit=14',
      'POST /ipc/admin/gemini/run-digest',
      'POST /api/vision/ingest',
      'GET /api/vision/recent?limit=12',
      'GET /api/director/events?limit=20',
      'POST /ipc/admin/gemini/run-director',
      'POST /ipc/admin/gemini/clerk-preview',
    ]);
    for (const x of calls) expect(x.token).toBe('tok');
    expect(JSON.parse(calls[4].body!)).toEqual({ date: '2026-12-03', force: true });
    expect(JSON.parse(calls[5].body!).uploader).toBe('landlord');
  });

  it('gives run-digest the 150 s timeout the contract asks for', async () => {
    const timeouts: number[] = [];
    vi.stubGlobal('window', {
      setTimeout: (fn: () => void, ms: number) => {
        timeouts.push(ms);
        return globalThis.setTimeout(fn, 1e9);
      },
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      location: { search: '', hostname: 'localhost' },
    });
    globalThis.fetch = vi.fn(async () => json({ ok: true, cached: true, digest: digestFixture.digest })) as typeof fetch;
    await new TerrariumApiClient(BASE, 'tok').runGeminiDigest();
    expect(timeouts).toContain(150_000);
  });
});

describe('v2.7 store: live mode against stubbed backend', () => {
  const origFetch = globalThis.fetch;
  beforeEach(() => {
    stubWindow();
    setActivePinia(createPinia());
  });
  afterEach(() => {
    globalThis.fetch = origFetch;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function liveStore() {
    const store = useWorldStore();
    store.connectionMode = 'direct';
    return store;
  }

  it('404 on status → availability missing (calm hint, not an error), other calls skipped', async () => {
    const fetchMock = vi.fn(async () => new Response('<!doctype html>', { status: 404 }));
    globalThis.fetch = fetchMock as typeof fetch;
    const store = liveStore();
    const err = await store.refreshSidecar();
    expect(err?.status).toBe('missing');
    expect(store.geminiAvailability).toBe('missing');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('404 no_digest on a date is not "backend missing"', async () => {
    globalThis.fetch = vi.fn(async () => json({ ok: false, reason: 'no_digest' }, 404)) as typeof fetch;
    const store = liveStore();
    store.geminiAvailability = 'ready';
    const r = await store.loadDigest('2026-11-01');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toBe('这一天还没有日报');
    expect(store.geminiAvailability).toBe('ready');
  });

  it('refreshSidecar fills status, digests, vision and director timeline', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/gemini/status')) return json(statusFixture);
      if (url.includes('/api/digest?limit')) return json({ ok: true, digests: [digestFixture.digest] });
      if (url.includes('/api/vision/recent')) return json(visionFixture);
      return json({ ok: true, dry_run: false, events: [] });
    }) as typeof fetch;
    const store = liveStore();
    expect(await store.refreshSidecar()).toBeNull();
    expect(store.geminiAvailability).toBe('ready');
    expect(store.latestDigest?.date).toBe('2026-12-03');
    expect(store.visionRecent).toHaveLength(1);
    expect(store.directorEvents).toEqual([]);
  });

  it('422 vision ingest: Chinese message, nothing stored, no preview kept', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/ingest') ? json({ ok: false, status: 'filtered', reason: 'model_unsafe' }, 422) : json(statusFixture),
    ) as typeof fetch;
    const store = liveStore();
    const r = await store.ingestVision({ image_base64: 'AAAA', mime_type: 'image/jpeg', uploader: 'landlord' }, 'data:image/jpeg;base64,AAAA');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.status).toBe('filtered');
      expect(r.error.message).toBe('该图片未通过内容检查，已丢弃');
    }
    expect(store.visionRecent).toEqual([]);
    expect(store.visionPreviews).toEqual({});
  });

  it('handles the backend WS names: gemini.vision_ingested / gemini.digest_ready / director.event', async () => {
    const fetched: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      fetched.push(String(input).replace(BASE, ''));
      return json(digestFixture);
    }) as typeof fetch;
    const store = liveStore();
    const env = (seq: number, type: string, payload: unknown) => ({ seq, type, ts: 1_796_360_000_000, payload }) as unknown as WsEnvelope;

    store.handleWsEvent(env(1, 'gemini.vision_ingested', visionFixture.items[0]));
    expect(store.visionRecent[0]?.vision_id).toBe(2);

    store.handleWsEvent(env(2, 'gemini.digest_ready', { date: '2026-12-03', headline: 'x' }));
    await vi.waitFor(() => expect(store.digests[0]?.date).toBe('2026-12-03'));
    expect(fetched).toContain('/api/digest?date=2026-12-03');

    // 演练事件：只进时间线，不进事件流
    const feedBefore = store.recentEvents.length;
    const dry = mockDirectorEvent('ambient_event', true, Date.now(), 11);
    store.handleWsEvent(env(3, 'director.event', dry));
    expect(store.directorEvents[0]?.id).toBe(11);
    expect(store.recentEvents.length).toBe(feedBefore);
    expect(store.activeDirectorEvent).toBeNull();

    // 正式生效的 ambient：进事件流，旁白样式
    const live = mockDirectorEvent('ambient_event', false, Date.now(), 12);
    store.handleWsEvent(env(4, 'director.event', live));
    const row = store.recentEvents.find((e) => e.event_type === 'ambient');
    expect(row?.content).toBe(live.text);
    expect(row?.id).toBe(live.room_event_id);
    expect(formatRoomEvent(row!).kind).toBe('ambient');
    expect(formatRoomEvent(row!).typeLabel).toBe('旁白');
    expect(store.activeDirectorEvent?.id).toBe(12);
  });

  it('a backend ambient room_event (actor director) formats as narration, not speech', () => {
    const f = formatRoomEvent({
      id: 77,
      room_id: 'living_room',
      actor_id: 'director' as never,
      event_type: 'ambient',
      content: '窗外下起了小雨。',
      metadata_json: JSON.stringify({ kind: 'director_ambient', director_event_id: 3 }),
      created_at: 1_796_360_000_000,
    });
    expect(f.kind).toBe('ambient');
    expect(f.actorId).toBe('system');
  });
});

describe('v2.7 store: mock mode and viewer boundary', () => {
  beforeEach(() => {
    stubWindow();
    setActivePinia(createPinia());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('mock mode mirrors backend shapes and validation', async () => {
    const store = useWorldStore();
    store.connectionMode = 'mock';
    store.startRuntime();
    try {
      expect(store.geminiStatus?.director.dry_run).toBe(true);
      expect(store.digests.length).toBeGreaterThan(0);

      const bad = await store.ingestVision({ image_base64: 'AAAA', mime_type: 'image/jpeg', uploader: '房东' as never });
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.error.reason).toBe('bad_uploader');

      const ok = await store.ingestVision({ image_base64: 'AAAA', mime_type: 'image/jpeg', uploader: 'landlord' }, 'data:image/jpeg;base64,AAAA');
      expect(ok.ok).toBe(true);
      if (ok.ok) expect(store.visionPreviews[ok.data!.vision_id]).toBe('data:image/jpeg;base64,AAAA');

      const cached = await store.runDigest(store.digests[0].date, false);
      expect(cached.ok && cached.data.cached).toBe(true);

      store.mockToggleGeminiCircuit();
      expect(store.geminiStatus?.breaker.open).toBe(true);
      const blocked = await store.ingestVision({ image_base64: 'AAAA', mime_type: 'image/jpeg' });
      expect(!blocked.ok && blocked.error.reason).toBe('breaker_open');
    } finally {
      store.stopRuntime();
    }
  });

  it('mock flash sale shows up on the shop item with the backend field shape', () => {
    const store = useWorldStore();
    store.connectionMode = 'mock';
    store.shop = { catalog: [{ item_key: 'cat_paw_mug', name: '猫爪马克杯', shelf: 'decor_personal', price: 38, today_price: 38 }] };
    store.mockPushDirectorEvent('flash_sale', false);
    const item = store.shopItems.find((i) => i.item_key === 'cat_paw_mug')!;
    expect(item.flash_sale?.discount_pct).toBe(15);
    expect(item.today_price).toBe(32.3);
    expect(item.on_sale).toBe(true);
  });

  it('viewer: every sidecar call is refused (landlord-only panel)', async () => {
    stubWindow('?viewer=1');
    setActivePinia(createPinia());
    const store = useWorldStore();
    store.connectionMode = 'mock';
    expect(store.isViewer).toBe(true);
    for (const r of [
      await store.refreshGeminiStatus(),
      await store.loadDigests(),
      await store.ingestVision({ image_base64: 'AAAA', mime_type: 'image/jpeg' }),
      await store.runDigest(),
      await store.runDirectorNow(),
    ]) {
      expect(r.ok).toBe(false);
    }
  });

  it('mock helpers keep backend field names', () => {
    const st = mockGeminiStatus();
    expect(Object.keys(st)).toEqual(expect.arrayContaining(['breaker', 'director', 'digest', 'today_by_status', 'last_by_module']));
    const ev = mockDirectorEvent('flash_sale', true);
    expect(ev.status).toBe('dry_run');
    const r = mockVisionIngest({ image_base64: 'R0lGOD', mime_type: 'image/gif' as never }, st);
    expect(!r.ok && r.error.reason).toBe('unsupported_mime_type');
  });
});

describe('v2.7 review fixes', () => {
  it('a backend-shaped applied ambient (expires_at === starts_at) is not expired, and stays in the capsule for 30 min', () => {
    const t = 1_796_360_000_000;
    const ambient = normalizeDirectorEvent({
      id: 21,
      kind: 'ambient_event',
      status: 'applied',
      dry_run: false,
      room_id: 'living_room',
      text: '窗外下起了小雨。',
      rationale: '',
      starts_at: t,
      expires_at: t,
      room_event_id: 501,
      created_at: t,
    })!;
    expect(directorEffectiveStatus(ambient, t + 50)).toBe('applied');
    expect(directorEffectiveStatus(ambient, t + 86_400_000)).toBe('applied');
    expect(isDirectorEventLive(ambient, t + 50)).toBe(true);
    expect(isDirectorEventLive(ambient, t + AMBIENT_CAPSULE_MS + 1)).toBe(false);
    expect(isDirectorEventLive({ ...ambient, dry_run: true, status: 'dry_run' }, t + 50)).toBe(false);
    // 折扣仍按 expires_at 过期
    const sale = { ...ambient, kind: 'flash_sale', expires_at: t + 60_000 };
    expect(isDirectorEventLive(sale, t + 1)).toBe(true);
    expect(directorEffectiveStatus(sale, t + 60_001)).toBe('expired');
  });

  it('mock ambient matches the backend expiry shape', () => {
    const ev = mockDirectorEvent('ambient_event', false, 1_796_360_000_000);
    expect(ev.expires_at).toBe(ev.starts_at);
  });

  it('wall pins reject protocol-relative image URLs', () => {
    expect(normalizeWallPin({ pin_id: 'p', pin_type: 'photo', image_url: '//evil.example/x.png' }).image_url).toBeUndefined();
    expect(normalizeWallPin({ pin_id: 'p', pin_type: 'photo', image_url: '/uploads/x.png' }).image_url).toBe('/uploads/x.png');
    expect(normalizeWallPin({ pin_id: 'p', pin_type: 'photo', image_url: 'https://a.example/x.png' }).image_url).toBe('https://a.example/x.png');
  });

  it('shop badge shows the flash sale only when the price really is the flash price', () => {
    const now = 1_796_360_000_000;
    const flash = { discount_pct: 15, expires_at: now + 60_000 };
    // 只有限时折扣：¥38 → ¥32.3
    expect(shopSaleBadge({ price: 38, today_price: 32.3, on_sale: true, flash_sale: flash }, now)).toEqual({ kind: 'flash', ...flash });
    // 每日特价 8 折（¥30.4）比限时 -15% 更便宜：显示特价
    expect(shopSaleBadge({ price: 38, today_price: 30.4, on_sale: true, flash_sale: flash }, now)).toEqual({ kind: 'deal' });
    // 折扣已到期、商品还没重拉：不显示
    expect(shopSaleBadge({ price: 38, today_price: 32.3, on_sale: true, flash_sale: flash }, now + 60_000)).toBeNull();
    expect(shopSaleBadge({ price: 38, today_price: 30.4, on_sale: true, flash_sale: null }, now)).toEqual({ kind: 'deal' });
    expect(shopSaleBadge({ price: 38, today_price: 38, on_sale: false, flash_sale: null }, now)).toBeNull();
  });

  it('mock vision ids never collide within the same second', () => {
    const st = mockGeminiStatus();
    const req = { image_base64: 'AAAA', mime_type: 'image/jpeg' as const, uploader: 'landlord' as const };
    const a = mockVisionIngest(req, st, 1_796_360_000_000);
    const b = mockVisionIngest(req, st, 1_796_360_000_000);
    expect(a.ok && b.ok && a.data!.vision_id !== b.data!.vision_id).toBe(true);
  });
});

describe('gemini review follow-ups (frontend)', () => {
  it('labels the resident_reads corpus source the backend actually sends', async () => {
    const { BAR_SOURCE_LABEL } = await import('@/api/v25-normalize');
    expect(BAR_SOURCE_LABEL.resident_reads).toBe('居民在看');
  });
});
