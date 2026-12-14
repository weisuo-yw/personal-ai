import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SnapshotResponse, WsEnvelope } from '@/api/types';
import { computePongRttMs, HEARTBEAT_INTERVAL_MS, TerrariumWsClient, WsSeqSynchronizer } from '@/api/ws';

function makeSnap(seq: number): SnapshotResponse {
  return {
    latest_seq: seq,
    spaces: [],
    residents: [],
    devices: [],
    recent_events: [],
    economy: { shared_fund: 100 },
    house_rules: [],
    contracts: [],
    pending_drafts: [],
  };
}

describe('WsSeqSynchronizer', () => {
  it('buffers incoming events during snapshot resync and replays only newer seqs without duplicates', async () => {
    const appliedSeqs: number[] = [];
    let snapshotCount = 0;

    let resolveSnapshot!: (snap: SnapshotResponse) => void;
    const sync = new WsSeqSynchronizer({
      onApplySnapshot: () => {
        snapshotCount += 1;
      },
      onApplyEvent: (ev) => {
        appliedSeqs.push(ev.seq);
      },
      onFetchSnapshot: () =>
        new Promise<SnapshotResponse>((resolve) => {
          resolveSnapshot = resolve;
        }),
    });

    sync.seedSnapshot(makeSnap(10));
    await sync.handleMessage({ seq: 11, type: 'resident_speak', ts: 1, payload: {} });
    expect(appliedSeqs).toEqual([11]);

    // Gap detected: seq 14 arrives while 12,13 missing -> triggers resync
    const gapPromise = sync.handleMessage({ seq: 14, type: 'resident_move', ts: 2, payload: {} });
    expect(sync.isSyncing()).toBe(true);

    // Events 12 and 15 arrive while snapshot is in flight
    await sync.handleMessage({ seq: 12, type: 'resident_speak', ts: 3, payload: {} } as WsEnvelope);
    await sync.handleMessage({ seq: 15, type: 'phone_ring', ts: 4, payload: {} } as WsEnvelope);

    // Snapshot returns at seq 13
    resolveSnapshot(makeSnap(13));
    await gapPromise;

    expect(snapshotCount).toBe(2);
    // 12 <= 13 skipped; 14 and 15 replayed in order
    expect(appliedSeqs).toEqual([11, 14, 15]);
    expect(sync.getLastSeq()).toBe(15);
  });
});

describe('computePongRttMs & TerrariumWsClient heartbeat', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('computes same-clock RTT from echoed clientTs without cross-clock clamp', () => {
    expect(computePongRttMs(1000, 1013.4)).toBe(13);
    expect(computePongRttMs(1000, 1000.2)).toBe(1);
    expect(computePongRttMs(1000, 1340)).toBe(340);
    expect(computePongRttMs(undefined, 1000)).toBeNull();
    expect(computePongRttMs(Number.NaN, 1000)).toBeNull();
  });

  it('sends ping on open and every 10s, handles pong without touching seq, and clears timer on disconnect', async () => {
    vi.useFakeTimers();

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      sent: string[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send(data: string) {
        this.sent.push(data);
      }
      close() {
        this.readyState = 3;
      }
    }

    let createdSocket!: MockWebSocket;
    vi.stubGlobal(
      'WebSocket',
      Object.assign(
        function () {
          createdSocket = new MockWebSocket();
          return createdSocket;
        },
        { OPEN: 1 },
      ),
    );
    vi.stubGlobal('window', globalThis);

    const events: WsEnvelope[] = [];
    const statuses: Array<{ status: string; rtt?: number }> = [];
    const sync = new WsSeqSynchronizer({
      onApplySnapshot: () => {},
      onApplyEvent: (ev) => events.push(ev),
      onFetchSnapshot: async () => makeSnap(5),
    });

    const client = new TerrariumWsClient({
      baseUrl: 'http://localhost:3456',
      token: 't',
      sync,
      onStatus: (status, rtt) => statuses.push({ status, rtt }),
    });

    client.connect();
    await createdSocket.onopen?.();

    expect(createdSocket.sent).toHaveLength(1);
    const firstPing = JSON.parse(createdSocket.sent[0]) as { type: string; clientTs: number; id: number };
    expect(firstPing.type).toBe('ping');
    expect(typeof firstPing.clientTs).toBe('number');

    // Simulate pong arriving 16ms later (even with skewed server ts 10s behind!)
    vi.spyOn(performance, 'now').mockReturnValue(firstPing.clientTs + 16.2);
    await createdSocket.onmessage?.({
      data: JSON.stringify({ type: 'pong', ts: Date.now() - 10_500, clientTs: firstPing.clientTs, id: firstPing.id }),
    });

    const rttUpdates = statuses.map((s) => s.rtt).filter((v): v is number => typeof v === 'number');
    expect(rttUpdates).toEqual([16]);
    expect(events).toHaveLength(0);
    expect(sync.getLastSeq()).toBe(5);

    // Regular business message with skewed server ts must NOT emit or overwrite RTT
    const statusCountBeforeBiz = statuses.length;
    await createdSocket.onmessage?.({
      data: JSON.stringify({ seq: 6, type: 'resident_speak', ts: Date.now() - 10_500, payload: { text: 'hi' } }),
    });
    expect(events).toHaveLength(1);
    expect(statuses.length).toBe(statusCountBeforeBiz);

    // Periodic 10s heartbeat
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(createdSocket.sent).toHaveLength(2);

    // Disconnect clears interval so no more pings are attempted
    client.disconnect();
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 3);
    expect(createdSocket.sent).toHaveLength(2);
  });
});
