import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { ResidentState, WsEnvelope } from '@/api/types';
import {
  corpusHttpMessage,
  corpusPhase,
  describeCorpusRun,
  extractQuotaUnlimitedUntil,
  normalizeCorpusBoard,
  normalizeCorpusRun,
  normalizeCorpusStyle,
  normalizeDigest,
  normalizeQuotaUntil,
  normalizeTerm,
  publishConfirmText,
  quotaBannerOf,
  quotaUnlimitedActive,
  scrubPrivate,
  skipReasonText,
} from '@/api/v25-normalize';
import { useWorldStore } from '@/stores/world';
import { computeQuotaLights } from '@/utils/observe';

const ev = (type: string, payload: Record<string, unknown>, seq = 1): WsEnvelope =>
  ({ seq, type, ts: Date.now(), payload }) as unknown as WsEnvelope;

const H = 3600_000;

describe('v2.5 K: quota unlimited window', () => {
  it('normalizes ms / seconds / numeric and ISO strings, and treats junk as null', () => {
    const ms = 1_795_957_200_000;
    expect(normalizeQuotaUntil(ms)).toBe(ms);
    expect(normalizeQuotaUntil(Math.round(ms / 1000))).toBe(Math.round(ms / 1000) * 1000);
    expect(normalizeQuotaUntil(String(ms))).toBe(ms);
    expect(normalizeQuotaUntil('2026-12-10T00:00:00+08:00')).toBe(Date.parse('2026-12-10T00:00:00+08:00'));
    for (const bad of [null, undefined, 0, -5, '', 'abc', false, {}]) expect(normalizeQuotaUntil(bad)).toBeNull();
  });

  it('only reports "present" when the payload carries the field (explicit null clears)', () => {
    expect(extractQuotaUnlimitedUntil({ residents: [] })).toEqual({ present: false, value: null });
    expect(extractQuotaUnlimitedUntil({ quotaUnlimitedUntil: null })).toEqual({ present: true, value: null });
    expect(extractQuotaUnlimitedUntil({ cognition_stats: { quotaUnlimitedUntil: 1_800_000_000_000 } })).toEqual({
      present: true,
      value: 1_800_000_000_000,
    });
    expect(extractQuotaUnlimitedUntil(null)).toEqual({ present: false, value: null });
  });

  it('banner is info with > 24h left, warn under 24h, and gone once expired', () => {
    const now = 1_800_000_000_000;
    expect(quotaBannerOf(now + 3 * 24 * H, now)?.tone).toBe('info');
    expect(quotaBannerOf(now + 5 * H, now)?.tone).toBe('warn');
    expect(quotaBannerOf(now - 1, now)).toBeNull();
    expect(quotaBannerOf(null, now)).toBeNull();
    expect(quotaUnlimitedActive(now + 1, now)).toBe(true);
    expect(quotaUnlimitedActive(now, now)).toBe(false);
  });

  it('knows the fuse skip reason and nothing else', () => {
    expect(skipReasonText('unlimited_fuse_reached')).toBe('今日熔断线已到，已自动停止');
    expect(skipReasonText('whatever')).toBeNull();
  });

  const gem = (spent: number): ResidentState =>
    ({ resident_id: 'gemini-c', model_kind: 'gemini_api', quota: { provider: 'gemini_api', daily_spent_usd: spent, daily_limit_usd: 0.52 } }) as unknown as ResidentState;

  it('ledger lamp does not blow up red while the limits are paused, and is back to normal after', () => {
    // 0.9 USD against a 0.52 daily budget: red normally, grey (with real spend shown) while paused
    expect(computeQuotaLights([gem(0.9)])[0].light).toBe('red');
    const paused = computeQuotaLights([gem(0.9)], true)[0];
    expect(paused.light).toBe('grey');
    expect(paused.lines[0]).toContain('$0.900');
    expect(paused.lines[0]).toContain('限制已暂停');
    expect(computeQuotaLights([gem(0.1)], false)[0].light).toBe('green');
  });
});

