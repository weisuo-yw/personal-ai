import { describe, expect, it, vi } from 'vitest';
import type { DecorationRecord, MusicState, WsEnvelope } from '@/api/types';
import { normalizeSnapshot } from '@/api/normalize';
import {
  applyMusicLearningEvent,
  activeListenerIds,
  elapsedAt,
  isFeedBlocked,
  levelProgress,
  listenerRooms,
  normalizeFeedsStatus,
  normalizeLearning,
  normalizeMusic,
  normalizeMusicRoom,
  normalizePlaqueState,
  normalizePosterState,
  normalizeTrack,
  nowPlaying,
  roomsWithListeners,
  toEpochMs,
  type MusicLearningState,
} from '@/stores/music-learning';
import { buildStreamUrl, clampVolume, computeSeekSeconds, decidePlayback, trackKey } from '@/audio/music-logic';
import { MusicController } from '@/audio/music-controller';
import { layoutPoster, qualityStars, wrapLines } from '@/scene/decor/poster-art';
import { buildSlotAnchors } from '@/scene/decor/slots';
import { planDecorPlacements } from '@/scene/decor/controller';
import { decorSpecFor } from '@/scene/decor/catalog';
import { glbLayoutBoxes } from './helpers/glb-layout';

// ------------------------------------------------------------------------------------------- fixtures

const NOW = 1_800_000_000_000;

const track = (id: string, extra: Record<string, unknown> = {}) => ({
  track_id: id,
  title: `曲 ${id}`,
  artist: '艺人',
  album: '专辑',
  axis: 'jazz',
  axis_label: '爵士',
  duration_ms: 200_000,
  stream_url: `/api/music/stream/${id}`,
  ...extra,
});

const rawMusic = () => ({
  enabled: true,
  library: { count: 12, by_axis: { jazz: 7, lofi: 5 } },
  axes: [
    { key: 'jazz', label: '爵士' },
    { key: 'lofi', label: 'Lo-fi' },
  ],
  rooms: {
    living_room: {
      playing: true,
      track: track('t1'),
      started_at: NOW - 30_000,
      ends_at: NOW + 170_000,
      elapsed_ms: 30_000,
      picked_by: 'claude-a',
      mode: 'auto',
      listeners: ['claude-a', 'gemini-c'],
      queue: [track('t2')],
    },
    study: { playing: false, track: null, started_at: null, ends_at: null, elapsed_ms: 0, picked_by: null, mode: 'auto', listeners: [], queue: [] },
    kitchen: { playing: true, track: track('kx') }, // not a music room: ignored
  },
  taste: [{ resident_id: 'claude-a', name: '克劳德A', level: 2, score: 55, top_axes: ['jazz'], cultivation: { jazz: 3 }, favorites: [], listens_today: 4 }],
  taste_level_score: [0, 30, 80, 150],
});

const rawLearning = () => ({
  day: '2026-11-29',
  residents: [
    { resident_id: 'claude-a', name: '克劳德A', level: 2, xp: 55, streak: 3, notes_total: 9, notes_today: 1, xp_today: 12 },
    { resident_id: 'gemini-c', name: '双子C', level: 1, xp: 8, streak: 0, notes_total: 1, notes_today: 0, xp_today: 0 },
  ],
  recent_notes: [
    { note_id: 'n1', resident_id: 'claude-a', platform: 'tieba', topic: '编程', title: '闭包笔记', body: '闭包是…', quality: 8, xp: 12, reactions: 1, decor_id: 5, draft_id: null, created_at: NOW - 5000 },
  ],
  honor_plaque: { decor_id: 9, title: '本周学习之星', winner_id: 'claude-a', winner_name: '克劳德A', score: 88.5, notes: 7, week: '2026-W48' },
  level_xp: [0, 20, 60, 120],
  note_daily_cap: 6,
});

const rawFeeds = () => ({
  enabled: true,
  browser_available: true,
  publish_enabled: false,
  loads_today: 3,
  daily_cap: 20,
  douyin: { blocked_until: null, last_load_at: NOW - 60_000 },
  tieba: { blocked_until: NOW + 600_000, last_load_at: NOW - 120_000 },
});

function stateFrom(raw = rawMusic()): MusicLearningState {
  return {
    music: normalizeMusic(raw, NOW, NOW),
    learning: normalizeLearning(rawLearning()),
    feeds: normalizeFeedsStatus(rawFeeds()),
    unavailable: [],
  };
}

const ev = (type: string, payload: Record<string, unknown>, ts = NOW): Pick<WsEnvelope, 'type' | 'payload' | 'ts'> => ({
  type: type as WsEnvelope['type'],
  payload,
  ts,
});

// ------------------------------------------------------------------------------------ normalisation

