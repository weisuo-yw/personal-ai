import type { MusicRoomId, MusicState } from '@/api/types';
import { MUSIC_ROOMS } from '@/stores/music-learning';
import { buildStreamUrl, clampVolume, computeSeekSeconds, decidePlayback, trackKey, type StreamTarget } from './music-logic';

export interface MusicPrefs {
  muted: boolean;
  volume: number;
  /** Per room switch (both on by default) */
  rooms: Record<MusicRoomId, boolean>;
}

export const DEFAULT_MUSIC_PREFS: MusicPrefs = {
  muted: false,
  volume: 0.6,
  rooms: { living_room: true, study: true, cafe_corner: true },
};

const STORAGE_KEY = 'terrarium_music_prefs_v1';

export function loadMusicPrefs(): MusicPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as Partial<MusicPrefs> | null;
    if (raw && typeof raw === 'object') {
      return {
        muted: Boolean(raw.muted),
        volume: clampVolume(raw.volume, DEFAULT_MUSIC_PREFS.volume),
        rooms: {
          living_room: raw.rooms?.living_room !== false,
          study: raw.rooms?.study !== false,
          cafe_corner: raw.rooms?.cafe_corner !== false,
        },
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_MUSIC_PREFS, rooms: { ...DEFAULT_MUSIC_PREFS.rooms } };
}