describe('v2.5 K/C store wiring (mock connection)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  function withStore<T>(fn: (store: ReturnType<typeof useWorldStore>, push: (e: WsEnvelope) => void) => T): T {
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
      const adapter = store.getMockAdapter() as unknown as { onEvent: (e: WsEnvelope) => void };
      const out = fn(store, (e) => adapter.onEvent(e));
      store.stopRuntime();
      return out;
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it('cognition_status sets / clears the window; payloads without the field leave it alone', () => {
    withStore((store, push) => {
      const until = Date.now() + 2 * 24 * H;
      push(ev('cognition_status', { quotaUnlimitedUntil: until }));
      expect(store.quotaUnlimitedUntil).toBe(until);
      expect(store.quotaBanner).not.toBeNull();
      expect(store.quotaUnlimitedNow).toBe(true);

      push(ev('cognition_status', { calls_today: 3 }, 2));
      expect(store.quotaUnlimitedUntil).toBe(until);

      push(ev('cognition_status', { quotaUnlimitedUntil: null }, 3));
      expect(store.quotaUnlimitedUntil).toBeNull();
      expect(store.quotaBanner).toBeNull();
    });
  });

  it('an already-expired window never produces a banner', () => {
    withStore((store, push) => {
      push(ev('cognition_status', { quotaUnlimitedUntil: Date.now() - 1000 }));
      expect(store.quotaBanner).toBeNull();
      expect(store.quotaUnlimitedNow).toBe(false);
    });
  });

  it('mock corpus load fills board + style and never needs a network', async () => {
    await withStore(async (store) => {
      expect(store.corpusBoard).toBeNull();
      const res = await store.fetchCorpus();
      expect(res.ok).toBe(true);
      expect(store.corpusAvailability).toBe('ok');
      expect(store.corpusBoard?.use_active).toBe(false);
      expect(store.corpusStyle?.residents.length).toBeGreaterThan(0);
      const run = await store.runCorpusCycle();
      expect(run.ok).toBe(true);
      expect(run.lines.length).toBeGreaterThan(0);
    });
  });
});

describe('v2.5 C\': publish confirmation', () => {
  it('asks only when opening the door, and spells out that comments cannot be taken back', () => {
    expect(publishConfirmText('off', 'approval')).toContain('不可撤回');
    expect(publishConfirmText('off', 'auto')).toContain('不可撤回');
    expect(publishConfirmText('approval', 'auto')).toContain('不可撤回');
    expect(publishConfirmText('auto', 'approval')).toBeNull();
    expect(publishConfirmText('approval', 'off')).toBeNull();
    expect(publishConfirmText('auto', 'off')).toBeNull();
    expect(publishConfirmText('auto', 'auto')).toBeNull();
  });
});

describe('v2.5 J: corpus normalizers', () => {
  it('normalizes a board and tolerates missing stats keys (-> 0)', () => {
    const b = normalizeCorpusBoard({
      enabled: true,
      use_active: false,
      use_after: 1_796_000_000_000,
      generated_at: 5,
      stats: { understood: 3 },
      digests: [{ id: 'a', platform: 'douyin', community: 'c', title: 't', url: 'javascript:alert(1)', topic: 'x', summary: 's', key_points: ['k', 3], mood: 'm', background: 'b', at: 9 }, null, 'junk'],
      terms: [{ term: '梗', meaning: '释义', vibe: 'v', usage: 'can_use', source_count: 2, occurrences: 3, platforms: ['tieba', 'douyin'], last_seen: 7 }],
      styles: [{ key: 'tieba|x', samples: 4, avg_len: 10, short_ratio: 3, particles: ['啊'], registers: [], phrases: [{ scene: 's', pattern: 'p', n: 2 }] }],
      bars: [{ name: '吧', score: 1, from: ['seed'], valid: null, checked_at: 0, last_collect_at: 0, seen: 0 }],
      spend_today_usd: 0.02,
    });
    expect(b).not.toBeNull();
    expect(b!.stats).toEqual({ raw: 0, understood: 3, skipped: 0, failed: 0 });
    expect(b!.digests).toHaveLength(1);
    expect(b!.digests[0].url).toBe(''); // non-http(s) links are dropped
    expect(b!.digests[0].key_points).toEqual(['k', '3']);
    expect(b!.styles[0].short_ratio).toBe(1); // clamped to 0..1
    expect(b!.bars[0].valid).toBeNull();
    expect(normalizeCorpusBoard(null)).toBeNull();
    expect(normalizeCorpusBoard([])).toBeNull();
  });

  it('platforms is a real array; a JSON string is tolerated; usage never invents "can_use"', () => {
    expect(normalizeTerm({ term: 'x', usage: 'can_use', platforms: '["tieba"]' })?.platforms).toEqual(['tieba']);
    expect(normalizeTerm({ term: 'x', usage: 'understand_only', platforms: ['douyin'] })?.usage).toBe('understand_only');
    expect(normalizeTerm({ term: 'x', usage: 'weird' })?.usage).toBe('candidate');
    expect(normalizeTerm({ term: 'x' })?.usage).toBe('candidate');
    expect(normalizeTerm({ meaning: 'no term' })).toBeNull();
  });

  it('scrubs phone numbers and QQ-style ids from display text but keeps ordinary numbers', () => {
    expect(scrubPrivate('加我 13812345678 哦')).toBe('加我 *** 哦');
    expect(scrubPrivate('QQ：123456789')).toBe('QQ：***');
    expect(scrubPrivate('加群 987654321')).toBe('加群 ***');
    expect(scrubPrivate('2026年第 12 赛季，得了 3000 分')).toBe('2026年第 12 赛季，得了 3000 分');
    expect(normalizeDigest({ id: 'd', title: '联系 qq 10001234', summary: '手机 13900001111' })).toMatchObject({
      title: '联系 qq ***',
      summary: '手机 ***',
    });
  });

  it('effective phase flips locally when use_after passes, with no refresh', () => {
    const board = { use_active: false, use_after: 1_800_000_000_000 };
    expect(corpusPhase(board, board.use_after - 5000)).toEqual({ active: false, leftMs: 5000 });
    expect(corpusPhase(board, board.use_after).active).toBe(true);
    expect(corpusPhase({ use_active: true, use_after: 0 }, 1).active).toBe(true);
  });

  it('style: features === null means "waiting"; lines are capped at 3', () => {
    const s = normalizeCorpusStyle({
      use_active: false,
      residents: [
        { resident_id: 'claude-a', lines: ['1', '2', '3', '4'], features: { len: [8, 20], particles: ['啊'], short_ratio: 0.5, phrases: [{ scene: 's', pattern: 'p' }], note: '', day: '2026-12-03' } },
        { resident_id: 'gemini-c', lines: [], features: null },
        { lines: ['no id'] },
      ],
    });
    expect(s!.residents).toHaveLength(2);
    expect(s!.residents[0].lines).toHaveLength(3);
    expect(s!.residents[0].features?.len).toEqual([8, 20]);
    expect(s!.residents[1].features).toBeNull();
  });
});