describe('music / learning / feeds normalisation', () => {
  it('toEpochMs accepts ms, seconds, ISO and numeric strings, rejects junk', () => {
    expect(toEpochMs(NOW)).toBe(NOW);
    expect(toEpochMs(1_800_000_000)).toBe(1_800_000_000_000);
    expect(toEpochMs('1800000000000')).toBe(NOW);
    expect(toEpochMs('2026-11-29T00:00:00Z')).toBe(Date.parse('2026-11-29T00:00:00Z'));
    expect(toEpochMs(null)).toBeNull();
    expect(toEpochMs('soon')).toBeNull();
    expect(toEpochMs(0)).toBeNull();
  });

  it('snapshot.music: rooms are limited to living_room / study, tracks and taste are typed', () => {
    const m = normalizeMusic(rawMusic(), NOW, NOW)!;
    expect(Object.keys(m.rooms).sort()).toEqual(['living_room', 'study']);
    expect(m.library).toEqual({ count: 12, by_axis: { jazz: 7, lofi: 5 } });
    expect(m.axes[1]).toEqual({ key: 'lofi', label: 'Lo-fi' });
    const living = m.rooms.living_room!;
    expect(living.playing).toBe(true);
    expect(living.track?.track_id).toBe('t1');
    expect(living.elapsed_ms).toBe(30_000);
    expect(living.received_at).toBe(NOW);
    expect(living.listeners).toEqual(['claude-a', 'gemini-c']);
    expect(living.queue.map((t) => t.track_id)).toEqual(['t2']);
    expect(m.rooms.study!.playing).toBe(false);
    expect(m.taste[0]).toMatchObject({ resident_id: 'claude-a', level: 2, listens_today: 4, top_axes: ['jazz'] });
    expect(m.taste_level_score).toEqual([0, 30, 80, 150]);
  });

  it('playing:true without a usable track is not playing; garbage input never throws', () => {
    expect(normalizeMusicRoom({ playing: true, track: null }, NOW).playing).toBe(false);
    expect(normalizeMusicRoom({ playing: true, track: { title: 'no id' } }, NOW).playing).toBe(false);
    expect(normalizeMusicRoom('nope', NOW).playing).toBe(false);
    expect(normalizeMusic(null)).toBeNull();
    expect(normalizeMusic(42)).toBeNull();
    expect(normalizeMusic({ rooms: 'x', taste: 'y', axes: 7 }, NOW)).toMatchObject({ rooms: {}, taste: [], axes: [], enabled: true });
    expect(normalizeTrack({ track_id: 't', duration_ms: 'abc' })?.duration_ms).toBe(0);
  });

  it('derives elapsed_ms from started_at when the snapshot omits it, clamped to the song length', () => {
    const r = normalizeMusicRoom({ playing: true, track: track('t1'), started_at: NOW - 45_000 }, NOW, NOW);
    expect(r.elapsed_ms).toBe(45_000);
    const over = normalizeMusicRoom({ playing: true, track: track('t1'), started_at: NOW - 999_000 }, NOW, NOW);
    expect(over.elapsed_ms).toBe(200_000);
    // server clock far ahead of / behind the local one: only server_time matters
    expect(normalizeMusicRoom({ playing: true, track: track('t1'), started_at: NOW - 10_000 }, NOW + 5000, NOW).elapsed_ms).toBe(10_000);
  });

  it('snapshot.learning and feeds_status are typed; a missing plaque is null', () => {
    const l = normalizeLearning(rawLearning())!;
    expect(l.residents[0]).toMatchObject({ resident_id: 'claude-a', level: 2, streak: 3, xp_today: 12 });
    expect(l.recent_notes[0]).toMatchObject({ note_id: 'n1', quality: 8, decor_id: 5, draft_id: null });
    expect(l.honor_plaque).toMatchObject({ winner_name: '克劳德A', score: 88.5, week: '2026-W48' });
    expect(l.note_daily_cap).toBe(6);
    expect(normalizeLearning({ ...rawLearning(), honor_plaque: null })!.honor_plaque).toBeNull();
    const f = normalizeFeedsStatus(rawFeeds())!;
    expect(f).toMatchObject({ enabled: true, browser_available: true, publish_enabled: false, loads_today: 3, daily_cap: 20 });
    expect(isFeedBlocked(f.tieba, NOW)).toBe(true);
    expect(isFeedBlocked(f.douyin, NOW)).toBe(false);
    expect(isFeedBlocked(f.tieba, NOW + 700_000)).toBe(false);
  });

  it('normalizeSnapshot carries the three blocks through and leaves them absent on old backends', () => {
    const snap = normalizeSnapshot({ latest_seq: 3, meta: { server_time: NOW }, music: rawMusic(), learning: rawLearning(), feeds_status: rawFeeds() });
    expect(snap.music?.rooms.living_room?.track?.track_id).toBe('t1');
    expect(snap.learning?.residents).toHaveLength(2);
    expect(snap.feeds_status?.daily_cap).toBe(20);
    const old = normalizeSnapshot({ latest_seq: 1 });
    expect(old.music).toBeUndefined();
    expect(old.learning).toBeUndefined();
    expect(old.feeds_status).toBeUndefined();
    // Whole-snapshot replace: a snapshot without the block means "gone"
    expect('music' in normalizeSnapshot({ latest_seq: 2 })).toBe(false);
  });

  it('decoration states are tolerant', () => {
    expect(normalizePosterState({ title: 7, body: null, quality: '9', note_id: 12 })).toMatchObject({ title: '7', body: '', quality: 9, note_id: '12' });
    expect(normalizePosterState(undefined).title).toBe('');
    expect(normalizePosterState('{"title":"T","body":"B"}')).toMatchObject({ title: 'T', body: 'B' });
    expect(normalizePlaqueState({ winner_id: 'gemini-c', score: '3', notes: 2 })).toMatchObject({ winner_name: 'gemini-c', score: 3, notes: 2, title: '本周学习之星' });
    expect(normalizePlaqueState(null).notes).toBe(0);
  });
});

