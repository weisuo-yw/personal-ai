import type {
  DouyinCliLogin,
  DouyinCliStatus,
  FeedPlatformStatus,
  FeedsStatus,
  HonorPlaque,
  LearningNote,
  LearningResidentRow,
  LearningState,
  MusicRoomId,
  MusicRoomState,
  MusicState,
  MusicTasteRow,
  MusicTrack,
  StudyPosterState,
  HonorPlaqueState,
  WsEnvelope,
} from '@/api/types';

/**
 * Pure normalisation + merge logic for the music / learning / feeds contract:
 *  - `snapshot.music` / `snapshot.learning` / `snapshot.feeds_status` -> tolerant, fully typed state;
 *  - WS increments (`music_*`, `taste_level_up`, `learning_*`, `feed_*`) -> a new state (inputs are never mutated).
 * No Vue / DOM in here so every rule is unit-testable.
 */

type Raw = Record<string, unknown>;

/** Rooms / venues with real audio streaming support. */
export const MUSIC_ROOMS: readonly MusicRoomId[] = ['living_room', 'study', 'cafe_corner'] as const;

export function isMusicRoom(id: unknown): id is MusicRoomId {
  return id === 'living_room' || id === 'study' || id === 'cafe_corner';
}

const RECENT_NOTES_CAP = 30;

function asObj(v: unknown): Raw | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null;
}

function str(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return fallback;
}

function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x) => x !== null && x !== undefined && x !== '').map(String) : [];
}

