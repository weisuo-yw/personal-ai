import { describe, expect, it } from 'vitest';
import { normalizeSnapshot, normalizeWeather, normalizeWeatherCondition } from '@/api/normalize';
import { resolveAppearance, resolveOutfitId } from '@/scene/avatar/wardrobe';
import { looksFor } from '@/scene/avatar/looks';
import { computeSolarLighting } from '@/scene/environment';
import { toEpochMs, normalizeMusic, applyMusicLearningEvent } from '@/stores/music-learning';
import { loadOfflineSnapshot, OFFLINE_SNAPSHOT_KEY, type StorageLike } from '@/utils/offline-snapshot';
// @ts-expect-error plain ESM probe helper
import { assertPrivacySafePayload, buildSafePresencePayload } from '../../probe/host-presence-probe.mjs';

describe('P0: Terrarium v2.2 contracts, privacy, weather lighting, outfits & offline cache', () => {
  it('parses SQLite UTC timestamps strictly as UTC (not local time)', () => {
    const ms = toEpochMs('2026-12-01 07:58:00');
    expect(ms).toBe(Date.UTC(2026, 11, 1, 7, 58, 0));
  });

  it('normalizes v2.2 snapshot with seq, top-level weather, venues, placed_decorations & flat cafe music', () => {
    const snap = normalizeSnapshot({
      seq: 10482,
      spaces: [{ room_id: 'living_room', name: '客厅', is_private: 0, cleanliness: 80 }],
      residents: [
        {
          resident_id: 'claude-a',
          name: '克劳德A',
          venue_id: 'cafe_corner',
          room_id: null,
          appearance: { outfit_id: 'raincoat_warm_01' },
        },
      ],
      devices: [],
      recent_events: [],
      economy: { shared_fund: 100 },
      house_rules: [],
      contracts: [],
      pending_drafts: [],
      weather: {
        city: 'London',
        condition: 'rain',
        temp_c: 7.5,
        sunrise_utc: '2026-12-01 07:58:00',
        sunset_utc: '2026-12-01 15:52:00',
        updated_at: '2026-12-01 11:00:00',
      },
      venues: [
        {
          venue_id: 'cafe_corner',
          name: '街角咖啡馆',
          category: 'cafe',
          scene_template: 'builtin',
          theme_palette: {},
          occupants: ['claude-a'],
          active_npc: { npc_id: 'barista_01', name: '咖啡师', status: 'chatting' },
        },
      ],
      placed_decorations: [
        {
          room_id: 'living_room',
          slot_key: 'coffee_table',
          item_key: 'CRAFT_12',
          template_key: 'ceramic_mug',
          display_name: '焦糖手捏杯',
          custom_color: '#D98A4E',
          is_honor_plaque: false,
        },
      ],
      music: {
        venue_id: 'cafe_corner',
        playing: true,
        track_title: 'Rainy Lo-fi Study',
        stream_url: '/api/music/stream/current',
        started_at: '2026-12-01 10:55:00',
      },
    });

    expect(snap.latest_seq).toBe(10482);
    expect(snap.weather?.city).toBe('London');
    expect(snap.weather?.renderCondition).toBe('rainy');
    expect(snap.weather?.sunrise_ms).toBe(Date.UTC(2026, 11, 1, 7, 58, 0));
    expect(snap.venues?.[0].active_npc?.npc_id).toBe('barista_01');
    expect(snap.decorations?.[0].template_key).toBe('ceramic_mug');
    expect(snap.decorations?.[0].custom_color).toBe('#D98A4E');
    expect(snap.decorations?.[0].placed).toBe(true);
    expect(snap.music?.rooms.cafe_corner?.playing).toBe(true);
    expect(snap.music?.rooms.cafe_corner?.track?.title).toBe('Rainy Lo-fi Study');
  });

  it('maps weather condition aliases and computes real sunrise/sunset solar phases', () => {
    expect(normalizeWeatherCondition('light snow')).toBe('snowy');
    expect(normalizeWeatherCondition('drizzle')).toBe('rainy');
    expect(normalizeWeatherCondition('overcast')).toBe('cloudy');
    expect(normalizeWeatherCondition('mist')).toBe('foggy');
    expect(normalizeWeather({ condition: 'snow', temp_c: -2 }).renderCondition).toBe('snowy');

    const sr = Date.UTC(2026, 11, 1, 7, 58, 0);
    const ss = Date.UTC(2026, 11, 1, 15, 52, 0);
    const midday = computeSolarLighting('sunny', { nowMs: (sr + ss) / 2, sunriseMs: sr, sunsetMs: ss });
    const midnight = computeSolarLighting('sunny', { nowMs: Date.UTC(2026, 11, 1, 22, 0, 0), sunriseMs: sr, sunsetMs: ss });
    expect(midday.isNight).toBe(false);
    expect(midday.lampIntensity).toBeLessThan(0.1);
    expect(midnight.isNight).toBe(true);
    expect(midnight.lampIntensity).toBeGreaterThan(1.5);
  });

  it('resolves weather-prefixed outfit_id via fuzzy fallback without dropping unknown weather suffixes', () => {
    const claudeIds = new Set(looksFor('claude-a').map((l) => l.id));
    expect(resolveOutfitId('raincoat_warm_01', claudeIds)).toBe('raincoat_warm');
    expect(resolveOutfitId('OUTFIT_WINTER_COAT_2', claudeIds)).toBe('snow_coat');
    expect(resolveOutfitId('summer_clear', claudeIds)).toBe('breeze_light');
    const eff = resolveAppearance({ outfit_id: 'raincoat_warm_01' }, null, claudeIds, []);
    expect(eff.outfit_id).toBe('raincoat_warm');
  });

  it('hydrates legacy offline snapshots missing weather/venues safely', () => {
    const mem = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => {
        mem.set(k, v);
      },
    };
    const legacy = {
      savedAt: Date.now() - 1000,
      snapshot: {
        latest_seq: 12,
        spaces: [{ room_id: 'living_room', name: '客厅', is_private: 0, cleanliness: 70, weather_json: { weather: 'rainy', tempC: 16 } }],
        residents: [{ resident_id: 'claude-a', name: '克劳德A', room_id: 'living_room', activity: 'idle' }],
      },
    };
    storage.setItem(OFFLINE_SNAPSHOT_KEY, JSON.stringify(legacy));
    const loaded = loadOfflineSnapshot(storage);
    expect(loaded).not.toBeNull();
    expect((loaded!.snapshot.weather as Record<string, unknown>).condition).toBe('rainy');
    expect(Array.isArray(loaded!.snapshot.venues)).toBe(true);
  });

  it('handles v2.2 music.state_changed WS event cleanly', () => {
    const base = { music: normalizeMusic({ enabled: true, rooms: {} }), learning: null, feeds: null, unavailable: [] };
    const next = applyMusicLearningEvent(base, {
      type: 'music.state_changed',
      ts: Date.now(),
      payload: { venue_id: 'cafe_corner', playing: true, track_title: 'Midnight Rain', stream_url: '/api/music/stream/current' },
    });
    expect(next.music?.rooms.cafe_corner?.playing).toBe(true);
    expect(next.music?.rooms.cafe_corner?.track?.title).toBe('Midnight Rain');
  });

  it('enforces probe privacy: zero screenshot, base64, or windowTitle fields', () => {
    const payload = buildSafePresencePayload({
      procName: 'Code',
      appLabels: { Code: 'VS Code 写代码' },
      idleSeconds: 18,
      hostname: 'HOST-A',
      now: 1796124000000,
    });
    expect(() => assertPrivacySafePayload(payload)).not.toThrow();
    expect(payload).not.toHaveProperty('screenThumbnail');
    expect(payload).not.toHaveProperty('windowTitle');
    expect(payload.activeApp).toBe('Code');
    expect(payload.activeAppLabel).toBe('VS Code 写代码');
    expect(payload.timestamp).toBe(new Date(1796124000000).toISOString());
    expect(() => assertPrivacySafePayload({ ...payload, screenThumbnail: 'data:image/jpeg;base64,abc' })).toThrow();
  });
});