// ------------------------------------------------------------------------------------ WS increments

describe('music / learning WS events', () => {
  it('music_track_changed replaces the room, derives elapsed from the event time, pops the queue', () => {
    const s = stateFrom();
    const next = applyMusicLearningEvent(
      s,
      ev('music_track_changed', { room_id: 'living_room', track: track('t2'), started_at: NOW - 4000, ends_at: NOW + 196_000, picked_by: 'gemini-c', mode: 'request', listeners: ['gemini-c'] }),
      NOW + 100,
    );
    const r = next.music!.rooms.living_room!;
    expect(r.track?.track_id).toBe('t2');
    expect(r.playing).toBe(true);
    expect(r.elapsed_ms).toBe(4000);
    expect(r.received_at).toBe(NOW + 100);
    expect(r.mode).toBe('request');
    expect(r.listeners).toEqual(['gemini-c']);
    expect(r.queue).toEqual([]); // t2 left the queue
    // inputs are never mutated
    expect(s.music!.rooms.living_room!.track?.track_id).toBe('t1');
    // study untouched
    expect(next.music!.rooms.study).toBe(s.music!.rooms.study);
  });

  it('music_track_changed never seeks outside the song, whatever the clocks say', () => {
    const s = stateFrom();
    const future = applyMusicLearningEvent(s, ev('music_track_changed', { room_id: 'study', track: track('a'), started_at: NOW + 60_000 }), NOW);
    expect(future.music!.rooms.study!.elapsed_ms).toBe(0);
    const past = applyMusicLearningEvent(s, ev('music_track_changed', { room_id: 'study', track: track('a'), started_at: NOW - 9_999_999 }), NOW);
    expect(past.music!.rooms.study!.elapsed_ms).toBe(200_000);
  });

  it('ignores music events for other rooms or without a track (same reference back)', () => {
    const s = stateFrom();
    expect(applyMusicLearningEvent(s, ev('music_track_changed', { room_id: 'kitchen', track: track('a') }))).toBe(s);
    expect(applyMusicLearningEvent(s, ev('music_track_changed', { room_id: 'study' }))).toBe(s);
    expect(applyMusicLearningEvent(s, ev('music_stopped', { room_id: 'balcony' }))).toBe(s);
    expect(applyMusicLearningEvent(s, ev('no_such_event', {}))).toBe(s);
  });

  it('music_stopped silences the room and clears its listeners', () => {
    const next = applyMusicLearningEvent(stateFrom(), ev('music_stopped', { room_id: 'living_room' }), NOW);
    const r = next.music!.rooms.living_room!;
    expect(r.playing).toBe(false);
    expect(r.track).toBeNull();
    expect(r.listeners).toEqual([]);
    expect(trackKey(r)).toBeNull();
  });

  it('music_requested queues once; music_library_updated adds to the count', () => {
    let s = applyMusicLearningEvent(stateFrom(), ev('music_requested', { room_id: 'study', by: 'claude-a', track: track('q1') }));
    s = applyMusicLearningEvent(s, ev('music_requested', { room_id: 'study', by: 'claude-a', track: track('q1') }));
    expect(s.music!.rooms.study!.queue.map((t) => t.track_id)).toEqual(['q1']);
    s = applyMusicLearningEvent(s, ev('music_library_updated', { added: 3 }));
    expect(s.music!.library.count).toBe(15);
    expect(applyMusicLearningEvent(s, ev('music_library_updated', { added: 0 }))).toBe(s);
  });

  it('music_track_unavailable stops that song, drops it from queues and remembers it', () => {
    let s = applyMusicLearningEvent(stateFrom(), ev('music_requested', { room_id: 'study', track: track('t1') }));
    s = applyMusicLearningEvent(s, ev('music_track_unavailable', { track_id: 't1' }), NOW + 5);
    expect(s.unavailable).toEqual(['t1']);
    expect(s.music!.rooms.living_room!.playing).toBe(false);
    expect(s.music!.rooms.study!.queue).toEqual([]);
    expect(trackKey(s.music!.rooms.living_room, new Set(s.unavailable))).toBeNull();
    // the same id twice is stored once; another id keeps playing
    const again = applyMusicLearningEvent(s, ev('music_track_unavailable', { track_id: 't1' }));
    expect(again.unavailable).toEqual(['t1']);
    const other = applyMusicLearningEvent(stateFrom(), ev('music_track_unavailable', { track_id: 'zzz' }));
    expect(other.music!.rooms.living_room!.playing).toBe(true);
  });

  it('events that arrive before the first snapshot build a state instead of crashing', () => {
    const empty: MusicLearningState = { music: null, learning: null, feeds: null, unavailable: [] };
    const next = applyMusicLearningEvent(empty, ev('music_track_changed', { room_id: 'study', track: track('a'), started_at: NOW }), NOW);
    expect(next.music?.rooms.study?.playing).toBe(true);
    expect(applyMusicLearningEvent(empty, ev('learning_level_up', { resident_id: 'claude-a', level: 3 }))).toBe(empty);
  });

  it('taste_level_up / learning_level_up only raise levels of known residents', () => {
    let s = applyMusicLearningEvent(stateFrom(), ev('taste_level_up', { resident_id: 'claude-a', level: 3, axis: 'jazz' }));
    expect(s.music!.taste[0].level).toBe(3);
    s = applyMusicLearningEvent(s, ev('taste_level_up', { resident_id: 'claude-a', level: 1, axis: 'jazz' }));
    expect(s.music!.taste[0].level).toBe(3);
    s = applyMusicLearningEvent(s, ev('learning_level_up', { resident_id: 'gemini-c', level: 2 }));
    expect(s.learning!.residents.find((r) => r.resident_id === 'gemini-c')!.level).toBe(2);
    expect(applyMusicLearningEvent(s, ev('learning_level_up', { resident_id: 'ghost', level: 9 })).learning!.residents).toHaveLength(2);
  });

  it('learning_note_posted prepends the note once and bumps the author counters', () => {
    const payload = { note_id: 'n2', resident_id: 'gemini-c', title: '新笔记', topic: '数学', quality: 7, xp: 10, level: 2, poster: { decor_id: 11 } };
    const s = applyMusicLearningEvent(stateFrom(), ev('learning_note_posted', payload));
    expect(s.learning!.recent_notes.map((n) => n.note_id)).toEqual(['n2', 'n1']);
    expect(s.learning!.recent_notes[0]).toMatchObject({ title: '新笔记', xp: 10, decor_id: 11, reactions: 0 });
    const c = s.learning!.residents.find((r) => r.resident_id === 'gemini-c')!;
    expect(c).toMatchObject({ notes_total: 2, notes_today: 1, xp: 18, xp_today: 10, level: 2 });
    // a replayed event must not double count
    const again = applyMusicLearningEvent(s, ev('learning_note_posted', payload));
    expect(again.learning!.recent_notes).toHaveLength(2);
    expect(again.learning!.residents.find((r) => r.resident_id === 'gemini-c')!.notes_total).toBe(2);
  });

  it('learning_reaction counts on a known note only', () => {
    let s = applyMusicLearningEvent(stateFrom(), ev('learning_reaction', { note_id: 'n1', actor_id: 'gemini-c', author_id: 'claude-a' }));
    expect(s.learning!.recent_notes[0].reactions).toBe(2);
    const unknown = applyMusicLearningEvent(s, ev('learning_reaction', { note_id: 'zz' }));
    expect(unknown).toBe(s);
    s = unknown;
  });

  it('learning_star updates the plaque info only when it was placed', () => {
    const base = stateFrom();
    expect(applyMusicLearningEvent(base, ev('learning_star', { resident_id: 'gemini-c', name: '双子C', prize: '周冠军', score: 90, plaque_placed: false }))).toBe(base);
    const s = applyMusicLearningEvent(base, ev('learning_star', { resident_id: 'gemini-c', name: '双子C', prize: '周冠军', score: 90, plaque_placed: true }));
    expect(s.learning!.honor_plaque).toMatchObject({ winner_id: 'gemini-c', winner_name: '双子C', score: 90, title: '周冠军', week: '2026-W48' });
  });

  it('feed_status blocks / unblocks a platform, feed_browsed stamps the last load', () => {
    const base = stateFrom();
    let s = applyMusicLearningEvent(base, ev('feed_status', { platform: 'douyin', status: 'blocked', blocked_until: NOW + 900_000 }));
    expect(isFeedBlocked(s.feeds!.douyin, NOW)).toBe(true);
    s = applyMusicLearningEvent(s, ev('feed_status', { platform: 'douyin', status: 'ok' }));
    expect(s.feeds!.douyin.blocked_until).toBeNull();
    s = applyMusicLearningEvent(s, ev('feed_browsed', { resident_id: 'claude-a', platform: 'tieba', kind: 'search', query: 'x', count: 5 }, NOW + 7000));
    expect(s.feeds!.tieba.last_load_at).toBe(NOW + 7000);
    expect(s.feeds!.tieba.blocked_until).toBe(NOW + 600_000); // untouched
    expect(applyMusicLearningEvent(base, ev('feed_status', { platform: 'weibo', status: 'ok' }))).toBe(base);
  });
});

