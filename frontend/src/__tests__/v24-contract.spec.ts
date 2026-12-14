import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { normalizeDevice, normalizeDraft, normalizeSnapshot } from '@/api/normalize';
import type { RoomEvent, WsEnvelope } from '@/api/types';
import { applyPolicyToFeedsStatus, bumpCommentsToday, feedCooldownLeftMs, formatCooldown } from '@/api/v24-feeds';
import {
  applyLibraryUpdate,
  memeFromMetadata,
  mergeRoomEventUpdate,
  normalizeExpression,
  normalizeLibraryEntry,
  normalizeLibraryQueryResult,
  normalizeMemeCatalog,
  normalizeMemeRef,
  normalizePublishPolicy,
  parseQqRequestMeta,
  policyForMode,
  publishErrorMessage,
  publishModeOf,
  safeHttpUrl,
  visionSummaryOf,
} from '@/api/v24-normalize';
import { normalizeFeedsStatus, normalizePlaqueState } from '@/stores/music-learning';
import { useWorldStore, type SceneBusEvent } from '@/stores/world';

const ev = (type: string, payload: Record<string, unknown>, seq = 1): WsEnvelope =>
  ({ seq, type, ts: Date.now(), payload }) as unknown as WsEnvelope;

describe('v2.4 meme / expression normalizers', () => {
  it('reads a meme ref from a speak payload and from history metadata (object or JSON string)', () => {
    const m = normalizeMemeRef({ id: 'gem_melon', label: '吃瓜', file: 'gem_melon.webp', url: '/api/memes/file/gem_melon' });
    expect(m).toEqual({ id: 'gem_melon', label: '吃瓜', file: 'gem_melon.webp', url: '/api/memes/file/gem_melon' });
    expect(normalizeMemeRef(null)).toBeNull();
    expect(normalizeMemeRef({ id: 'x y' })?.url).toBe('/api/memes/file/x%20y');
    expect(memeFromMetadata({ meme: { id: 'a', label: 'A', url: '/u' } })?.id).toBe('a');
    expect(memeFromMetadata(JSON.stringify({ meme: { id: 'b', label: 'B', url: '/u' } }))?.id).toBe('b');
    expect(memeFromMetadata('not json')).toBeNull();
    expect(memeFromMetadata({})).toBeNull();
  });

  it('keeps only the six backend expression tags', () => {
    expect(normalizeExpression('Shy')).toBe('shy');
    expect(normalizeExpression('thinking')).toBe('thinking');
    expect(normalizeExpression('neutral')).toBeNull();
    expect(normalizeExpression(undefined)).toBeNull();
  });

  it('normalizes the meme catalog tolerantly', () => {
    const cat = normalizeMemeCatalog({
      enabled: true,
      total: 2,
      by_resident: { 'claude-a': 2 },
      residents: [
        { resident_id: 'claude-a', display_name: '知橘', count: 2, items: [{ id: 'a', label: 'A', exists: false }, { label: 'no id' }] },
        { display_name: 'no resident id' },
      ],
    });
    expect(cat.residents).toHaveLength(1);
    expect(cat.residents[0].items).toHaveLength(1);
    expect(cat.residents[0].items[0]).toMatchObject({ id: 'a', exists: false, pure_image_ok: true, url: '/api/memes/file/a' });
    expect(normalizeMemeCatalog(undefined).residents).toEqual([]);
  });
});

