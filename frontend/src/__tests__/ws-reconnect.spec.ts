import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { SnapshotResponse, WsEnvelope } from '@/api/types';
import { TerrariumWsClient, WsSeqSynchronizer } from '@/api/ws';

/** Minimal WebSocket double: records every instance, lets the test open / close / push frames. */
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  url: string;
  readyState = 0;
  onopen: ((ev?: unknown) => unknown) | null = null;
  onmessage: ((ev: { data: string }) => unknown) | null = null;
  onclose: ((ev?: unknown) => unknown) | null = null;
  onerror: ((ev?: unknown) => unknown) | null = null;
  closeCalls = 0;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  close(): void {
    this.closeCalls += 1;
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }

  serverOpen(): unknown {
    this.readyState = 1;
    return this.onopen?.();
  }

  serverClose(): void {
    this.readyState = 3;
    this.onclose?.();
  }

  push(frame: WsEnvelope): unknown {
    return this.onmessage?.({ data: JSON.stringify(frame) });
  }

  static live(): FakeWebSocket[] {
    return FakeWebSocket.instances.filter((s) => s.readyState !== 3);
  }
}

function emptySnap(seq = 0, events: SnapshotResponse['recent_events'] = []): SnapshotResponse {
  return {
    latest_seq: seq,
    spaces: [],
    residents: [],
    devices: [],
    recent_events: events,
    economy: { shared_fund: 0 },
    house_rules: [],
    contracts: [],
    pending_drafts: [],
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    location: { protocol: 'http:', host: 'localhost:5173', search: '' },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('TerrariumWsClient reconnect', () => {
  function makeClient(onEvent: (ev: WsEnvelope) => void = () => {}) {
    const sync = new WsSeqSynchronizer({
      onApplySnapshot: () => {},
      onApplyEvent: onEvent,
      onFetchSnapshot: async () => emptySnap(0),
    });
    return new TerrariumWsClient({ baseUrl: 'http://backend:3456', token: 't', sync, onStatus: () => {} });
  }

  it('keeps exactly one connection and one message listener across repeated connect() calls', () => {
    const client = makeClient();
    client.connect();
    client.connect();
    client.connect();
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(FakeWebSocket.live()).toHaveLength(1);
    // Retired sockets have no listeners left
    for (const old of FakeWebSocket.instances.slice(0, 2)) {
      expect(old.onmessage).toBeNull();
      expect(old.onclose).toBeNull();
    }
    expect(client.getSocket()).toBe(FakeWebSocket.instances[2] as unknown as WebSocket);
    // A retired socket closing does not schedule a second reconnect
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(3);
    client.disconnect();
  });

  it('after a drop + backoff reconnect there is one socket, and each frame is handled once', async () => {
    const applied: number[] = [];
    const client = makeClient((ev) => applied.push(ev.seq));
    client.connect();
    const first = FakeWebSocket.instances[0];
    await first.serverOpen();

    first.serverClose(); // network drop
    client.reconnectNow(); // /api/health answered while the backoff timer is still pending
    vi.advanceTimersByTime(60_000); // the pending backoff timer must not open another socket
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.live()).toHaveLength(1);

    const second = FakeWebSocket.instances[1];
    await second.serverOpen();
    await second.push({ seq: 1, type: 'resident_speak', ts: 1, payload: {} });
    // A late frame on the dead socket is ignored
    await first.onmessage?.({ data: JSON.stringify({ seq: 2, type: 'resident_speak', ts: 2, payload: {} }) });
    expect(applied).toEqual([1]);
    client.disconnect();
    expect(FakeWebSocket.live()).toHaveLength(0);
  });

  it('a stale socket closing late does not clear the current one', async () => {
    const client = makeClient();
    client.connect();
    const first = FakeWebSocket.instances[0];
    client.connect();
    const second = FakeWebSocket.instances[1];
    first.onclose?.(); // would have nulled this.ws before the fix
    expect(client.getSocket()).toBe(second as unknown as WebSocket);
    client.disconnect();
  });
});

describe('world store event log (Live) — no duplicates across WS + snapshot', () => {
  it('WS increments with payload.id, a duplicate room_event and a polled snapshot collapse to one row each', async () => {
    let snapshotBody = emptySnap(10, [
      { id: 100, room_id: 'living_room', actor_id: 'claude-b', event_type: 'resident_speak', content: '早', created_at: 1_000 },
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => structuredClone(snapshotBody), text: async () => '' })),
    );
    setActivePinia(createPinia());
    const { useWorldStore } = await import('@/stores/world');
    const store = useWorldStore();
    store.configureConnection(
      { mode: 'direct', baseUrl: 'http://backend:3456', token: 'tok', perfProfile: 'standard' },
      { persist: false },
    );
    expect(FakeWebSocket.live()).toHaveLength(1);
    const sock = FakeWebSocket.live()[0];
    await sock.serverOpen();
    await vi.runOnlyPendingTimersAsync();
    expect(store.recentEvents.map((e) => e.id)).toEqual([100]);

    const now = Date.now();
    await sock.push({
      seq: 11,
      type: 'resident_speak',
      ts: now,
      payload: { id: 101, created_at: now, residentId: 'claude-a', roomId: 'kitchen', text: '谁吃了我的布丁？', content: '谁吃了我的布丁？' },
    });
    // Same DB row echoed as a room_event
    await sock.push({
      seq: 12,
      type: 'room_event',
      ts: now + 5,
      payload: { id: 101, created_at: now, actor_id: 'claude-a', room_id: 'kitchen', event_type: 'resident_speak', content: '谁吃了我的布丁？' },
    });
    // An old-style frame without id (temp) for the same words -> fingerprint merge keeps id 101
    await sock.push({
      seq: 13,
      type: 'resident_speak',
      ts: now + 50,
      payload: { residentId: 'claude-a', roomId: 'kitchen', text: '谁吃了我的布丁？' },
    });
    expect(store.recentEvents.map((e) => e.id)).toEqual([101, 100]);

    // A temp row the snapshot will never contain
    await sock.push({ seq: 14, type: 'resident_speak', ts: now + 60, payload: { residentId: 'claude-b', text: '临时' } });
    expect(store.recentEvents.some((e) => e.id === 'ws-14')).toBe(true);

    // WS `snapshot` frame (authoritative) replaces the log: temp row gone, no duplicates
    snapshotBody = emptySnap(14, [
      { id: 101, room_id: 'kitchen', actor_id: 'claude-a', event_type: 'resident_speak', content: '谁吃了我的布丁？', created_at: now },
      { id: 100, room_id: 'living_room', actor_id: 'claude-b', event_type: 'resident_speak', content: '早', created_at: 1_000 },
    ]);
    await sock.push({ seq: 14, type: 'snapshot' as WsEnvelope['type'], ts: now + 70, payload: structuredClone(snapshotBody) as never });
    expect(store.recentEvents.map((e) => e.id)).toEqual([101, 100]);

    // Gap -> /api/snapshot poll; the buffered frame (id 102) replays once on top
    snapshotBody = emptySnap(15, snapshotBody.recent_events);
    await sock.push({
      seq: 17,
      type: 'resident_speak',
      ts: now + 80,
      payload: { id: 102, created_at: now + 80, residentId: 'claude-b', text: '我！' },
    });
    await vi.runOnlyPendingTimersAsync();
    expect(store.recentEvents.map((e) => e.id)).toEqual([102, 101, 100]);
    expect(FakeWebSocket.live()).toHaveLength(1);

    store.stopRuntime();
  });
});