// ------------------------------------------------------------------------------------ derived views

describe('listeners and derived views', () => {
  it('listeners come from music.rooms[room].listeners of PLAYING rooms only', () => {
    const m = normalizeMusic(rawMusic(), NOW, NOW) as MusicState;
    expect([...listenerRooms(m).entries()]).toEqual([
      ['claude-a', 'living_room'],
      ['gemini-c', 'living_room'],
    ]);
    expect(roomsWithListeners(m)).toEqual(new Set(['living_room']));
    // activity is irrelevant: a resident whose activity says nothing still listens, one in another room does not show notes
    const roomOf = (id: string) => (id === 'claude-a' ? 'living_room' : 'bedroom_gemini_c');
    expect(activeListenerIds(m, roomOf)).toEqual(['claude-a']);
    const stopped = applyMusicLearningEvent(stateFrom(), ev('music_stopped', { room_id: 'living_room' })).music;
    expect(listenerRooms(stopped).size).toBe(0);
    expect(listenerRooms(null).size).toBe(0);
  });

  it('nowPlaying lists playing rooms with their track', () => {
    expect(nowPlaying(normalizeMusic(rawMusic(), NOW, NOW)).map((p) => [p.room, p.track.track_id])).toEqual([['living_room', 't1']]);
    expect(nowPlaying(null)).toEqual([]);
  });

  it('levelProgress walks a cumulative threshold table', () => {
    const table = [0, 20, 60, 120];
    expect(levelProgress(10, table)).toMatchObject({ into: 10, span: 20, pct: 50, next: 20, maxed: false });
    expect(levelProgress(20, table)).toMatchObject({ into: 0, span: 40, pct: 0, next: 60 });
    expect(levelProgress(55, table)).toMatchObject({ pct: 88, next: 60 });
    expect(levelProgress(500, table)).toMatchObject({ pct: 100, next: null, maxed: true });
    expect(levelProgress(5, [])).toBeNull();
    expect(levelProgress(5, undefined)).toBeNull();
  });

  it('elapsedAt follows the local clock and stops at the song end', () => {
    const r = normalizeMusic(rawMusic(), NOW, NOW)!.rooms.living_room!;
    expect(elapsedAt(r, NOW)).toBe(30_000);
    expect(elapsedAt(r, NOW + 10_000)).toBe(40_000);
    expect(elapsedAt(r, NOW + 9_999_999)).toBe(200_000);
    expect(elapsedAt({ ...r, playing: false }, NOW)).toBe(0);
  });
});