describe('v2.4 drafts: qq_request, published, links', () => {
  it('parses qq_request target_ref JSON and never throws on garbage', () => {
    const d = normalizeDraft({
      id: 'd1',
      platform: 'qq_request',
      author_resident_id: 'claude-a',
      draft_content: '我是新同学',
      target_ref: JSON.stringify({ requestType: 'group', subType: 'invite', groupId: '12345', groupName: '游戏群', userId: '999', flag: 'f1' }),
      status: 'pending',
    });
    expect(d.platform).toBe('qq_request');
    expect(d.content).toBe('我是新同学');
    expect(d.qq_request).toEqual({ requestType: 'group', subType: 'invite', groupId: '12345', groupName: '游戏群', userId: '999', flag: 'f1' });

    expect(normalizeDraft({ id: 'd2', platform: 'qq_request', target_ref: '{oops' }).qq_request).toBeNull();
    expect(parseQqRequestMeta('')).toBeNull();
    expect(parseQqRequestMeta({ requestType: 'weird' })).toBeNull();
    expect(parseQqRequestMeta({ request_type: 'friend', user_id: 7, flag: 'z' })?.userId).toBe('7');
  });

  it('keeps tieba / douyin drafts as before and accepts the published status with a safe link only', () => {
    const ok = normalizeDraft({ id: 'p1', platform: 'tieba', status: 'published', target_url: 'https://tieba.baidu.com/p/1', auto: true });
    expect(ok.status).toBe('published');
    expect(ok.target_url).toBe('https://tieba.baidu.com/p/1');
    expect(ok.auto).toBe(true);
    expect(ok.qq_request).toBeUndefined();
    const bad = normalizeDraft({ id: 'p2', platform: 'douyin', status: 'published', target_url: 'javascript:alert(1)' });
    expect(bad.target_url).toBeUndefined();
    expect(normalizeDraft({ id: 'p3', platform: 'douyin', status: 'weird' }).status).toBe('pending');
    expect(safeHttpUrl('ftp://x')).toBeNull();
  });

  it('snapshot.drafts (v2.4 name) feeds pending_drafts, including qq_request rows', () => {
    const snap = normalizeSnapshot({
      latest_seq: 5,
      drafts: [{ id: 'q', platform: 'qq_request', target_ref: '{"requestType":"friend","flag":"f"}', status: 'pending' }],
      memes: { enabled: true, total: 3, by_resident: { 'gemini-c': 3 } },
      library: { total: 4, meme_lexicon_count: 6792, categories: { wow: { id: 'wow', label: '魔兽', icon: 'x' } }, by_category: { wow: 4 }, by_source: { seed: 4 }, recent_learned: [] },
    });
    expect(snap.pending_drafts[0].qq_request?.requestType).toBe('friend');
    expect(snap.memes?.total).toBe(3);
    expect(snap.library?.meme_lexicon_count).toBe(6792);
    expect(snap.library?.categories.wow.label).toBe('魔兽');
  });
});

describe('v2.4 room_event_updated merges in place', () => {
  const base = (): RoomEvent[] => [
    { id: 12, room_id: 'living_room', actor_id: 'claude-a', event_type: 'speak', content: '[图片]', created_at: 3 },
    { id: 11, room_id: 'living_room', actor_id: 'claude-b', event_type: 'speak', content: 'hi', created_at: 2 },
  ];

  it('replaces content + metadata of the same id, keeps order and length', () => {
    const res = mergeRoomEventUpdate(base(), { id: 12, content: '[图片|一只橘猫]', metadata: { visionSummary: '一只橘猫', visionFacts: 'cat' } });
    expect(res.changed).toBe(true);
    expect(res.events).toHaveLength(2);
    expect(res.events[0].content).toBe('[图片|一只橘猫]');
    expect((res.events[0].metadata_json as Record<string, unknown>).visionSummary).toBe('一只橘猫');
    expect(res.events[1].content).toBe('hi');
  });

  it('matches ids across number / string and never appends an unknown id', () => {
    expect(mergeRoomEventUpdate(base(), { id: '12', content: 'x' }).changed).toBe(true);
    const miss = mergeRoomEventUpdate(base(), { id: 99, content: 'x' });
    expect(miss.changed).toBe(false);
    expect(miss.events).toHaveLength(2);
    expect(mergeRoomEventUpdate(base(), { content: 'no id' }).changed).toBe(false);
  });

  it('keeps earlier metadata keys (JSON-string metadata too) and reads the vision tag', () => {
    const events: RoomEvent[] = [{ id: 1, room_id: 'living_room', actor_id: 'claude-a', event_type: 'speak', content: '[图片]', metadata_json: JSON.stringify({ meme: { id: 'm', label: 'M', url: '/u' } }), created_at: 1 }];
    const res = mergeRoomEventUpdate(events, { id: 1, content: '[图片|海边]', metadata: { visionSummary: '海边' } });
    const meta = res.events[0].metadata_json as Record<string, unknown>;
    expect(meta.meme).toBeTruthy();
    expect(visionSummaryOf(res.events[0])).toBe('海边');
    expect(visionSummaryOf({ content: '[图片|只在正文里]', metadata_json: undefined })).toBe('只在正文里');
    expect(visionSummaryOf({ content: '[图片]', metadata_json: undefined })).toBeNull();
  });
});