describe('v2.5 J: run result copy', () => {
  const text = (raw: unknown) => describeCorpusRun(normalizeCorpusRun(raw)).join(' | ');

  it('every documented key has Chinese copy and no raw English key leaks', () => {
    const skipped = ['disabled', 'busy', 'interval', 'browser_unavailable', 'blocked', 'daily_cap', 'no_bar', 'bar_invalid', 'nothing_new'];
    for (const k of skipped) {
      const out = text({ ok: true, collected: { skipped: k }, understood: [] });
      expect(out).not.toContain(k);
      expect(out).toMatch(/[一-龥]/);
    }
    for (const k of ['need_login', 'empty_thread', 'bad_thread_id', 'some_new_error']) {
      const out = text({ ok: true, collected: { error: k }, understood: [] });
      expect(out).not.toContain(k);
    }
    for (const k of ['adult', 'too_short', 'spam']) {
      const out = text({ ok: true, collected: { platform: 'tieba', bar: '吧', saved: { status: 'skipped', skipReason: k } }, understood: [] });
      expect(out).not.toContain(k);
      expect(out).toContain('已自动跳过');
    }
    expect(text({ ok: true, collected: { blocked: true }, understood: [] })).toContain('冷却中');
    expect(text({ ok: true, collected: { skipped: 'browser_unavailable' }, understood: [] })).toBe('本机浏览器未就绪');
    expect(text({ ok: true, collected: { error: 'need_login' }, understood: [] })).toContain('npm run browser:login');
  });

  it('no_backend and counts are reported; post content fields are not part of the result', () => {
    const out = text({
      ok: true,
      collected: { platform: 'douyin', bar: '日常', saved: { status: 'raw', chars: 1200 } },
      understood: [
        { id: 'a', ok: true, status: 'understood', terms: 2 },
        { id: 'b', ok: false, reason: 'no_backend' },
        { id: 'c', ok: true, status: 'skipped' },
      ],
      purged: 4,
    });
    expect(out).toContain('已理解 1 篇');
    expect(out).toContain('暂无可用的理解模型');
    expect(out).not.toContain('no_backend');
    expect(out).toContain('清理了 4 条');
    expect(describeCorpusRun(normalizeCorpusRun(null))).toEqual(['本次没有采集新内容']);
  });

  it('404 maps to the calm "not restarted" hint', () => {
    expect(corpusHttpMessage(404)).toContain('后端尚未启用语料库');
    expect(corpusHttpMessage(500)).toContain('500');
  });
});