// ------------------------------------------------------------------------------- playback decisions

describe('song switching and seeking', () => {
  const room = (over: Record<string, unknown> = {}) => normalizeMusicRoom({ playing: true, track: track('t1'), started_at: NOW - 30_000, elapsed_ms: 30_000, ...over }, NOW, NOW);

  it('track_id + started_at is the identity; only a change of it switches songs', () => {
    const a = trackKey(room())!;
    expect(a).toBe(`t1@${NOW - 30_000}`);
    // same song, a fresh snapshot with a different elapsed_ms: keep playing
    expect(decidePlayback(a, trackKey(room({ elapsed_ms: 31_000 })))).toBe('keep');
    // same track replayed (new started_at): switch
    expect(decidePlayback(a, trackKey(room({ started_at: NOW })))).toBe('start');
    // other track: switch
    expect(decidePlayback(a, trackKey(room({ track: track('t9') })))).toBe('start');
    // nothing playing before: start
    expect(decidePlayback(null, a)).toBe('start');
  });

  it('playing:false, no track, unavailable or no stream_url -> silence', () => {
    const a = trackKey(room())!;
    expect(trackKey(room({ playing: false }))).toBeNull();
    expect(trackKey(undefined)).toBeNull();
    expect(trackKey(room(), new Set(['t1']))).toBeNull();
    expect(trackKey(room({ track: track('t1', { stream_url: '' }) }))).toBeNull();
    expect(decidePlayback(a, null)).toBe('stop');
    expect(decidePlayback(null, null)).toBe('keep'); // already silent
  });

  it('seek = elapsed_ms + time since the state arrived; null when the song is over', () => {
    const r = room();
    expect(computeSeekSeconds(r, NOW)).toBe(30);
    expect(computeSeekSeconds(r, NOW + 2500)).toBe(32.5);
    expect(computeSeekSeconds(r, NOW - 5000)).toBe(30); // a clock that moved back never rewinds
    expect(computeSeekSeconds(r, NOW + 170_000)).toBeNull(); // 200s song, 30s + 170s
    expect(computeSeekSeconds(r, NOW + 169_600)).toBeNull(); // within 500 ms of the end
    expect(computeSeekSeconds(r, NOW + 160_000)).toBe(190);
    // unknown duration: keep seeking forward
    expect(computeSeekSeconds(normalizeMusicRoom({ playing: true, track: track('t1', { duration_ms: 0 }), elapsed_ms: 10_000 }, NOW, NOW), NOW + 1000)).toBe(11);
  });

  it('volume is clamped', () => {
    expect(clampVolume(2)).toBe(1);
    expect(clampVolume(-1)).toBe(0);
    expect(clampVolume('x')).toBe(0.6);
    expect(clampVolume(0.25)).toBe(0.25);
  });
});

