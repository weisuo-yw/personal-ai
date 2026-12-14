import type { MusicRoomState } from '@/api/types';

/**
 * Pure playback rules for the room music (no DOM): when to switch songs, where to seek, and which URL to play.
 *
 *  - A song is identified by `track_id + started_at`; only a change of that pair switches songs.
 *  - `playing: false` (or no track) means silence.
 *  - The seek position is the server's `elapsed_ms` plus the time since that state arrived locally, so a
 *    slow-loading audio file still lands on the right second.
 */

/** Identity of what a room is playing right now, or null when it should be silent. */
export function trackKey(room: MusicRoomState | null | undefined, unavailable: ReadonlySet<string> | readonly string[] = []): string | null {
  if (!room?.playing || !room.track) return null;
  const dead = unavailable instanceof Set ? unavailable : new Set(unavailable);
  if (dead.has(room.track.track_id)) return null;
  if (!room.track.stream_url) return null;
  return `${room.track.track_id}@${room.started_at ?? 'na'}`;
}

export type PlaybackAction = 'start' | 'stop' | 'keep';

/**
 * `current` = key of what the audio element is on now, `desired` = key it should be on.
 * start: load + seek + play; stop: pause and release; keep: leave it alone (same song, same start).
 */
export function decidePlayback(current: string | null, desired: string | null): PlaybackAction {
  if (desired === null) return current === null ? 'keep' : 'stop';
  return current === desired ? 'keep' : 'start';
}

/**
 * Where to seek (seconds) when playback starts at local time `now`; null = the song is already over
 * (do not start it, the next `music_track_changed` is on its way).
 */
export function computeSeekSeconds(room: Pick<MusicRoomState, 'elapsed_ms' | 'received_at' | 'track'>, now: number): number | null {
  const sinceReceived = Math.max(0, now - room.received_at);
  const posMs = Math.max(0, room.elapsed_ms) + sinceReceived;
  const duration = room.track?.duration_ms ?? 0;
  // Too close to the end to be worth a restart (also guards against a bad clock)
  if (duration > 0 && posMs >= duration - 500) return null;
  return posMs / 1000;
}

export interface StreamTarget {
  /** Configured backend origin ('' = same origin, e.g. the Vite proxy) */
  baseUrl: string;
  /** The user's own token from the connection settings; never hard-coded */
  token: string;
  /** `location.origin` of the page (used for relative URLs when baseUrl is '') */
  pageOrigin?: string;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * `<audio src>` for a track: `{stream_url}?token=<user token>`.
 * A relative `stream_url` is resolved against the configured backend; an absolute one is only accepted when it
 * points at that same origin, so the token can never be sent to a third-party host. Returns null when unusable.
 */
export function buildStreamUrl(streamUrl: string, target: StreamTarget): string | null {
  const raw = String(streamUrl || '').trim();
  if (!raw) return null;
  const base = String(target.baseUrl || '').replace(/\/+$/, '');
  const allowedOrigin = base ? originOf(base) : (target.pageOrigin ?? null);
  if (base && !allowedOrigin) return null;

  let url: string;
  if (/^https?:\/\//i.test(raw)) {
    const o = originOf(raw);
    if (!o || (allowedOrigin && o !== allowedOrigin)) return null;
    url = raw;
  } else if (raw.startsWith('//')) {
    return null;
  } else {
    url = `${base}${raw.startsWith('/') ? '' : '/'}${raw}`;
  }

  const token = String(target.token || '');
  if (!token) return url;
  // Replace any token the backend already put in the URL with the user's own
  const stripped = url.replace(/([?&])token=[^&#]*(&|$)/, (_m, lead: string, tail: string) => (tail ? lead : ''));
  const cleaned = stripped.replace(/[?&]$/, '');
  return `${cleaned}${cleaned.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

export function clampVolume(v: unknown, fallback = 0.6): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