describe('v2.4 shared phone phases', () => {
  it('keeps the legacy status and adds the raw phase', () => {
    const base = { device_id: 'shared_qq_phone', room_id: 'study', holder_id: 'claude-a' };
    expect(normalizeDevice({ ...base, status: 'HELD' })).toMatchObject({ status: 'in_use', phase: 'held' });
    expect(normalizeDevice({ ...base, status: 'GRACE_LOCK' })).toMatchObject({ status: 'in_use', phase: 'grace_lock' });
    expect(normalizeDevice({ ...base, status: 'THROTTLED' })).toMatchObject({ status: 'in_use', phase: 'throttled' });
    expect(normalizeDevice({ device_id: 'shared_qq_phone', room_id: 'living_room', holder_id: null, status: 'IDLE' })).toMatchObject({ status: 'idle', phase: 'idle' });
  });
});

describe('v2.4 feeds status / publish policy', () => {
  const rawFeeds = {
    enabled: true,
    browser_available: true,
    publish_enabled: true,
    auto_comment_enabled: false,
    publish_platforms: { tieba: true, douyin: false },
    comment_limits: { max_per_hour: 2, max_per_day: 8 },
    loads_today: 3,
    daily_cap: 20,
    douyin: { blocked_until: 0, last_load_at: null, publish_enabled: false, comments_today: 1 },
    tieba: { blocked_until: Date.now() + 90_000, last_load_at: null, publish_enabled: true, comments_today: 2 },
  };

  it('reads the new fields and stays compatible with the old shape', () => {
    const f = normalizeFeedsStatus(rawFeeds)!;
    expect(f.auto_comment_enabled).toBe(false);
    expect(f.publish_platforms).toEqual({ tieba: true, douyin: false });
    expect(f.comment_limits).toEqual({ max_per_hour: 2, max_per_day: 8 });
    expect(f.tieba.comments_today).toBe(2);
    const old = normalizeFeedsStatus({ enabled: true, browser_available: false, publish_enabled: false, loads_today: 0, daily_cap: 5, douyin: {}, tieba: {} })!;
    expect(old.auto_comment_enabled).toBeUndefined();
    expect(old.comment_limits).toBeUndefined();
  });

  it('auto mode is never reported while publishing is off', () => {
    expect(normalizeFeedsStatus({ ...rawFeeds, publish_enabled: false, auto_comment_enabled: true })!.auto_comment_enabled).toBe(false);
    expect(normalizePublishPolicy({ publish_enabled: false, auto_comment_enabled: true })!.auto_comment_enabled).toBe(false);
  });

  it('maps the three modes both ways', () => {
    expect(publishModeOf(null)).toBe('off');
    expect(publishModeOf({ publish_enabled: true, auto_comment_enabled: false })).toBe('approval');
    expect(publishModeOf({ publish_enabled: true, auto_comment_enabled: true })).toBe('auto');
    expect(policyForMode('off')).toEqual({ publish_enabled: false, auto_comment_enabled: false });
    expect(policyForMode('approval')).toEqual({ publish_enabled: true, auto_comment_enabled: false });
    expect(policyForMode('auto')).toEqual({ publish_enabled: true, auto_comment_enabled: true });
  });

  it('merges a policy into the status and counts published comments', () => {
    const f = normalizeFeedsStatus(rawFeeds)!;
    const next = applyPolicyToFeedsStatus(f, { publish_enabled: true, auto_comment_enabled: true, tieba_enabled: false, douyin_enabled: true, max_per_hour: 3, max_per_day: 10, updated_at: 5 })!;
    expect(next.auto_comment_enabled).toBe(true);
    expect(next.publish_platforms).toEqual({ tieba: false, douyin: true });
    expect(next.tieba.publish_enabled).toBe(false);
    expect(next.douyin.publish_enabled).toBe(true);
    expect(next.comment_limits).toEqual({ max_per_hour: 3, max_per_day: 10 });
    expect(next.tieba.blocked_until).toBe(f.tieba.blocked_until);
    expect(applyPolicyToFeedsStatus(f, 'garbage')).toBe(f);
    expect(bumpCommentsToday(f, 'tieba')!.tieba.comments_today).toBe(3);
    expect(bumpCommentsToday(f, 'qq')).toBe(f);
  });

  it('only displays the cooldown (no retry helper) and words the business errors in Chinese', () => {
    expect(feedCooldownLeftMs(Date.now() + 5000)).toBeGreaterThan(0);
    expect(feedCooldownLeftMs(0)).toBe(0);
    expect(formatCooldown(75_000)).toBe('1分15秒');
    expect(publishErrorMessage(429, 'feed_blocked')).toContain('风控');
    expect(publishErrorMessage(429, 'comment_hour_limit')).toContain('每小时');
    expect(publishErrorMessage(429, 'comment_day_limit')).toContain('每日');
    expect(publishErrorMessage(403, 'platform_publish_disabled')).toContain('平台');
    expect(publishErrorMessage(403, 'publish_disabled')).toContain('总开关');
    expect(publishErrorMessage(503, 'browser_unavailable')).toContain('浏览器');
    expect(publishErrorMessage(400, 'target_not_a_thread')).toContain('帖子');
    expect(publishErrorMessage(400, 'target_not_a_video')).toContain('视频');
    expect(publishErrorMessage(400, 'need_login_or_layout_changed')).toContain('登录');
    expect(publishErrorMessage(500, '')).toContain('500');
  });
});

