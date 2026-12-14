import { describe, expect, it } from 'vitest';
import { computeBackoffMs, BACKOFF_MAX_MS } from '@/api/ws';
import { computeTargetFps, computeTargetPixelRatio } from '@/scene/render-budget';
import { resolveAppMode } from '@/utils/app-mode';
import {
  compactSnapshot,
  loadOfflineSnapshot,
  OFFLINE_SNAPSHOT_KEY,
  resolveBootSnapshot,
  saveOfflineSnapshot,
  type StorageLike,
} from '@/utils/offline-snapshot';
import {
  AudioSmoother,
  computeBassLevel,
  DEFAULT_WALLPAPER_SETTINGS,
  parseWallpaperProperties,
} from '@/wallpaper/bridge';

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const liveSnap = () => ({
  latest_seq: 42,
  residents: [{ resident_id: 'claude-a', hourly_activity: [1, 2, 3], hourly_activity_json: '[1,2,3]', energy: 70 }],
  spaces: [{ room_id: 'study', host_presence: { status: 'online', screenThumbnail: 'data:image/jpeg;base64,AAAA' } }],
  recent_events: Array.from({ length: 60 }, (_, i) => ({ id: i })),
  recent_audit: [{ id: 1 }],
  inventory: { items: [], recent_ledger: Array.from({ length: 50 }, (_, i) => ({ id: i })) },
});

describe('Wallpaper Engine property bridge', () => {
  it('maps a full WE payload (percent sliders, combo strings, bools)', () => {
    const { settings, changed } = parseWallpaperProperties({
      server_url: { value: 'http://localhost:3456/' },
      access_token: { value: '  abc  ' },
      admin_url: { value: 'http://localhost:5173' },
      cam_offset_x: { value: 20 },
      cam_offset_y: { value: -5 },
      left_vignette: { value: 50 },
      parallax_deg: { value: 2.5 },
      audio_reactive: { value: false },
      bubble_sec: { value: 6 },
      fps_cap: { value: '24' },
      render_scale: { value: 0.9 },
    });
    expect(settings).toEqual({
      serverUrl: 'http://localhost:3456',
      accessToken: 'abc',
      adminUrl: 'http://localhost:5173',
      camOffsetX: 0.2,
      camOffsetY: -0.05,
      leftVignette: 0.5,
      parallaxDeg: 2.5,
      audioReactive: false,
      bubbleSec: 6,
      fpsCap: 24,
      renderScale: 0.9,
      defaultView: 'apartment',
      directorAutoCam: false,
      enableAudio: false,
    });
    expect(changed).toContain('accessToken');
  });

  it('applies partial updates and keeps previous values for invalid input', () => {
    const { settings, changed } = parseWallpaperProperties(
      { cam_offset_x: { value: 'oops' }, render_scale: { value: 3 }, parallax_deg: { value: 9 }, server_url: { value: 'ftp://x' } },
      DEFAULT_WALLPAPER_SETTINGS,
    );
    expect(settings.camOffsetX).toBe(0.14);
    expect(settings.renderScale).toBe(0.75); // 3 -> 0.03 -> clamped into 0.75..1
    expect(settings.parallaxDeg).toBe(3);
    expect(settings.serverUrl).toBe('');
    expect(changed).toEqual(['parallaxDeg', 'renderScale']);
  });

  it('has the documented defaults', () => {
    expect(DEFAULT_WALLPAPER_SETTINGS).toMatchObject({ camOffsetX: 0.14, camOffsetY: 0.06, parallaxDeg: 1.5, bubbleSec: 4, fpsCap: 30, renderScale: 0.85 });
  });

  it('extracts and smooths low-frequency audio energy', () => {
    const spectrum = new Array(128).fill(0);
    for (let i = 0; i < 8; i++) {
      spectrum[i] = 0.8;
      spectrum[64 + i] = 0.6;
    }
    expect(computeBassLevel(spectrum)).toBeCloseTo(0.7, 5);
    const sm = new AudioSmoother(0.5, 0.1);
    expect(sm.next(1)).toBe(0.5);
    expect(sm.next(0)).toBeCloseTo(0.45, 5);
  });

  it('resolves the app mode from query, WE host and build env', () => {
    expect(resolveAppMode({ search: '', hasWallpaperHost: false })).toBe('admin');
    expect(resolveAppMode({ search: '?mode=desk', hasWallpaperHost: false })).toBe('desk');
    expect(resolveAppMode({ search: '?mode=wallpaper', hasWallpaperHost: false })).toBe('wallpaper');
    expect(resolveAppMode({ search: '?mode=desk', hasWallpaperHost: true })).toBe('wallpaper');
    expect(resolveAppMode({ search: '', hasWallpaperHost: false, envWallpaper: 'true' })).toBe('wallpaper');
    expect(resolveAppMode({ search: '?mode=bogus', hasWallpaperHost: false })).toBe('admin');
  });
});