describe('stream URL + token', () => {
  const t = { baseUrl: 'http://backend.test:3456/', token: 'USER-TOKEN', pageOrigin: 'http://localhost:5173' };

  it('appends the user token to a relative stream_url on the configured backend', () => {
    expect(buildStreamUrl('/api/music/stream/t1', t)).toBe('http://backend.test:3456/api/music/stream/t1?token=USER-TOKEN');
    expect(buildStreamUrl('api/music/stream/t1', t)).toBe('http://backend.test:3456/api/music/stream/t1?token=USER-TOKEN');
    expect(buildStreamUrl('/s?x=1', t)).toBe('http://backend.test:3456/s?x=1&token=USER-TOKEN');
  });

  it('url-encodes the token and replaces a token the backend already put in the URL', () => {
    expect(buildStreamUrl('/s', { ...t, token: 'a b&c' })).toBe('http://backend.test:3456/s?token=a%20b%26c');
    expect(buildStreamUrl('/s?token=OTHER&x=1', t)).toBe('http://backend.test:3456/s?x=1&token=USER-TOKEN');
    expect(buildStreamUrl('/s?x=1&token=OTHER', t)).toBe('http://backend.test:3456/s?x=1&token=USER-TOKEN');
  });

  it('same-origin proxy mode (empty base) keeps relative URLs', () => {
    expect(buildStreamUrl('/api/music/stream/t1', { ...t, baseUrl: '' })).toBe('/api/music/stream/t1?token=USER-TOKEN');
  });

  it('never sends the token to another host', () => {
    expect(buildStreamUrl('http://evil.test/a.mp3', t)).toBeNull();
    expect(buildStreamUrl('//evil.test/a.mp3', t)).toBeNull();
    expect(buildStreamUrl('http://backend.test:3456/a.mp3', t)).toBe('http://backend.test:3456/a.mp3?token=USER-TOKEN');
    expect(buildStreamUrl('http://evil.test/a.mp3', { ...t, baseUrl: '' })).toBeNull();
    expect(buildStreamUrl('', t)).toBeNull();
  });

  it('without a configured token no token parameter is added (nothing is invented)', () => {
    expect(buildStreamUrl('/s', { ...t, token: '' })).toBe('http://backend.test:3456/s');
  });
});

// -------------------------------------------------------------------------------- audio controller

class FakeAudio {
  src = '';
  volume = 1;
  preload = '';
  loop = false;
  currentTime = 0;
  duration = 200;
  readyState = 4;
  paused = true;
  private handlers = new Map<string, Array<() => void>>();
  playImpl: () => Promise<void> = () => Promise.resolve();
  plays = 0;
  addEventListener(name: string, fn: () => void) {
    this.handlers.set(name, [...(this.handlers.get(name) || []), fn]);
  }
  emit(name: string) {
    for (const fn of this.handlers.get(name) || []) fn();
  }
  setAttribute() {}
  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }
  load() {}
  pause() {
    this.paused = true;
  }
  play() {
    this.plays++;
    return this.playImpl().then(() => {
      this.paused = false;
      this.emit('playing');
    });
  }
}