export function saveMusicPrefs(prefs: MusicPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

/** What the UI needs to know about playback. */
export interface MusicPlaybackStatus {
  /** The browser refused to start audio until the user interacts with the page */
  blocked: boolean;
  /** Rooms whose audio is really sounding now */
  sounding: MusicRoomId[];
  /** Rooms whose song failed to load / was reported unavailable (skipped until the next song) */
  failed: MusicRoomId[];
}

export interface MusicSyncInput {
  music: MusicState | null;
  target: StreamTarget;
  unavailable: ReadonlySet<string>;
  /** false = never make sound (mock data source, wallpaper muted, backend says music is off) */
  allowed: boolean;
  /**
   * Focus Routing (P3): active audio scope driven by camera focus or manual MusicChip override.
   * - 'apartment': play enabled apartment rooms (living_room / study), fade out cafe_corner
   * - 'cafe_corner': play cafe_corner, fade out apartment rooms
   * - 'hub': L0 overview -> prefer cafe_corner when playing, else apartment rooms
   * - specific MusicRoomId: play only that room
   */
  focusMode?: 'all' | 'apartment' | 'hub' | MusicRoomId;
}

interface Slot {
  room: MusicRoomId;
  audio: HTMLAudioElement;
  /** key of the song the element is currently on */
  key: string | null;
  blocked: boolean;
  /** key that failed to load: not retried until the song changes */
  failedKey: string | null;
}

type AudioFactory = () => HTMLAudioElement;

/**
 * Plays the living-room and study songs, one <audio> per room. Autoplay refusal (NotAllowedError) is not an
 * error: the slot just waits as `blocked` until `retryBlocked()` (called from the first user gesture).
 */
export class MusicController {
  private slots = new Map<MusicRoomId, Slot>();
  private prefs: MusicPrefs = loadMusicPrefs();
  private last: MusicSyncInput | null = null;
  private onChange: (status: MusicPlaybackStatus) => void;
  private disposed = false;

  constructor(onChange: (status: MusicPlaybackStatus) => void, private readonly createAudio: AudioFactory = () => new Audio()) {
    this.onChange = onChange;
  }

  getPrefs(): MusicPrefs {
    return { ...this.prefs, rooms: { ...this.prefs.rooms } };
  }

  setPrefs(patch: Partial<Omit<MusicPrefs, 'rooms'>> & { rooms?: Partial<Record<MusicRoomId, boolean>> }): void {
    this.prefs = {
      muted: patch.muted ?? this.prefs.muted,
      volume: patch.volume === undefined ? this.prefs.volume : clampVolume(patch.volume, this.prefs.volume),
      rooms: { ...this.prefs.rooms, ...(patch.rooms ?? {}) },
    };
    saveMusicPrefs(this.prefs);
    for (const slot of this.slots.values()) slot.audio.volume = this.prefs.volume;
    if (this.last) this.sync(this.last);
  }

  private slot(room: MusicRoomId): Slot {
    let s = this.slots.get(room);
    if (!s) {
      const audio = this.createAudio();
      audio.preload = 'auto';
      audio.loop = false;
      audio.volume = this.prefs.volume;
      s = { room, audio, key: null, blocked: false, failedKey: null };
      const slot = s;
      audio.addEventListener('error', () => {
        // 404 / 401 / unsupported format: give up on this song quietly until the room changes songs
        if (slot.key) slot.failedKey = slot.key;
        this.release(slot);
        this.emit();
      });
      audio.addEventListener('playing', () => {
        slot.blocked = false;
        this.emit();
      });
      this.slots.set(room, s);
    }
    return s;
  }

  private roomAllowedByFocus(room: MusicRoomId, input: MusicSyncInput): boolean {
    const mode = input.focusMode ?? 'all';
    if (mode === 'all') return true;
    if (mode === 'apartment') return room === 'living_room' || room === 'study';
    if (mode === 'hub') {
      const cafePlaying = Boolean(input.music?.rooms.cafe_corner?.playing && input.music.rooms.cafe_corner.track);
      return cafePlaying ? room === 'cafe_corner' : room === 'living_room' || room === 'study';
    }
    return room === mode;
  }

  /** Reconcile every room with the latest music state. Safe to call as often as state changes. */
  sync(input: MusicSyncInput): void {
    if (this.disposed) return;
    this.last = input;
    const audible = input.allowed && !this.prefs.muted && input.music?.enabled !== false;
    for (const room of MUSIC_ROOMS) {
      const roomState = input.music?.rooms[room];
      const slot = this.slot(room);
      const focusOk = this.roomAllowedByFocus(room, input);
      let desired = audible && focusOk && this.prefs.rooms[room] ? trackKey(roomState, input.unavailable) : null;
      if (desired !== null && desired === slot.failedKey) desired = null;
      // A new song clears the old failure
      if (slot.failedKey && trackKey(roomState, input.unavailable) !== slot.failedKey) slot.failedKey = null;

      const action = decidePlayback(slot.key, desired);
      if (action === 'stop') this.release(slot);
      else if (action === 'start' && roomState?.track) this.start(slot, desired as string, input);
    }
    this.emit();
  }

  private release(slot: Slot): void {
    slot.key = null;
    slot.blocked = false;
    try {
      slot.audio.pause();
      slot.audio.removeAttribute('src');
      slot.audio.load();
    } catch {
      // jsdom / detached elements
    }
  }

  private start(slot: Slot, key: string, input: MusicSyncInput): void {
    const roomState = input.music?.rooms[slot.room];
    const track = roomState?.track;
    if (!roomState || !track) return;
    const url = buildStreamUrl(track.stream_url, input.target);
    if (!url) {
      slot.failedKey = key;
      return;
    }
    slot.key = key;
    slot.blocked = false;
    const audio = slot.audio;

    const begin = () => {
      if (this.disposed || slot.key !== key) return;
      const seek = computeSeekSeconds(roomState, Date.now());
      if (seek === null) {
        // Already over: stay silent until the next music_track_changed
        slot.key = null;
        this.release(slot);
        this.emit();
        return;
      }
      try {
        const max = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration - 0.25 : seek;
        audio.currentTime = Math.max(0, Math.min(seek, max));
      } catch {
        // seeking before metadata is not supported everywhere; play from the start instead
      }
      this.play(slot, key);
    };

    audio.src = url;
    if (audio.readyState >= 1) begin();
    else audio.addEventListener('loadedmetadata', begin, { once: true });
    try {
      audio.load();
    } catch {
      // ignore
    }
  }

  private play(slot: Slot, key: string): void {
    let result: Promise<void> | undefined;
    try {
      result = slot.audio.play();
    } catch {
      return;
    }
    if (!result || typeof result.then !== 'function') return;
    result.then(
      () => {
        if (slot.key === key) {
          slot.blocked = false;
          this.emit();
        }
      },
      (err: unknown) => {
        if (slot.key !== key) return;
        const name = (err as { name?: string } | null)?.name;
        if (name === 'NotAllowedError') {
          // Autoplay policy: wait for a user gesture, this is not an error
          slot.blocked = true;
        } else if (name !== 'AbortError') {
          slot.failedKey = key;
          this.release(slot);
        }
        this.emit();
      },
    );
  }

  /** Called on a user gesture: resume every room the browser had blocked (fresh seek included). */
  retryBlocked(): void {
    if (this.disposed) return;
    let any = false;
    for (const slot of this.slots.values()) {
      if (!slot.blocked || !slot.key || !this.last) continue;
      const key = slot.key;
      slot.key = null; // force a clean start with a fresh seek
      slot.blocked = false;
      const roomState = this.last.music?.rooms[slot.room];
      if (trackKey(roomState, this.last.unavailable) === key) {
        this.start(slot, key, this.last);
        any = true;
      }
    }
    if (any) this.emit();
  }

  hasBlocked(): boolean {
    for (const s of this.slots.values()) if (s.blocked) return true;
    return false;
  }

  status(): MusicPlaybackStatus {
    const sounding: MusicRoomId[] = [];
    const failed: MusicRoomId[] = [];
    let blocked = false;
    for (const s of this.slots.values()) {
      if (s.blocked) blocked = true;
      else if (s.key && !s.audio.paused) sounding.push(s.room);
      if (s.failedKey) failed.push(s.room);
    }
    return { blocked, sounding, failed };
  }

  private emit(): void {
    if (!this.disposed) this.onChange(this.status());
  }

  dispose(): void {
    this.disposed = true;
    for (const s of this.slots.values()) this.release(s);
    this.slots.clear();
  }
}
