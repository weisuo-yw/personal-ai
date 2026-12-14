import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import * as THREE from 'three';
import { buildNavGraph, findWaypointPath, SlotAllocator } from '@/scene/pathfinding';
import { TOWN_MODULES, TOWN_WAYPOINTS } from '@/scene/town/town-spec';
import { createTownBaseGreybox, createCafeGreybox, createLibraryGreybox } from '@/scene/town/town-greybox';
import { MusicController } from '@/audio/music-controller';
import { parseWallpaperProperties } from '@/wallpaper/bridge';
import { useWorldStore } from '@/stores/world';
import type { MusicState } from '@/api/types';

function makeFakeAudio() {
  const listeners = new Map<string, Array<() => void>>();
  let src = '';
  let paused = true;
  const el = {
    preload: 'auto',
    loop: false,
    volume: 1,
    currentTime: 0,
    readyState: 2,
    get src() {
      return src;
    },
    set src(v: string) {
      src = v;
    },
    get paused() {
      return paused;
    },
    addEventListener(ev: string, fn: () => void) {
      listeners.set(ev, [...(listeners.get(ev) || []), fn]);
    },
    removeAttribute(attr: string) {
      if (attr === 'src') src = '';
    },
    load: vi.fn(),
    pause: vi.fn(() => {
      paused = true;
    }),
    play: vi.fn(() => {
      paused = false;
      (listeners.get('playing') || []).forEach((fn) => fn());
      return Promise.resolve();
    }),
  };
  return el as unknown as HTMLAudioElement;
}

const sampleMusicState = (): MusicState => {
  const now = Date.now();
  return {
    enabled: true,
    library: { count: 2, by_axis: { lofi: 2 } },
    axes: [{ key: 'lofi', label: 'Lo-Fi' }],
    taste: [],
    taste_level_score: [],
    rooms: {
      living_room: {
        playing: true,
        track: {
          track_id: 'lr-1',
          title: 'Lo-Fi Room',
          artist: 'A',
          album: 'Room',
          axis: 'lofi',
          axis_label: 'Lo-Fi',
          duration_ms: 180_000,
          stream_url: '/api/music/stream/lr-1',
        },
        started_at: now - 10_000,
        ends_at: now + 170_000,
        elapsed_ms: 10_000,
        received_at: now,
        picked_by: 'claude-a',
        mode: 'auto',
        listeners: ['claude-a'],
        queue: [],
      },
      study: {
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
      },
      cafe_corner: {
        playing: true,
        track: {
          track_id: 'cf-1',
          title: 'Rainy Espresso',
          artist: 'B',
          album: 'Cafe',
          axis: 'lofi',
          axis_label: 'Lo-Fi',
          duration_ms: 210_000,
          stream_url: '/api/music/stream/cf-1',
        },
        started_at: now - 15_000,
        ends_at: now + 195_000,
        elapsed_ms: 15_000,
        received_at: now,
        picked_by: 'barista_01',
        mode: 'auto',
        listeners: ['gemini-c'],
        queue: [],
      },
    },
  };
};