function parseJson(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

/** Epoch ms / unix seconds / SQLite UTC ("YYYY-MM-DD HH:MM:SS") / ISO string -> epoch ms (null when unusable). */
export function toEpochMs(v: unknown): number | null {
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v <= 0) return null;
    return v < 1e11 ? Math.round(v * 1000) : v;
  }
  if (typeof v === 'string' && v.trim()) {
    const t = v.trim();
    if (/^\d+(\.\d+)?$/.test(t)) return toEpochMs(Number(t));
    // SQLite UTC timestamp without timezone suffix ("2026-12-01 07:58:00") must be parsed as UTC, not local time
    const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(t)
      ? `${t.replace(' ', 'T')}Z`
      : t;
    const parsed = Date.parse(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ music

export function normalizeTrack(raw: unknown): MusicTrack | null {
  const o = asObj(parseJson(raw));
  if (!o) return null;
  const id = str(o.track_id ?? o.id);
  if (!id) return null;
  return {
    track_id: id,
    title: str(o.title, '未命名曲目'),
    artist: str(o.artist),
    album: str(o.album),
    axis: str(o.axis),
    axis_label: str(o.axis_label ?? o.axis),
    duration_ms: Math.max(0, num(o.duration_ms)),
    stream_url: str(o.stream_url),
  };
}

function normalizeTracks(raw: unknown): MusicTrack[] {
  return Array.isArray(raw) ? raw.map(normalizeTrack).filter((t): t is MusicTrack => !!t) : [];
}

export function emptyMusicRoom(now = Date.now()): MusicRoomState {
  return {
    playing: false,
    track: null,
    started_at: null,
    ends_at: null,
    elapsed_ms: 0,
    received_at: now,
    picked_by: null,
    mode: 'auto',
    listeners: [],
    queue: [],
  };
}

/**
 * One `rooms[room]` row. `elapsed_ms` is server-computed in snapshots; when it is missing it is derived from
 * `started_at` against `serverNow` (the snapshot's `meta.server_time`, else the local clock).
 */
export function normalizeMusicRoom(raw: unknown, now = Date.now(), serverNow: number | null = null): MusicRoomState {
  const o = asObj(parseJson(raw));
  if (!o) return emptyMusicRoom(now);
  const track = normalizeTrack(o.track);
  const startedAt = toEpochMs(o.started_at);
  const endsAt = toEpochMs(o.ends_at);
  let elapsed = num(o.elapsed_ms, NaN);
  if (!Number.isFinite(elapsed)) elapsed = startedAt !== null ? (serverNow ?? now) - startedAt : 0;
  const duration = track?.duration_ms || 0;
  elapsed = Math.max(0, duration > 0 ? Math.min(elapsed, duration) : elapsed);
  return {
    playing: Boolean(o.playing) && !!track,
    track,
    started_at: startedAt,
    ends_at: endsAt,
    elapsed_ms: elapsed,
    received_at: now,
    picked_by: o.picked_by === null || o.picked_by === undefined || o.picked_by === '' ? null : String(o.picked_by),
    mode: o.mode === 'request' ? 'request' : 'auto',
    listeners: strList(o.listeners),
    queue: normalizeTracks(o.queue),
  };
}

function normalizeTasteRow(raw: unknown): MusicTasteRow | null {
  const o = asObj(raw);
  if (!o) return null;
  const id = str(o.resident_id);
  if (!id) return null;
  return {
    resident_id: id,
    name: str(o.name, id),
    level: Math.max(0, Math.round(num(o.level))),
    score: num(o.score),
    top_axes: strList(o.top_axes),
    cultivation: asObj(parseJson(o.cultivation)) ?? {},
    favorites: Array.isArray(o.favorites) ? o.favorites : [],
    listens_today: Math.max(0, Math.round(num(o.listens_today))),
  };
}

export function emptyMusicState(): MusicState {
  return { enabled: true, library: { count: 0, by_axis: {} }, axes: [], rooms: {}, taste: [], taste_level_score: [] };
}

export function normalizeMusic(raw: unknown, now = Date.now(), serverNow: number | null = null): MusicState | null {
  const o = asObj(parseJson(raw));
  if (!o) return null;
  const lib = asObj(o.library) ?? {};
  const byAxis: Record<string, number> = {};
  for (const [k, v] of Object.entries(asObj(lib.by_axis) ?? {})) byAxis[k] = Math.max(0, Math.round(num(v)));
  const roomsRaw = asObj(o.rooms) ?? {};
  const rooms: MusicState['rooms'] = {};
  for (const id of MUSIC_ROOMS) {
    if (roomsRaw[id] !== undefined) rooms[id] = normalizeMusicRoom(roomsRaw[id], now, serverNow);
  }
  // v2.2 flat music shape: { venue_id, playing, track_title, stream_url, started_at }
  if (o.stream_url || o.track_title || o.venue_id) {
    const targetRoom: MusicRoomId = isMusicRoom(o.venue_id) ? o.venue_id : 'cafe_corner';
    const streamUrl = str(o.stream_url);
    const title = str(o.track_title, '街角咖啡馆电台');
    const startedAt = toEpochMs(o.started_at);
    const playing = Boolean(o.playing) && Boolean(streamUrl || title);
    const track: MusicTrack | null = playing
      ? {
          track_id: str(o.track_id, `venue:${targetRoom}:${title}`),
          title,
          artist: str(o.artist, '街角咖啡馆'),
          album: str(o.album),
          axis: str(o.axis, 'cafe'),
          axis_label: str(o.axis_label, '咖啡馆电台'),
          duration_ms: Math.max(0, num(o.duration_ms)),
          stream_url: streamUrl,
        }
      : null;
    rooms[targetRoom] = {
      playing,
      track,
      started_at: startedAt,
      ends_at: toEpochMs(o.ends_at),
      elapsed_ms: startedAt !== null ? Math.max(0, (serverNow ?? now) - startedAt) : 0,
      received_at: now,
      picked_by: o.picked_by ? String(o.picked_by) : null,
      mode: o.mode === 'request' ? 'request' : 'auto',
      listeners: strList(o.listeners),
      queue: [],
    };
  }
  return {
    enabled: o.enabled === undefined ? true : Boolean(o.enabled),
    library: { count: Math.max(0, Math.round(num(lib.count))), by_axis: byAxis },
    axes: Array.isArray(o.axes)
      ? (o.axes as unknown[])
          .map((a) => asObj(a))
          .filter((a): a is Raw => !!a && !!str(a.key))
          .map((a) => ({ key: str(a.key), label: str(a.label, str(a.key)) }))
      : [],
    rooms,
    taste: Array.isArray(o.taste) ? o.taste.map(normalizeTasteRow).filter((t): t is MusicTasteRow => !!t) : [],
    taste_level_score: Array.isArray(o.taste_level_score) ? o.taste_level_score.map((x) => num(x)) : [],
  };
}

// ---------------------------------------------------------------------------------------------- learning

function normalizeLearningResident(raw: unknown): LearningResidentRow | null {
  const o = asObj(raw);
  if (!o) return null;
  const id = str(o.resident_id);
  if (!id) return null;
  return {
    resident_id: id,
    name: str(o.name, id),
    level: Math.max(0, Math.round(num(o.level))),
    xp: num(o.xp),
    streak: Math.max(0, Math.round(num(o.streak))),
    notes_total: Math.max(0, Math.round(num(o.notes_total))),
    notes_today: Math.max(0, Math.round(num(o.notes_today))),
    xp_today: num(o.xp_today),
  };
}

export function normalizeNote(raw: unknown): LearningNote | null {
  const o = asObj(parseJson(raw));
  if (!o) return null;
  const id = str(o.note_id ?? o.id);
  if (!id) return null;
  const decor = o.decor_id;
  const draft = o.draft_id;
  return {
    note_id: id,
    resident_id: str(o.resident_id),
    platform: str(o.platform),
    topic: str(o.topic),
    title: str(o.title),
    body: str(o.body),
    quality: num(o.quality),
    xp: num(o.xp),
    reactions: Math.max(0, Math.round(num(o.reactions))),
    decor_id: typeof decor === 'string' || typeof decor === 'number' ? decor : null,
    draft_id: typeof draft === 'string' || typeof draft === 'number' ? draft : null,
    created_at: typeof o.created_at === 'number' || typeof o.created_at === 'string' ? o.created_at : 0,
  };
}

export function normalizeHonorPlaque(raw: unknown): HonorPlaque | null {
  const o = asObj(parseJson(raw));
  if (!o) return null;
  const winner = str(o.winner_id);
  if (!winner && !str(o.title)) return null;
  const decor = o.decor_id;
  return {
    decor_id: typeof decor === 'string' || typeof decor === 'number' ? decor : null,
    title: str(o.title, '本周学习之星'),
    winner_id: winner,
    winner_name: str(o.winner_name, winner),
    score: num(o.score),
    notes: Math.max(0, Math.round(num(o.notes))),
    week: str(o.week),
  };
}

export function emptyLearningState(): LearningState {
  return { day: '', residents: [], recent_notes: [], honor_plaque: null, level_xp: [], note_daily_cap: 6 };
}

export function normalizeLearning(raw: unknown): LearningState | null {
  const o = asObj(parseJson(raw));
  if (!o) return null;
  return {
    day: str(o.day),
    residents: Array.isArray(o.residents) ? o.residents.map(normalizeLearningResident).filter((r): r is LearningResidentRow => !!r) : [],
    recent_notes: Array.isArray(o.recent_notes) ? o.recent_notes.map(normalizeNote).filter((n): n is LearningNote => !!n) : [],
    honor_plaque: normalizeHonorPlaque(o.honor_plaque),
    level_xp: Array.isArray(o.level_xp) ? o.level_xp.map((x) => num(x)) : [],
    note_daily_cap: Math.max(1, Math.round(num(o.note_daily_cap, 6))),
  };
}

// --------------------------------------------------------------------------------------------- feeds status

function normalizePlatformStatus(raw: unknown): FeedPlatformStatus {
  const o = asObj(raw) ?? {};
  return {
    ...o,
    blocked_until: toEpochMs(o.blocked_until),
    last_load_at: toEpochMs(o.last_load_at),
    ...(o.publish_enabled !== undefined ? { publish_enabled: Boolean(o.publish_enabled) } : {}),
    ...(o.comments_today !== undefined ? { comments_today: Math.max(0, Math.round(num(o.comments_today))) } : {}),
  };
}

const optBool = (v: unknown): boolean | null => (v === null || v === undefined ? null : Boolean(v));

/** `feeds_status.douyin_cli` (official douyin-open-cli). Absent / malformed -> null (older backend or no CLI). */
export function normalizeDouyinCliStatus(raw: unknown): DouyinCliStatus | null {
  const o = asObj(parseJson(raw));
  if (!o) return null;
  const err = asObj(o.last_error);
  return {
    enabled: Boolean(o.enabled),
    installed: Boolean(o.installed),
    logged_in: optBool(o.logged_in),
    token_expires_at: toEpochMs(o.token_expires_at),
    reauthorization_required: optBool(o.reauthorization_required),
    last_ok_at: toEpochMs(o.last_ok_at),
    last_error: err && str(err.error) ? { error: str(err.error), message: str(err.message) || null, at: toEpochMs(err.at) } : null,
    capabilities: strList(o.capabilities),
  };
}

/** `POST /api/feeds/douyin-cli/login/*` -> `login`. Only an https verification link and a PNG data URL are let through. */
export function normalizeDouyinCliLogin(raw: unknown): DouyinCliLogin {
  const o = asObj(parseJson(raw));
  const status = str(o?.status);
  if (o && status === 'success') return { status: 'success', expires_at: toEpochMs(o.expires_at) };
  if (o && status === 'pending') {
    const qr = str(o.qr_data_url);
    const url = str(o.verification_url);
    return {
      status: 'pending',
      expires_at: toEpochMs(o.expires_at),
      retry_after_seconds: Math.min(30, Math.max(1, Math.round(num(o.retry_after_seconds, 2)))),
      qr_data_url: /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(qr) ? qr : null,
      verification_url: /^https:\/\//.test(url) ? url : null,
    };
  }
  return { status: 'error', error: str(o?.error) || 'bad_response', message: str(o?.message) || null };
}

export function normalizeFeedsStatus(raw: unknown): FeedsStatus | null {
  const o = asObj(parseJson(raw));
  if (!o) return null;
  const pub = Boolean(o.publish_enabled);
  const plat = asObj(o.publish_platforms);
  const lim = asObj(o.comment_limits);
  return {
    enabled: Boolean(o.enabled),
    browser_available: Boolean(o.browser_available),
    publish_enabled: pub,
    ...(o.auto_comment_enabled !== undefined ? { auto_comment_enabled: pub && Boolean(o.auto_comment_enabled) } : {}),
    ...(plat ? { publish_platforms: { tieba: plat.tieba !== false, douyin: plat.douyin !== false } } : {}),
    ...(lim
      ? {
          comment_limits: {
            max_per_hour: Math.max(1, Math.round(num(lim.max_per_hour, 2))),
            max_per_day: Math.max(1, Math.round(num(lim.max_per_day, 8))),
          },
        }
      : {}),
    loads_today: Math.max(0, Math.round(num(o.loads_today))),
    daily_cap: Math.max(0, Math.round(num(o.daily_cap))),
    douyin: normalizePlatformStatus(o.douyin),
    tieba: normalizePlatformStatus(o.tieba),
    ...(o.douyin_cli !== undefined ? { douyin_cli: normalizeDouyinCliStatus(o.douyin_cli) } : {}),
  };
}

/** A platform is blocked while `blocked_until` is in the future. */
export function isFeedBlocked(p: FeedPlatformStatus | null | undefined, now = Date.now()): boolean {
  return !!p && typeof p.blocked_until === 'number' && p.blocked_until > now;
}

// ------------------------------------------------------------------------------------------- WS increments

export interface MusicLearningState {
  music: MusicState | null;
  learning: LearningState | null;
  feeds: FeedsStatus | null;
  /** track ids the backend reported as unplayable (the player skips them) */
  unavailable: string[];
}

export const MUSIC_LEARNING_EVENT_TYPES = [
  'music_track_changed',
  'music_stopped',
  'music_requested',
  'music_library_updated',
  'music_track_unavailable',
  'music.state_changed',
  'taste_level_up',
  'learning_note_posted',
  'learning_level_up',
  'learning_reaction',
  'learning_star',
  'feed_browsed',
  'feed_status',
] as const;

export function isMusicLearningEvent(type: string): boolean {
  return (MUSIC_LEARNING_EVENT_TYPES as readonly string[]).includes(type);
}

const UNAVAILABLE_CAP = 200;

function patchRoom(music: MusicState, room: MusicRoomId, fn: (prev: MusicRoomState) => MusicRoomState, now: number): MusicState {
  const prev = music.rooms[room] ?? emptyMusicRoom(now);
  return { ...music, rooms: { ...music.rooms, [room]: fn(prev) } };
}

/**
 * Applies one music / learning / feeds WS event to a copy of the state. Unknown types and malformed payloads
 * return the input unchanged (same reference), so callers can cheaply detect "nothing happened".
 */
export function applyMusicLearningEvent(state: MusicLearningState, ev: Pick<WsEnvelope, 'type' | 'payload' | 'ts'>, now = Date.now()): MusicLearningState {
  const p = (asObj(ev.payload) ?? {}) as Raw;
  const type = String(ev.type);
  const music = state.music ?? emptyMusicState();

  switch (type) {
    case 'music.state_changed': {
      const targetRoom: MusicRoomId = isMusicRoom(p.venue_id ?? p.room_id)
        ? ((p.venue_id ?? p.room_id) as MusicRoomId)
        : 'cafe_corner';
      const playing = Boolean(p.playing);
      if (!playing) {
        const next = patchRoom(
          music,
          targetRoom,
          (prev) => ({ ...prev, playing: false, track: null, started_at: null, ends_at: null, elapsed_ms: 0, received_at: now }),
          now,
        );
        return { ...state, music: next };
      }
      const streamUrl = str(p.stream_url);
      const title = str(p.track_title, '街角咖啡馆电台');
      const track: MusicTrack = {
        track_id: str(p.track_id, `venue:${targetRoom}:${title}`),
        title,
        artist: str(p.artist, '街角咖啡馆'),
        album: str(p.album),
        axis: str(p.axis, 'cafe'),
        axis_label: str(p.axis_label, '咖啡馆电台'),
        duration_ms: Math.max(0, num(p.duration_ms)),
        stream_url: streamUrl,
      };
      const startedAt = toEpochMs(p.started_at) ?? toEpochMs(ev.ts) ?? now;
      const next = patchRoom(
        music,
        targetRoom,
        (prev) => ({
          ...prev,
          playing: true,
          track,
          started_at: startedAt,
          ends_at: toEpochMs(p.ends_at),
          elapsed_ms: Math.max(0, now - startedAt),
          received_at: now,
        }),
        now,
      );
      return { ...state, music: next };
    }
    case 'music_track_changed': {
      const room = p.room_id ?? p.roomId;
      const track = normalizeTrack(p.track);
      if (!isMusicRoom(room) || !track) return state;
      const startedAt = toEpochMs(p.started_at) ?? null;
      const serverNow = toEpochMs(ev.ts) ?? now;
      let elapsed = startedAt !== null ? serverNow - startedAt : 0;
      // A clock mismatch must never seek past the song or before its start
      elapsed = Math.max(0, track.duration_ms > 0 ? Math.min(elapsed, track.duration_ms) : elapsed);
      const next = patchRoom(
        music,
        room,
        (prev) => ({
          playing: true,
          track,
          started_at: startedAt,
          ends_at: toEpochMs(p.ends_at),
          elapsed_ms: elapsed,
          received_at: now,
          picked_by: p.picked_by === null || p.picked_by === undefined || p.picked_by === '' ? null : String(p.picked_by),
          mode: p.mode === 'request' ? 'request' : 'auto',
          listeners: strList(p.listeners),
          // The track that just started leaves the queue
          queue: prev.queue.filter((t) => t.track_id !== track.track_id),
        }),
        now,
      );
      return { ...state, music: next };
    }
    case 'music_stopped': {
      const room = p.room_id ?? p.roomId;
      if (!isMusicRoom(room)) return state;
      const next = patchRoom(
        music,
        room,
        (prev) => ({ ...prev, playing: false, track: null, started_at: null, ends_at: null, elapsed_ms: 0, received_at: now, listeners: [] }),
        now,
      );
      return { ...state, music: next };
    }
    case 'music_requested': {
      const room = p.room_id ?? p.roomId;
      const track = normalizeTrack(p.track);
      if (!isMusicRoom(room) || !track) return state;
      const next = patchRoom(
        music,
        room,
        (prev) => (prev.queue.some((t) => t.track_id === track.track_id) ? prev : { ...prev, queue: [...prev.queue, track] }),
        now,
      );
      return { ...state, music: next };
    }
    case 'music_library_updated': {
      const added = Math.max(0, Math.round(num(p.added)));
      if (!added) return state;
      return { ...state, music: { ...music, library: { ...music.library, count: music.library.count + added } } };
    }
    case 'music_track_unavailable': {
      const id = str(p.track_id);
      if (!id) return state;
      const rooms: MusicState['rooms'] = {};
      for (const room of MUSIC_ROOMS) {
        const r = music.rooms[room];
        if (!r) continue;
        const isCurrent = r.track?.track_id === id;
        rooms[room] = {
          ...r,
          queue: r.queue.filter((t) => t.track_id !== id),
          // The dead track stops here; the backend follows up with the next `music_track_changed`
          ...(isCurrent ? { playing: false, received_at: now } : {}),
        };
      }
      const unavailable = state.unavailable.includes(id) ? state.unavailable : [...state.unavailable, id].slice(-UNAVAILABLE_CAP);
      return { ...state, unavailable, music: { ...music, rooms } };
    }
    case 'taste_level_up': {
      const id = str(p.resident_id ?? p.residentId);
      if (!id) return state;
      const level = Math.max(0, Math.round(num(p.level)));
      const taste = music.taste.some((t) => t.resident_id === id)
        ? music.taste.map((t) => (t.resident_id === id ? { ...t, level: Math.max(t.level, level) } : t))
        : music.taste;
      return { ...state, music: { ...music, taste } };
    }
    case 'learning_note_posted': {
      const learning = state.learning ?? emptyLearningState();
      const noteId = str(p.note_id);
      const resident = str(p.resident_id ?? p.residentId);
      if (!noteId || !resident) return state;
      const xp = num(p.xp);
      const posterObj = asObj(p.poster);
      const decorId = posterObj?.decor_id;
      const isNew = !learning.recent_notes.some((n) => n.note_id === noteId);
      const note: LearningNote = {
        note_id: noteId,
        resident_id: resident,
        platform: str(p.platform),
        topic: str(p.topic),
        title: str(p.title),
        body: str(p.body),
        quality: num(p.quality),
        xp,
        reactions: 0,
        decor_id: typeof decorId === 'string' || typeof decorId === 'number' ? decorId : null,
        draft_id: null,
        created_at: toEpochMs(p.created_at) ?? toEpochMs(ev.ts) ?? now,
      };
      const recent = isNew
        ? [note, ...learning.recent_notes].slice(0, RECENT_NOTES_CAP)
        : learning.recent_notes.map((n) => (n.note_id === noteId ? { ...n, ...note, reactions: n.reactions, body: note.body || n.body } : n));
      const level = p.level === undefined ? undefined : Math.max(0, Math.round(num(p.level)));
      const residents = learning.residents.map((r) =>
        r.resident_id === resident && isNew
          ? {
              ...r,
              notes_total: r.notes_total + 1,
              notes_today: r.notes_today + 1,
              xp: r.xp + xp,
              xp_today: r.xp_today + xp,
              level: level ?? r.level,
            }
          : r,
      );
      return { ...state, learning: { ...learning, recent_notes: recent, residents } };
    }
    case 'learning_level_up': {
      const id = str(p.resident_id ?? p.residentId);
      if (!id || !state.learning) return state;
      const level = Math.max(0, Math.round(num(p.level)));
      return {
        ...state,
        learning: { ...state.learning, residents: state.learning.residents.map((r) => (r.resident_id === id ? { ...r, level: Math.max(r.level, level) } : r)) },
      };
    }
    case 'learning_reaction': {
      const noteId = str(p.note_id);
      if (!noteId || !state.learning) return state;
      if (!state.learning.recent_notes.some((n) => n.note_id === noteId)) return state;
      return {
        ...state,
        learning: { ...state.learning, recent_notes: state.learning.recent_notes.map((n) => (n.note_id === noteId ? { ...n, reactions: n.reactions + 1 } : n)) },
      };
    }
    case 'learning_star': {
      const learning = state.learning ?? emptyLearningState();
      const id = str(p.resident_id ?? p.residentId);
      if (!id) return state;
      // Only a placed plaque changes what hangs on the wall; the matching decoration event carries the model itself
      if (!p.plaque_placed) return state;
      const prev = learning.honor_plaque;
      const plaque: HonorPlaque = {
        decor_id: prev?.decor_id ?? null,
        title: typeof p.prize === 'string' && p.prize ? p.prize : prev?.title || '本周学习之星',
        winner_id: id,
        winner_name: str(p.name, id),
        score: num(p.score, prev?.score ?? 0),
        notes: prev?.notes ?? 0,
        week: prev?.week ?? '',
      };
      return { ...state, learning: { ...learning, honor_plaque: plaque } };
    }
    case 'feed_browsed': {
      const platform = str(p.platform);
      if (!state.feeds || (platform !== 'douyin' && platform !== 'tieba')) return state;
      return { ...state, feeds: { ...state.feeds, [platform]: { ...state.feeds[platform], last_load_at: toEpochMs(ev.ts) ?? now } } };
    }
    case 'feed_status': {
      const platform = str(p.platform);
      if (!state.feeds || (platform !== 'douyin' && platform !== 'tieba')) return state;
      const { platform: _p, status, ...rest } = p;
      void _p;
      const merged: FeedPlatformStatus = { ...state.feeds[platform], ...normalizePlatformStatus(rest) };
      if (status === 'ok') merged.blocked_until = null;
      else if (status === 'blocked' && merged.blocked_until === null) merged.blocked_until = state.feeds[platform].blocked_until;
      return { ...state, feeds: { ...state.feeds, [platform]: merged } };
    }
    default:
      return state;
  }
}

// ---------------------------------------------------------------------------------------- derived views

/** resident id -> music room they are listening in (playing rooms only, `listeners` is the source of truth). */
export function listenerRooms(music: MusicState | null | undefined): Map<string, MusicRoomId> {
  const out = new Map<string, MusicRoomId>();
  if (!music) return out;
  for (const room of MUSIC_ROOMS) {
    const r = music.rooms[room];
    if (!r?.playing || !r.track) continue;
    for (const id of r.listeners) if (!out.has(id)) out.set(id, room);
  }
  return out;
}

/** Rooms where music is playing and somebody is actually listening (turntable spins, notes float). */
export function roomsWithListeners(music: MusicState | null | undefined): Set<MusicRoomId> {
  const out = new Set<MusicRoomId>();
  for (const room of listenerRooms(music).values()) out.add(room);
  return out;
}

/** Resident ids that should show the "listening" notes: listening AND physically in that music room. */
export function activeListenerIds(music: MusicState | null | undefined, roomOf: (residentId: string) => string | undefined): string[] {
  const out: string[] = [];
  for (const [id, room] of listenerRooms(music)) if (roomOf(id) === room) out.push(id);
  return out;
}

export function nowPlaying(music: MusicState | null | undefined): Array<{ room: MusicRoomId; state: MusicRoomState; track: MusicTrack }> {
  const out: Array<{ room: MusicRoomId; state: MusicRoomState; track: MusicTrack }> = [];
  if (!music) return out;
  for (const room of MUSIC_ROOMS) {
    const s = music.rooms[room];
    if (s?.playing && s.track) out.push({ room, state: s, track: s.track });
  }
  return out;
}

// ----------------------------------------------------------------------------------------- decoration state

/** `DECOR_study_poster` state, tolerant of missing / mistyped fields (never throws). */
export function normalizePosterState(raw: unknown): StudyPosterState {
  const o = asObj(parseJson(raw)) ?? {};
  return {
    note_id: str(o.note_id),
    title: str(o.title),
    body: str(o.body),
    author_id: str(o.author_id),
    platform: str(o.platform),
    topic: str(o.topic),
    quality: num(o.quality),
    posted_at: typeof o.posted_at === 'number' || typeof o.posted_at === 'string' ? o.posted_at : null,
  };
}

/** `DECOR_honor_plaque` state, tolerant of missing / mistyped fields (never throws). */
export function normalizePlaqueState(raw: unknown): HonorPlaqueState {
  const o = asObj(parseJson(raw)) ?? {};
  const kind: HonorPlaqueState['kind'] = o.kind === 'qq_season' ? 'qq_season' : 'learning_star';
  return {
    kind,
    title: str(o.title, kind === 'qq_season' ? 'QQ 认可榜冠军' : '本周学习之星'),
    winner_id: str(o.winner_id),
    winner_name: str(o.winner_name, str(o.winner_id)),
    score: num(o.score),
    notes: Math.max(0, Math.round(num(o.notes))),
    week: str(o.week),
  };
}

// ---------------------------------------------------------------------------------------------- UI helpers

export const MUSIC_ROOM_LABEL: Record<MusicRoomId, string> = {
  living_room: '客厅',
  study: '书房',
  cafe_corner: '街角咖啡馆',
};

export interface LevelProgress {
  /** XP / score already earned inside the current level */
  into: number;
  /** XP / score the current level spans (0 = max level) */
  span: number;
  /** 0-100 */
  pct: number;
  /** Threshold of the next level, null at max level */
  next: number | null;
  maxed: boolean;
}

/**
 * Progress to the next level from a cumulative threshold table (`level_xp` / `taste_level_score`:
 * `thresholds[i]` = total needed to reach level i + 1). Null when the backend sent no table.
 */
export function levelProgress(value: number, thresholds: readonly number[] | null | undefined): LevelProgress | null {
  if (!thresholds || !thresholds.length) return null;
  const sorted = thresholds.filter((t) => Number.isFinite(t));
  if (!sorted.length) return null;
  let prev = 0;
  for (const t of sorted) {
    if (value < t) {
      const span = Math.max(1, t - prev);
      const into = Math.max(0, value - prev);
      return { into, span, pct: Math.min(100, Math.round((into / span) * 100)), next: t, maxed: false };
    }
    prev = t;
  }
  return { into: 0, span: 0, pct: 100, next: null, maxed: true };
}

/** Elapsed ms of a playing room at local time `now` (progress bar), clamped to the song length. */
export function elapsedAt(room: Pick<MusicRoomState, 'elapsed_ms' | 'received_at' | 'track' | 'playing'>, now: number): number {
  if (!room.playing) return 0;
  const raw = Math.max(0, room.elapsed_ms) + Math.max(0, now - room.received_at);
  const dur = room.track?.duration_ms ?? 0;
  return dur > 0 ? Math.min(raw, dur) : raw;
}