describe('v2.4 library', () => {
  const entry = { entry_id: 'e1', category: 'wow', category_label: '魔兽', title: 'T', keywords: 'a, b', summary: 'S', source: 'landlord' };

  it('normalizes entries and upserts / deletes idempotently', () => {
    const e = normalizeLibraryEntry(entry)!;
    expect(e.keywords).toEqual(['a', 'b']);
    expect(normalizeLibraryEntry({ title: 'no id' })).toBeNull();
    let list = applyLibraryUpdate([], { action: 'added', entry }).entries;
    list = applyLibraryUpdate(list, { action: 'added', entry }).entries;
    expect(list).toHaveLength(1);
    list = applyLibraryUpdate(list, { action: 'updated', entry: { ...entry, title: 'T2' } }).entries;
    expect(list[0].title).toBe('T2');
    const del = applyLibraryUpdate(list, { action: 'deleted', entry_id: 'e1' });
    expect(del.entries).toEqual([]);
    expect(del.action).toBe('deleted');
    expect(applyLibraryUpdate(list, { action: 'bogus' }).action).toBeNull();
  });

  it('only keeps http(s) reference links in a lookup result', () => {
    const r = normalizeLibraryQueryResult({
      ok: true,
      query: 'q',
      usedOnline: true,
      carryingPhone: true,
      hits: [{ entry_id: 'h', title: 'H', summary: 's', source: 'web_lookup', sources: [{ title: 'ok', url: 'https://a.example/x' }, { url: 'javascript:alert(1)' }, 'https://b.example', 'file:///c'] }],
    });
    expect(r.hits[0].sources.map((s) => s.url)).toEqual(['https://a.example/x', 'https://b.example/']);
    expect(r.archivedEntry).toBeNull();
  });
});