describe('P3 Town Navigation, Focus Routing Audio & Wallpaper Bridge', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('connects apartment WP_entry_out to town yard, cafe interior, and library interior', () => {
    const waypoints = new Map<string, THREE.Object3D>();
    const addWp = (id: string, x: number, y: number, z: number) => {
      const o = new THREE.Object3D();
      o.position.set(x, y, z);
      waypoints.set(id, o);
    };
    // Minimal apartment entry + all town waypoints
    addWp('WP_living_center', 0, 0, 1.1);
    addWp('WP_hall_center', 0, 0, -0.5);
    addWp('WP_hall_north_2', 2.2, 0, -0.5);
    addWp('WP_hall_east', 4.6, 0, -0.5);
    addWp('WP_entry_mat', 5.1, 0, -0.65);
    addWp('WP_entry_out', 6.05, 0, -0.65);
    for (const [id, pos] of Object.entries(TOWN_WAYPOINTS)) {
      addWp(id, pos[0], pos[1], pos[2]);
    }

    const graph = buildNavGraph(waypoints);
    const toCafe = findWaypointPath(graph, 'WP_living_center', 'WP_cafe_bar_1');
    const toLib = findWaypointPath(graph, 'WP_living_center', 'WP_lib_table_1');
    const toStore = findWaypointPath(graph, 'WP_living_center', 'WP_store_counter');

    // Must traverse through multiple real stair/road nodes (not a 2-point fallback)
    expect(toCafe.length).toBeGreaterThanOrEqual(8);
    expect(toLib.length).toBeGreaterThanOrEqual(8);
    expect(toStore.length).toBeGreaterThanOrEqual(10);
    expect(toCafe[toCafe.length - 1].x).toBeCloseTo(TOWN_WAYPOINTS.WP_cafe_bar_1[0], 2);
    expect(toLib[toLib.length - 1].x).toBeCloseTo(TOWN_WAYPOINTS.WP_lib_table_1[0], 2);
    expect(toStore[toStore.length - 1].x).toBeCloseTo(TOWN_WAYPOINTS.WP_store_counter[0], 2);
    expect(TOWN_MODULES.venue_store.position).toEqual([-11.0, -0.8, 9.2]);

    // SlotAllocator preserves outdoor venue pin without clamping back into indoor living_room bounds
    const allocator = new SlotAllocator();
    allocator.setWalkableClamp(() => ({ x: 0, z: 0 })); // simulates strict indoor clamp
    allocator.setPinnedSpot('gemini-c', {
      roomId: 'living_room',
      waypointId: 'WP_cafe_bar_1',
      position: new THREE.Vector3(...TOWN_WAYPOINTS.WP_cafe_bar_1),
      key: 'venue:cafe_corner:WP_cafe_bar_1',
    });
    const allocated = allocator.allocate('gemini-c', 'living_room', 'idle', graph);
    expect(allocated.position.x).toBeCloseTo(TOWN_WAYPOINTS.WP_cafe_bar_1[0], 2);
    expect(allocated.position.z).toBeCloseTo(TOWN_WAYPOINTS.WP_cafe_bar_1[2], 2);
  });

  it('builds deterministic greybox town modules with required cutaway walls and NPC anchor', () => {
    const base = createTownBaseGreybox();
    const cafe = createCafeGreybox();
    const lib = createLibraryGreybox();

    expect(base.getObjectByName('HIT_VENUE_apartment')).toBeTruthy();
    expect(base.getObjectByName('PROP_red_mailbox')).toBeTruthy();
    expect(cafe.getObjectByName('WALL_FRONT_cafe_corner_s')).toBeTruthy();
    expect(cafe.getObjectByName('ROOF_cafe_corner')).toBeTruthy();
    expect(cafe.getObjectByName('NPC_barista_01')).toBeTruthy();
    expect(lib.getObjectByName('WALL_FRONT_community_library_s')).toBeTruthy();
    expect(lib.getObjectByName('BOARD_library')).toBeTruthy();
    expect(TOWN_MODULES.venue_cafe.position).toEqual([-11.4, 0, 1.2]);
    expect(TOWN_MODULES.venue_library.position).toEqual([12.6, 0, -6.4]);
  });

  it('routes audio cleanly by Focus Routing scope (apartment vs cafe_corner vs hub vs override)', () => {
    const statuses: Array<{ sounding: string[] }> = [];
    const ctrl = new MusicController((s) => statuses.push({ sounding: [...s.sounding] }), makeFakeAudio);
    ctrl.setPrefs({ muted: false, volume: 0.7, rooms: { living_room: true, study: true, cafe_corner: true } });

    const music = sampleMusicState();
    const target = { baseUrl: 'http://127.0.0.1:3456', token: 'tok' };

    // Focus inside apartment -> living_room plays, cafe_corner stays silent
    ctrl.sync({ music, target, unavailable: new Set(), allowed: true, focusMode: 'apartment' });
    expect(statuses[statuses.length - 1]?.sounding).toEqual(['living_room']);

    // Focus inside cafe_corner -> switches cleanly to cafe_corner only
    ctrl.sync({ music, target, unavailable: new Set(), allowed: true, focusMode: 'cafe_corner' });
    expect(statuses[statuses.length - 1]?.sounding).toEqual(['cafe_corner']);

    // Focus L0 Hub -> prefers cafe_corner when playing
    ctrl.sync({ music, target, unavailable: new Set(), allowed: true, focusMode: 'hub' });
    expect(statuses[statuses.length - 1]?.sounding).toEqual(['cafe_corner']);

    // Manual override to living_room while in hub
    ctrl.sync({ music, target, unavailable: new Set(), allowed: true, focusMode: 'living_room' });
    expect(statuses[statuses.length - 1]?.sounding).toEqual(['living_room']);

    ctrl.dispose();
  });

  it('parses v2.2 Wallpaper Engine properties (default_view, director_autocam, enable_audio)', () => {
    const { settings, changed } = parseWallpaperProperties({
      default_view: { value: 'L0_HUB' },
      director_autocam: { value: true },
      enable_audio: { value: true },
    });
    expect(settings.defaultView).toBe('L0_HUB');
    expect(settings.directorAutoCam).toBe(true);
    expect(settings.enableAudio).toBe(true);
    expect(changed).toEqual(expect.arrayContaining(['defaultView', 'directorAutoCam', 'enableAudio']));
  });

  it('handles P3 Mock director events (venue move, Qwen NPC dialogue, venue proposal) and L0/L1 switch without reconnecting', async () => {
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

      expect(store.venues.length).toBeGreaterThanOrEqual(4);
      const adapter = store.getMockAdapter();
      expect(adapter).toBeTruthy();

      // Move claude-a to cafe_corner and trigger Qwen barista dialogue
      adapter!.triggerVenueMove('claude-a', 'cafe_corner');
      expect(store.residents.find((r) => r.resident_id === 'claude-a')?.venue_id).toBe('cafe_corner');

      adapter!.triggerCafeNpcDialogue('gemini-c');
      expect(store.npcDialogues.length).toBeGreaterThanOrEqual(1);
      expect(store.npcDialogues[0].npc_id).toBe('barista_01');

      // Switch L0 <-> L1 and verify connection status stays connected without resetting
      store.enterTownHub();
      expect(store.activeViewLevel).toBe('L0_HUB');
      store.enterVenue('cafe_corner');
      expect(store.activeViewLevel).toBe('L1_VENUE');
      expect(store.activeVenueId).toBe('cafe_corner');
      store.enterVenue('convenience_store');
      expect(store.activeViewLevel).toBe('L1_VENUE');
      expect(store.activeVenueId).toBe('convenience_store');
      expect(store.wsStatus).toBe('connected');

      // Approve a pending dynamic venue proposal from mock fixtures
      expect(store.pendingVenues.length).toBeGreaterThanOrEqual(1);
      const proposal = store.pendingVenues[0];
      const res = await store.reviewVenue(proposal.venue_id, 'approve');
      expect(res.ok).toBe(true);
      expect(store.venues.some((v) => v.venue_id === proposal.venue_id && v.unlocked)).toBe(true);

      store.stopRuntime();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