function setup() {
  const audios: FakeAudio[] = [];
  const statuses: unknown[] = [];
  const ctl = new MusicController(
    (s) => statuses.push(s),
    () => {
      const a = new FakeAudio();
      audios.push(a);
      return a as unknown as HTMLAudioElement;
    },
  );
  // first created slot = living_room, second = study (MUSIC_ROOMS order)
  const input = (music: MusicState | null, over: Partial<Parameters<MusicController['sync']>[0]> = {}) => ({
    music,
    target: { baseUrl: 'http://backend.test:3456', token: 'USER-TOKEN' },
    unavailable: new Set<string>(),
    allowed: true,
    ...over,
  });
  return { ctl, audios, statuses, input };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('MusicController (fake <audio>)', () => {
  it('starts the playing room with a seeked, tokened URL and leaves the silent room alone', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW + 2000);
    const { ctl, audios, input } = setup();
    ctl.sync(input(normalizeMusic(rawMusic(), NOW, NOW)));
    vi.useRealTimers();
    await flush();
    const living = audios[0];
    expect(living.src).toBe('http://backend.test:3456/api/music/stream/t1?token=USER-TOKEN');
    expect(living.currentTime).toBeCloseTo(32, 3); // 30 s elapsed + 2 s since the snapshot arrived
    expect(living.paused).toBe(false);
    expect(audios[1].src).toBe('');
    expect(ctl.status().sounding).toEqual(['living_room']);
    ctl.dispose();
  });

  it('keeps playing across a fresh snapshot of the same song, switches on a new started_at, stops on playing:false', async () => {
    const { ctl, audios, input } = setup();
    const m = normalizeMusic(rawMusic(), NOW, NOW)!;
    ctl.sync(input(m));
    await flush();
    const living = audios[0];
    const firstSrc = living.src;
    living.currentTime = 44; // the audio has advanced on its own
    ctl.sync(input(normalizeMusic({ ...rawMusic(), rooms: { ...rawMusic().rooms, living_room: { ...rawMusic().rooms.living_room, elapsed_ms: 31_000 } } }, NOW + 1000, NOW + 1000)));
    expect(living.currentTime).toBe(44); // untouched: same track_id + started_at
    expect(living.plays).toBe(1);

    // same track, restarted: new started_at -> switch (reload + seek near 0)
    const restarted = applyMusicLearningEvent(stateFrom(), ev('music_track_changed', { room_id: 'living_room', track: track('t1'), started_at: NOW + 500, listeners: [] }), NOW + 500).music!;
    ctl.sync(input(restarted));
    await flush();
    expect(living.plays).toBe(2);
    expect(living.src).toBe(firstSrc);
    expect(living.currentTime).toBeLessThan(5);

    ctl.sync(input(applyMusicLearningEvent({ ...stateFrom(), music: restarted }, ev('music_stopped', { room_id: 'living_room' })).music));
    expect(living.paused).toBe(true);
    expect(living.src).toBe('');
    ctl.dispose();
  });

  it('autoplay refusal is not an error: blocked until a user gesture, then it plays with a fresh seek', async () => {
    const { ctl, audios, input } = setup();
    let blockedOnce = true;
    const origCreate = audios;
    void origCreate;
    ctl.sync(input(null)); // creates both slots
    audios[0].playImpl = () => {
      if (blockedOnce) return Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
      return Promise.resolve();
    };
    ctl.sync(input(normalizeMusic(rawMusic(), NOW, NOW)));
    await flush();
    expect(ctl.status().blocked).toBe(true);
    expect(ctl.hasBlocked()).toBe(true);
    expect(ctl.status().sounding).toEqual([]);
    expect(ctl.status().failed).toEqual([]); // not a failure

    blockedOnce = false;
    ctl.retryBlocked();
    await flush();
    expect(ctl.status().blocked).toBe(false);
    expect(audios[0].paused).toBe(false);
    ctl.dispose();
  });

  it('a song reported unavailable (or a load error) is skipped without retry loops, the next song plays', async () => {
    const { ctl, audios, input } = setup();
    const m = normalizeMusic(rawMusic(), NOW, NOW)!;
    ctl.sync(input(m, { unavailable: new Set(['t1']) }));
    await flush();
    expect(audios[0].src).toBe('');
    expect(audios[0].plays).toBe(0);

    // a 404 while loading: quietly given up on, same key is not retried
    ctl.sync(input(m));
    await flush();
    expect(audios[0].plays).toBe(1);
    audios[0].emit('error');
    expect(ctl.status().failed).toEqual(['living_room']);
    ctl.sync(input(m));
    await flush();
    expect(audios[0].plays).toBe(1);

    // the backend moves on: the new song plays and the failure is forgotten
    const next = applyMusicLearningEvent({ ...stateFrom(), music: m }, ev('music_track_changed', { room_id: 'living_room', track: track('t3'), started_at: NOW + 10_000, listeners: [] }), NOW + 10_000).music!;
    ctl.sync(input(next));
    await flush();
    expect(audios[0].plays).toBe(2);
    expect(audios[0].src).toContain('/t3?');
    expect(ctl.status().failed).toEqual([]);
    ctl.dispose();
  });

  it('muting / disallowing silences everything; unmuting resumes with the song still going', async () => {
    const { ctl, audios, input } = setup();
    const m = normalizeMusic(rawMusic(), NOW, NOW)!;
    ctl.setPrefs({ muted: true });
    ctl.sync(input(m));
    await flush();
    expect(audios[0].plays).toBe(0);
    ctl.setPrefs({ muted: false });
    await flush();
    expect(audios[0].plays).toBe(1);
    ctl.sync(input(m, { allowed: false })); // e.g. mock data source
    expect(audios[0].paused).toBe(true);
    ctl.setPrefs({ muted: false, rooms: { living_room: false, study: true } });
    ctl.sync(input(m));
    expect(audios[0].src).toBe('');
    ctl.setPrefs({ muted: false, rooms: { living_room: true, study: true } });
    ctl.dispose();
  });

  it('never plays a song that is already over', async () => {
    const { ctl, audios, input } = setup();
    const late = normalizeMusic({ ...rawMusic(), rooms: { living_room: { ...rawMusic().rooms.living_room, elapsed_ms: 199_900 } } }, NOW, NOW)!;
    ctl.sync(input(late));
    await flush();
    expect(audios[0].plays).toBe(0);
    ctl.dispose();
  });
});

// -------------------------------------------------------------------------------- poster text layout

describe('poster text layout', () => {
  // 10 px per character: simple and deterministic
  const measure = (s: string) => Array.from(s).length * 10;

  it('wraps by width, honours newlines and caps the lines with an ellipsis', () => {
    expect(wrapLines(measure, 'abcdefghij', 50, 5).lines).toEqual(['abcde', 'fghij']);
    expect(wrapLines(measure, '第一行\n第二行', 100, 5).lines).toEqual(['第一行', '第二行']);
    const cut = wrapLines(measure, '一二三四五六七八九十'.repeat(3), 50, 2);
    expect(cut.truncated).toBe(true);
    expect(cut.lines).toHaveLength(2);
    expect(cut.lines[1].endsWith('…')).toBe(true);
    expect(measure(cut.lines[1])).toBeLessThanOrEqual(50);
    expect(wrapLines(measure, '', 50, 3).lines).toEqual([]);
    expect(wrapLines(measure, 'a\n\n\n', 50, 3).lines).toEqual(['a']);
  });

  it('lays out the title (2 lines) and the body from the note as-is', () => {
    const l = layoutPoster(measure, measure, { title: '一个很长很长很长很长的标题要换行显示出来', body: '正文第一段\n正文第二段' }, 100, 10);
    expect(l.title.length).toBeLessThanOrEqual(2);
    expect(l.body).toEqual(['正文第一段', '正文第二段']);
    expect(layoutPoster(measure, measure, { title: '', body: '' }, 100).title).toEqual(['（无题）']);
  });

  it('quality stars scale 0-1, 0-10 and 0-100 inputs', () => {
    expect(qualityStars(0)).toBe(0);
    expect(qualityStars(0.8)).toBe(4);
    expect(qualityStars(8)).toBe(4);
    expect(qualityStars(100)).toBe(5);
    expect(qualityStars(NaN)).toBe(0);
  });
});

