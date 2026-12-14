import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mapExpressionToFace, normalizeLocalLlmStatus, normalizeNpcDialogueTurn } from '@/api/normalize';
import { TerrariumApiClient } from '@/api/client';
import { MockWorldAdapter } from '@/api/mock-adapter';
import { WsSeqSynchronizer } from '@/api/ws';
import { useWorldStore } from '@/stores/world';

describe('Backend v2.3 sync gaps (NPC dialogues, expression, local-LLM status, 409 honor guard)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('maps backend v2.3 6 Live2D expressions into frontend FaceType accurately', () => {
    expect(mapExpressionToFace('happy')).toBe('happy');
    expect(mapExpressionToFace('shy')).toBe('shamed');
    expect(mapExpressionToFace('angry')).toBe('rage');
    expect(mapExpressionToFace('sleepy')).toBe('sleepy');
    expect(mapExpressionToFace('surprised')).toBe('panic');
    expect(mapExpressionToFace('thinking')).toBe('focused');
    expect(mapExpressionToFace('neutral')).toBe('neutral');
    expect(mapExpressionToFace('unknown_tag', 'happy')).toBe('happy');
  });

  it('normalizes NPC dialogue rows from HTTP/WS including expression, audio_url, and SQLite UTC timestamps', () => {
    const turn = normalizeNpcDialogueTurn(
      {
        id: 'dlg-1',
        venue_id: 'cafe_corner',
        npc_id: 'barista_01',
        npc_name: '千问咖啡师',
        resident_id: 'gemini-c',
        speaker: 'npc',
        text: '今天的桂花拿铁刚拉好花哦～',
        turn_index: 1,
        is_final: false,
        expression: 'shy',
        audio_url: null,
        created_at: '2026-12-01 08:30:00',
      },
      'cafe_corner',
    );
    expect(turn).not.toBeNull();
    expect(turn!.expression).toBe('shy');
    expect(turn!.audio_url).toBeNull();
    expect(turn!.speaker_name).toBe('千问咖啡师');
    expect(turn!.ts).toBe(Date.parse('2026-12-01T08:30:00Z'));
  });

  it('normalizes GET /api/local-llm/status payloads (nested + root switches)', () => {
    const st = normalizeLocalLlmStatus({
      ok: true,
      llm: { enabled: true, healthy: true, model: 'Qwen3.6-35B-A3B', queue_depth: 2 },
      embedding: { enabled: true, healthy: false },
      recheck_queue_pending: 3,
      host_presence_stripped_count: 7,
      weather_enabled: false,
      v2_town_enabled: false,
      season_review_auto_enabled: true,
    });
    expect(st.llm.healthy).toBe(true);
    expect(st.llm.queue_depth).toBe(2);
    expect(st.embedding.healthy).toBe(false);
    expect(st.recheck_queue_pending).toBe(3);
    expect(st.host_presence_stripped_count).toBe(7);
    expect(st.switches.weather_enabled).toBe(false);
    expect(st.switches.season_review_auto_enabled).toBe(true);
  });

  it('calls v2.3 HTTP endpoints for local-LLM status and venue NPC dialogues', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), method: init?.method || 'GET' });
        if (String(url).includes('/api/local-llm/status')) {
          return {
            ok: true,
            json: async () => ({ ok: true, llm: { enabled: true, healthy: true }, recheck_queue_pending: 1 }),
          };
        }
        if (String(url).includes('/npc-dialogues')) {
          return {
            ok: true,
            json: async () => ({
              dialogues: [
                { id: 'd1', venue_id: 'cafe_corner', npc_id: 'barista_01', resident_id: 'claude-a', speaker: 'npc', text: '欢迎光临', expression: 'happy', turn_index: 1 },
              ],
            }),
          };
        }
        return { ok: true, json: async () => ({ ok: true }) };
      }),
    );

    try {
      const client = new TerrariumApiClient('http://127.0.0.1:3456', 'tok');
      const status = await client.getLocalLlmStatus();
      expect(status.llm.healthy).toBe(true);
      expect(status.recheck_queue_pending).toBe(1);

      const history = await client.getVenueNpcDialogues('cafe_corner', 10);
      expect(history).toHaveLength(1);
      expect(history[0].expression).toBe('happy');

      const triggered = await client.triggerVenueNpcDialogue('cafe_corner', { resident_id: 'claude-a', prompt: '聊聊咖啡' });
      expect(triggered.ok).toBe(true);
      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'GET http://127.0.0.1:3456/api/local-llm/status',
        'GET http://127.0.0.1:3456/api/venues/cafe_corner/npc-dialogues?limit=10',
        'POST http://127.0.0.1:3456/api/venues/cafe_corner/npc-dialogue',
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('wires Mock localLlmStatus, cafe NPC dialogue with expression, and surfaces 409 on Live honor-plaque conflict', async () => {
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

      const llm = await store.fetchLocalLlmStatus();
      expect(llm?.llm.healthy).toBe(true);
      expect(llm?.switches.v2_town_enabled).toBe(true);

      const chatRes = await store.triggerVenueNpcDialogue('cafe_corner', 'claude-b', '手冲豆子');
      expect(chatRes.ok).toBe(true);
      expect(store.npcDialogues[0]?.expression).toBe('happy');
      expect(store.npcDialogues[0]?.text).toContain('手冲豆子');

      // Switch to direct mode and verify 409 honor-plaque conflict returns status: 409
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ok: false,
          status: 409,
          statusText: 'Conflict',
          text: async () => 'honor plaque protected',
        })),
      );
      store.connectionMode = 'direct';
      store.serverUrl = 'http://127.0.0.1:3456';
      const conflictRes = await store.replaceDecoration({
        room_id: 'living_room',
        slot_key: 'honor_wall',
        action: 'remove',
        force_replace_honor: false,
      });
      expect(conflictRes.ok).toBe(false);
      expect(conflictRes.status).toBe(409);

      store.stopRuntime();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sanitizes initial Mock host_presence (no screenThumbnail/windowTitle) and tolerates seq-only snapshots in WS sync', async () => {
    const adapter = new MockWorldAdapter(() => {});
    const snap = adapter.getSnapshot();
    const study = snap.spaces.find((s) => s.room_id === 'study');
    const hp = study?.host_presence_json as Record<string, unknown> | undefined;
    expect(hp?.activeApp).toBeTruthy();
    expect(hp?.windowTitle).toBeUndefined();
    expect(hp?.screenThumbnail).toBeUndefined();

    const sync = new WsSeqSynchronizer({
      onApplySnapshot: () => {},
      onApplyEvent: () => {},
      onFetchSnapshot: async () => ({ seq: 88 } as never),
    });
    sync.seedSnapshot({ seq: 42 } as never);
    expect(sync.getLastSeq()).toBe(42);
    await sync.resyncFromSnapshot();
    expect(sync.getLastSeq()).toBe(88);
  });
});
