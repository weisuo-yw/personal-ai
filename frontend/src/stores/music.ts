import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { MusicController, loadMusicPrefs, type MusicPlaybackStatus, type MusicPrefs } from '@/audio/music-controller';
import type { MusicRoomId } from '@/api/types';
import { useWorldStore } from './world';
import { nowPlaying } from './music-learning';

export type MusicSourceOverride = 'auto' | MusicRoomId;

/**
 * Room & venue music: owns user audio preferences (mute / volume / per-channel toggle / Focus Routing
 * override) and enforces the 3-mode audio policy:
 *  - admin: unmuted by default
 *  - desk: muted by default on first boot (1-click unmute in UI)
 *  - wallpaper: strictly muted unless WE property `enable_audio` is explicitly enabled
 */
export const useMusicStore = defineStore('music', () => {
  const world = useWorldStore();
  const initial = loadMusicPrefs();
  const hasSavedPref = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('terrarium_music_prefs_v1'));
  const muted = ref(hasSavedPref ? initial.muted : world.appMode === 'desk' ? true : initial.muted);
  const volume = ref(initial.volume);
  const roomOn = ref<Record<MusicRoomId, boolean>>({ ...initial.rooms });
  const sourceOverride = ref<MusicSourceOverride>('auto');
  /** Wallpaper Engine manual audio switch (`enable_audio`, default false) */
  const wallpaperAudioEnabled = ref(false);
  const status = ref<MusicPlaybackStatus>({ blocked: false, sounding: [], failed: [] });

  let controller: MusicController | null = null;
  let gestureHandler: (() => void) | null = null;

  const allowed = computed(() => {
    if (world.connectionMode === 'mock' || world.dataSource !== 'live') return false;
    if (world.appMode === 'wallpaper') return wallpaperAudioEnabled.value;
    return true;
  });

  const focusMode = computed<'all' | 'apartment' | 'hub' | MusicRoomId>(() => {
    if (sourceOverride.value !== 'auto') return sourceOverride.value;
    if (world.activeViewLevel === 'L0_HUB') return 'hub';
    if (world.activeVenueId === 'cafe_corner') return 'cafe_corner';
    return 'apartment';
  });

  const supported = computed(() => !!world.music && world.music.enabled !== false);
  const playing = computed(() => nowPlaying(world.music));

  function pushSync(): void {
    controller?.sync({
      music: world.music,
      target: {
        baseUrl: world.connectionMode === 'proxy' ? '' : world.serverUrl,
        token: world.token,
        pageOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
      },
      unavailable: new Set(world.unavailableTracks),
      allowed: allowed.value,
      focusMode: focusMode.value,
    });
  }

  function start(): void {
    if (controller || typeof window === 'undefined') return;
    controller = new MusicController((s) => {
      status.value = s;
    });
    controller.setPrefs({ muted: muted.value, volume: volume.value, rooms: { ...roomOn.value } });

    watch(
      () => [world.music, world.unavailableTracks, allowed.value, focusMode.value, world.serverUrl, world.token, world.connectionMode] as const,
      pushSync,
      { deep: false, immediate: true },
    );

    gestureHandler = () => {
      if (controller?.hasBlocked()) controller.retryBlocked();
    };
    window.addEventListener('pointerdown', gestureHandler, true);
    window.addEventListener('keydown', gestureHandler, true);
  }

  function stop(): void {
    if (gestureHandler) {
      window.removeEventListener('pointerdown', gestureHandler, true);
      window.removeEventListener('keydown', gestureHandler, true);
      gestureHandler = null;
    }
    controller?.dispose();
    controller = null;
  }

  function apply(patch: Partial<Omit<MusicPrefs, 'rooms'>> & { rooms?: Partial<Record<MusicRoomId, boolean>> }): void {
    if (patch.muted !== undefined) muted.value = patch.muted;
    if (patch.volume !== undefined) volume.value = Math.min(1, Math.max(0, patch.volume));
    if (patch.rooms) roomOn.value = { ...roomOn.value, ...patch.rooms };
    controller?.setPrefs({ muted: muted.value, volume: volume.value, rooms: { ...roomOn.value } });
  }

  function toggleMuted(): void {
    apply({ muted: !muted.value });
    if (!muted.value) controller?.retryBlocked();
  }

  function setVolume(v: number): void {
    apply({ volume: v });
    if (muted.value && v > 0) apply({ muted: false });
  }

  function toggleRoom(room: MusicRoomId): void {
    apply({ rooms: { [room]: !roomOn.value[room] } });
  }

  function setSourceOverride(mode: MusicSourceOverride): void {
    sourceOverride.value = mode;
    pushSync();
  }

  function setWallpaperAudioEnabled(enabled: boolean): void {
    wallpaperAudioEnabled.value = enabled;
    pushSync();
  }

  return {
    muted,
    volume,
    roomOn,
    sourceOverride,
    focusMode,
    wallpaperAudioEnabled,
    status,
    allowed,
    supported,
    playing,
    start,
    stop,
    toggleMuted,
    setVolume,
    toggleRoom,
    setSourceOverride,
    setWallpaperAudioEnabled,
  };
});