// ------------------------------------------------------------------------------ decorations (3D plan)

describe('study poster / honor plaque / unknown wall decorations', () => {
  const anchors = buildSlotAnchors(glbLayoutBoxes());
  const dec = (id: string, itemKey: string, room: string | null, slot: string | null, state: Record<string, unknown> | null = null): DecorationRecord => ({
    decor_id: id,
    item_key: itemKey,
    room_id: room,
    slot_key: slot,
    placed: true,
    state,
  });

  it('places study_poster on wall slots of study / living room / bedroom / balcony, uniform size, state carried', () => {
    const plan = planDecorPlacements(
      [
        dec('p1', 'study_poster', 'study', 'study_wall', { note_id: 'n1', title: '闭包', body: '正文' }),
        dec('p2', 'study_poster', 'living_room', 'wall_left', { title: 'x' }),
        dec('p3', 'study_poster', 'bedroom_claude_a', 'wall', {}),
        dec('p4', 'study_poster', 'balcony', 'balcony_wall', null),
      ],
      anchors,
    );
    expect(plan.map((p) => p.id).sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
    for (const p of plan) {
      expect(p.anchor.mount).toBe('wall');
      expect(p.scale).toBe(1); // never stretched like a garland
      expect(p.spec.uniform).toBe(true);
    }
    expect(plan.find((p) => p.id === 'p1')!.state.title).toBe('闭包');
    expect(plan.find((p) => p.id === 'p4')!.state).toEqual({});
  });

  it('an unknown poster slot (loft_wall) falls back to a free wall slot in that room, an unknown room is skipped', () => {
    const plan = planDecorPlacements([dec('p1', 'study_poster', 'study', 'loft_wall'), dec('p2', 'study_poster', 'attic', 'loft_wall')], anchors);
    expect(plan.map((p) => [p.id, p.anchor.slotKey])).toEqual([['p1', 'study_wall']]);
  });

  it('hangs the honor plaque on the living-room wall, preferring the dedicated honor slot over a garland slot', () => {
    const plan = planDecorPlacements([dec('h1', 'honor_plaque', 'living_room', 'honor_wall', { winner_name: 'A' }), dec('h2', 'honor_plaque', 'living_room', 'mystery_slot', {})], anchors);
    expect(plan.find((p) => p.id === 'h1')!.anchor.slotKey).toBe('honor_wall');
    // an unknown slot name still lands on a living-room WALL slot (never a desk), and not on the taken one
    const h2 = plan.find((p) => p.id === 'h2')!;
    expect(h2.anchor.mount).toBe('wall');
    expect(h2.anchor.roomId).toBe('living_room');
    expect(h2.anchor.slotKey).not.toBe('honor_wall');
    // an existing garland slot is honoured as given
    const onLeft = planDecorPlacements([dec('h3', 'honor_plaque', 'living_room', 'wall_left')], anchors);
    expect(onLeft[0].anchor.slotKey).toBe('wall_left');
  });

  it('unknown item keys on a wall slot degrade to a generic wall ornament (no crash, still visible)', () => {
    const plan = planDecorPlacements([dec('u1', 'future_tapestry', 'study', 'study_wall', { whatever: 1 }), dec('u2', 'DECOR_neon_sign', 'living_room', 'wall_right')], anchors);
    expect(plan).toHaveLength(2);
    for (const p of plan) {
      expect(p.anchor.mount).toBe('wall');
      expect(p.spec.uniform).toBe(true);
      const model = p.spec.build(p.state);
      let meshes = 0;
      model.root.traverse((o) => {
        if ((o as { isMesh?: boolean }).isMesh) meshes++;
      });
      expect(meshes).toBeGreaterThan(2);
    }
    // an unknown item on a desk slot still becomes the parcel stand-in, as before
    const desk = planDecorPlacements([dec('u3', 'future_gizmo', 'bedroom_claude_a', 'desk')], anchors);
    expect(desk[0].anchor.mount).toBe('surface');
  });

  it('decorSpecFor: unknown key + wall type -> ornament, otherwise parcel; known models build with odd states', () => {
    expect(decorSpecFor('mystery', 'wall')?.mount).toBe('wall');
    expect(decorSpecFor('mystery', 'desk')?.mount).toBe('surface');
    for (const bad of [null, undefined, {}, { title: 123, body: ['x'] }, { winner_name: null }]) {
      expect(() => decorSpecFor('study_poster')!.build(bad as never)).not.toThrow();
      expect(() => decorSpecFor('honor_plaque')!.build(bad as never)).not.toThrow();
    }
  });
});