describe('v2.4 honor plaque kinds', () => {
  it('tells the QQ season champion apart from the weekly learning star', () => {
    expect(normalizePlaqueState({ kind: 'qq_season', winner_name: '知橘' }).kind).toBe('qq_season');
    expect(normalizePlaqueState({ kind: 'qq_season' }).title).toBe('QQ 认可榜冠军');
    expect(normalizePlaqueState({ title: '本周学习之星', winner_name: '双子C' }).kind).toBe('learning_star');
    expect(normalizePlaqueState('{"kind":"qq_season"}').kind).toBe('qq_season');
    expect(normalizePlaqueState(null).kind).toBe('learning_star');
  });
});

describe('v2.4 store: WS events (mock connection)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  function withStore<T>(fn: (store: ReturnType<typeof useWorldStore>, push: (e: WsEnvelope) => void, scene: SceneBusEvent[]) => T): T {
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
      const scene: SceneBusEvent[] = [];
      store.onSceneEvent((e) => scene.push(e));
      const adapter = store.getMockAdapter() as unknown as { onEvent: (e: WsEnvelope) => void };
      const out = fn(store, (e) => adapter.onEvent(e), scene);
      store.stopRuntime();
      return out;
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it('a pure-meme resident_speak keeps text empty (not dropped) and stores the meme on the feed row', () => {
    withStore((store, push, scene) => {
      push(
        ev('resident_speak', {
          id: 880001,
          residentId: 'gemini-c',
          roomId: 'living_room',
          text: '',
          content: '[表情包:吃瓜]',
          meme: { id: 'gem_melon', label: '吃瓜', file: 'gem_melon.webp', url: '/api/memes/file/gem_melon' },
          expression: 'happy',
          audio_url: null,
        }),
      );
      const speak = scene.find((e) => e.type === 'speak')!;
      expect(speak.payload.text).toBe('');
      expect((speak.payload.meme as { id: string }).id).toBe('gem_melon');
      expect(speak.payload.expression).toBe('happy');
      const row = store.recentEvents.find((r) => String(r.id) === '880001')!;
      expect(row).toBeTruthy();
      expect(memeFromMetadata(row.metadata_json)?.label).toBe('吃瓜');
    });
  });

  it('text + meme keeps both; plain speech is unchanged', () => {
    withStore((store, push, scene) => {
      push(ev('resident_speak', { id: 880002, residentId: 'claude-a', roomId: 'living_room', text: '行吧', content: '行吧 [表情包:点头]', meme: { id: 'n', label: '点头', url: '/api/memes/file/n' } }, 2));
      push(ev('resident_speak', { id: 880003, residentId: 'claude-b', roomId: 'living_room', text: '你好', content: '你好' }, 3));
      const speaks = scene.filter((e) => e.type === 'speak');
      expect(speaks[0].payload.text).toBe('行吧');
      expect(speaks[1].payload.meme).toBeNull();
      expect(speaks[1].payload.text).toBe('你好');
      expect(store.recentEvents.some((r) => String(r.id) === '880003')).toBe(true);
    });
  });

  it('room_event_updated replaces the row in place: no duplicate, new content', () => {
    withStore((store, push) => {
      push(ev('resident_speak', { id: 880010, residentId: 'claude-a', roomId: 'living_room', text: '[图片]', content: '[图片]' }, 5));
      const before = store.recentEvents.length;
      const idx = store.recentEvents.findIndex((r) => String(r.id) === '880010');
      expect(idx).toBeGreaterThanOrEqual(0);
      push(ev('room_event_updated', { id: 880010, room_id: 'living_room', actor_id: 'claude-a', event_type: 'speak', content: '[图片|一碗拉面]', metadata: { visionSummary: '一碗拉面' } }, 6));
      expect(store.recentEvents).toHaveLength(before);
      const row = store.recentEvents.find((r) => String(r.id) === '880010')!;
      expect(row.content).toBe('[图片|一碗拉面]');
      expect(store.recentEvents.findIndex((r) => String(r.id) === '880010')).toBe(idx);
      // an update for an id we never saw must not create a row
      push(ev('room_event_updated', { id: 424242, content: '[图片|x]' }, 7));
      expect(store.recentEvents).toHaveLength(before);
    });
  });

  it('feeds_policy_updated and draft_published update the status and the draft', () => {
    withStore((store, push) => {
      store.pendingDrafts.push(normalizeDraft({ id: 'dr1', platform: 'tieba', status: 'approved', author_id: 'claude-a' }));
      push(ev('feeds_policy_updated', { publish_enabled: true, auto_comment_enabled: true, tieba_enabled: true, douyin_enabled: false, max_per_hour: 2, max_per_day: 9, updated_at: 1 }, 10));
      expect(store.feedsStatus?.auto_comment_enabled).toBe(true);
      expect(store.feedsStatus?.publish_platforms?.douyin).toBe(false);
      expect(store.feedsStatus?.comment_limits?.max_per_day).toBe(9);
      const before = store.feedsStatus?.tieba.comments_today ?? 0;
      push(ev('draft_published', { draft_id: 'dr1', platform: 'tieba', author_resident_id: 'claude-a', target_url: 'https://tieba.baidu.com/p/9', auto: true }, 11));
      const d = store.pendingDrafts.find((x) => x.id === 'dr1')!;
      expect(d.status).toBe('published');
      expect(d.target_url).toBe('https://tieba.baidu.com/p/9');
      expect(d.auto).toBe(true);
      expect(store.feedsStatus?.tieba.comments_today).toBe(before + 1);
    });
  });

  it('library_lookup keeps a short history and emits a scene event; library_knowledge_updated upserts', () => {
    withStore((store, push, scene) => {
      push(ev('library_lookup', { resident_id: 'claude-a', resident_name: '知橘', venue_id: 'community_library', carrying_phone: true, moved_to_library: true, query: '魔兽 12.0.5', hit_titles: ['a'], used_online: true, archived_entry_id: null, ts: 5 }, 20));
      expect(store.libraryLookups[0].query).toBe('魔兽 12.0.5');
      expect(scene.some((e) => e.type === 'library_lookup' && e.payload.used_online === true)).toBe(true);
      push(ev('library_lookup', { resident_id: '', query: 'ignored' }, 21));
      expect(store.libraryLookups).toHaveLength(1);

      push(ev('library_knowledge_updated', { action: 'added', entry: { entry_id: 'k1', title: 'K', summary: 's', category: 'custom' } }, 22));
      push(ev('library_knowledge_updated', { action: 'added', entry: { entry_id: 'k1', title: 'K', summary: 's', category: 'custom' } }, 23));
      expect(store.libraryEntries.filter((e) => e.entry_id === 'k1')).toHaveLength(1);
      push(ev('library_knowledge_updated', { action: 'deleted', entry_id: 'k1' }, 24));
      expect(store.libraryEntries.some((e) => e.entry_id === 'k1')).toBe(false);
    });
  });

  it('mediaUrl appends the user token to relative media and refuses foreign origins', () => {
    vi.stubGlobal('window', {
      location: { search: '', origin: 'http://localhost:5173' },
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    try {
      const store = useWorldStore();
      store.configureConnection({ mode: 'direct', baseUrl: 'http://backend:3456', token: 'se cret', perfProfile: 'standard' }, { persist: false });
      expect(store.mediaUrl('/api/memes/file/gem_melon')).toBe('http://backend:3456/api/memes/file/gem_melon?token=se%20cret');
      expect(store.mediaUrl('http://evil.example/x.png')).toBeNull();
      store.stopRuntime();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