describe('offline snapshot fallback (离线快照回退)', () => {
  it('compacts: drops screen thumbnails, hourly curves and audit, trims lists', () => {
    const c = compactSnapshot(liveSnap()) as Record<string, any>;
    expect(c.recent_audit).toBeUndefined();
    expect(c.recent_events).toHaveLength(24);
    expect(c.residents[0].hourly_activity).toBeUndefined();
    expect(c.spaces[0].host_presence.screenThumbnail).toBeUndefined();
    expect(c.spaces[0].host_presence.status).toBe('online');
    expect(c.inventory.recent_ledger).toHaveLength(20);
  });

  it('saves valid snapshots only and restores them within the max age', () => {
    const storage = new MemoryStorage();
    expect(saveOfflineSnapshot({ residents: [] }, storage, 1000)).toBe(false);
    expect(saveOfflineSnapshot(liveSnap(), storage, 1000)).toBe(true);
    expect(storage.getItem(OFFLINE_SNAPSHOT_KEY)).not.toContain('screenThumbnail');
    const cached = loadOfflineSnapshot(storage, 2000);
    expect(cached?.savedAt).toBe(1000);
    expect(loadOfflineSnapshot(storage, 1000 + 8 * 86_400_000)).toBeNull();
  });

  it('prefers live data, falls back to the cache, and survives corrupt storage', () => {
    const storage = new MemoryStorage();
    saveOfflineSnapshot(liveSnap(), storage, 1000);
    const cached = loadOfflineSnapshot(storage, 1500);
    expect(resolveBootSnapshot(liveSnap(), cached).source).toBe('live');
    expect(resolveBootSnapshot(null, cached).source).toBe('cache');
    expect(resolveBootSnapshot(null, null).source).toBe('none');
    storage.setItem(OFFLINE_SNAPSHOT_KEY, '{not json');
    expect(loadOfflineSnapshot(storage, 1500)).toBeNull();
  });

  it('reconnects with exponential backoff capped at 30s', () => {
    const mid = () => 0.5; // no jitter
    expect([0, 1, 2, 3, 4].map((a) => computeBackoffMs(a, mid))).toEqual([1000, 2000, 4000, 8000, 16000]);
    expect(computeBackoffMs(10, mid)).toBe(BACKOFF_MAX_MS);
    expect(computeBackoffMs(10, () => 1)).toBeLessThanOrEqual(BACKOFF_MAX_MS);
  });
});

describe('render budget policy', () => {
  const base = { profile: 'standard' as const, pureMode: false, hidden: false, fpsCap: 30, wallpaper: false, isActive: true };
  it('locks admin / desk to 30 FPS by default and allows 60 when opted in', () => {
    expect(computeTargetFps(base)).toBe(30);
    expect(computeTargetFps({ ...base, fpsCap: 60 })).toBe(60);
    expect(computeTargetFps({ ...base, hidden: true })).toBe(0);
  });

  it('runs the wallpaper at its fps_cap and pixel ratio = render_scale', () => {
    expect(computeTargetFps({ ...base, wallpaper: true, fpsCap: 24 })).toBe(24);
    expect(computeTargetPixelRatio(1, { profile: 'standard', isActive: true, wallpaper: true, renderScale: 0.85 })).toBeCloseTo(0.85);
  });
});
