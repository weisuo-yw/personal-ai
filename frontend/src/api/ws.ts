import type { SnapshotResponse, WsEnvelope } from './types';

export interface SeqSyncCallbacks {
  onApplySnapshot: (snapshot: SnapshotResponse) => void;
  onApplyEvent: (event: WsEnvelope) => void;
  onFetchSnapshot: () => Promise<SnapshotResponse>;
  onError?: (err: unknown) => void;
}

/**
 * Pure seq gap detector + in-flight snapshot buffering queue.
 * Ensures WS events arriving while a snapshot request is in flight are never dropped or re-applied twice.
 */
export class WsSeqSynchronizer {
  private lastSeq = 0;
  private syncing = false;
  private buffer: WsEnvelope[] = [];
  private callbacks: SeqSyncCallbacks;

  constructor(callbacks: SeqSyncCallbacks) {
    this.callbacks = callbacks;
  }

  getLastSeq(): number {
    return this.lastSeq;
  }

  isSyncing(): boolean {
    return this.syncing;
  }

  private static snapshotSeq(snapshot: SnapshotResponse | null | undefined): number {
    if (!snapshot || typeof snapshot !== 'object') return 0;
    const raw = (snapshot as unknown as { latest_seq?: unknown; seq?: unknown });
    const n = Number(raw.latest_seq ?? raw.seq ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  seedSnapshot(snapshot: SnapshotResponse): void {
    this.lastSeq = WsSeqSynchronizer.snapshotSeq(snapshot);
    this.callbacks.onApplySnapshot(snapshot);
  }

  async handleMessage(msg: WsEnvelope): Promise<void> {
    if (this.syncing) {
      this.buffer.push(msg);
      return;
    }

    // The V2 backend greets every connection with a full `snapshot` frame: apply it as a baseline
    if ((msg.type as string) === 'snapshot' && msg.payload && typeof msg.payload === 'object') {
      const snap = msg.payload as unknown as SnapshotResponse;
      this.callbacks.onApplySnapshot(snap);
      this.lastSeq = Math.max(WsSeqSynchronizer.snapshotSeq(snap), Number(msg.seq) || 0);
      return;
    }

    if (msg.seq <= this.lastSeq) {
      return;
    }

    if (this.lastSeq > 0 && msg.seq > this.lastSeq + 1) {
      this.buffer.push(msg);
      await this.resyncFromSnapshot();
      return;
    }

    this.lastSeq = msg.seq;
    this.callbacks.onApplyEvent(msg);
  }

  async resyncFromSnapshot(): Promise<void> {
    if (this.syncing) return;
    this.syncing = true;
    try {
      const snapshot = await this.callbacks.onFetchSnapshot();
      this.callbacks.onApplySnapshot(snapshot);
      this.lastSeq = WsSeqSynchronizer.snapshotSeq(snapshot);

      const replay = this.buffer
        .filter((ev) => ev.seq > this.lastSeq)
        .sort((a, b) => a.seq - b.seq);
      this.buffer = [];

      for (const ev of replay) {
        if (ev.seq > this.lastSeq) {
          this.lastSeq = ev.seq;
          this.callbacks.onApplyEvent(ev);
        }
      }
    } catch (err) {
      this.buffer = [];
      this.callbacks.onError?.(err);
    } finally {
      this.syncing = false;
    }
  }
}

export type WsConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'syncing';

export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_MAX_MS = 30_000;
export const HEARTBEAT_INTERVAL_MS = 10_000;

/**
 * Pure same-clock RTT calculation from echoed `performance.now()` timestamp in a `pong` frame.
 * Returns null if `clientTs` is missing or invalid so malformed frames never overwrite RTT.
 */
export function computePongRttMs(clientTs: unknown, nowMs: number = performance.now()): number | null {
  if (typeof clientTs !== 'number' || !Number.isFinite(clientTs)) return null;
  return Math.max(1, Math.round(nowMs - clientTs));
}

/**
 * Exponential reconnect backoff: 1s, 2s, 4s ... capped at 30s, with ±15% jitter so a fleet of
 * clients (admin + desk + wallpaper) does not reconnect in lockstep after the laptop wakes up.
 */
export function computeBackoffMs(attempt: number, random: () => number = Math.random): number {
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt));
  const jitter = 0.85 + random() * 0.3;
  return Math.round(Math.min(BACKOFF_MAX_MS, exp * jitter));
}

export class TerrariumWsClient {
  private ws: WebSocket | null = null;
  private baseUrl: string;
  private token: string;
  private stopped = true;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private pingSeq = 0;
  private sync: WsSeqSynchronizer;
  private onStatus: (status: WsConnectionStatus, rttMs?: number) => void;

  constructor(options: {
    baseUrl: string;
    token: string;
    sync: WsSeqSynchronizer;
    onStatus: (status: WsConnectionStatus, rttMs?: number) => void;
  }) {
    this.baseUrl = options.baseUrl;
    this.token = options.token;
    this.sync = options.sync;
    this.onStatus = options.onStatus;
  }

  connect(baseUrl?: string, token?: string): void {
    if (baseUrl !== undefined) this.baseUrl = baseUrl;
    if (token !== undefined) this.token = token;
    this.stopped = false;
    this.clearReconnect();
    this.openSocket();
  }

  disconnect(): void {
    this.stopped = true;
    this.clearReconnect();
    this.clearHeartbeat();
    this.teardownSocket();
    this.onStatus('disconnected');
  }

  /** The live socket, if any (exposed for diagnostics / tests). */
  getSocket(): WebSocket | null {
    return this.ws;
  }

  /**
   * Detaches every handler from the current socket before closing it, so a dying socket can never
   * deliver a late message, null out a newer socket or schedule a second reconnect.
   */
  private teardownSocket(): void {
    this.clearHeartbeat();
    const old = this.ws;
    this.ws = null;
    if (!old) return;
    old.onopen = null;
    old.onmessage = null;
    old.onclose = null;
    old.onerror = null;
    try {
      old.close();
    } catch {
      // already closed
    }
  }

  private sendPing(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.pingSeq += 1;
      this.ws.send(JSON.stringify({ type: 'ping', clientTs: performance.now(), id: this.pingSeq }));
    } catch {
      // ignore transient send error
    }
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    this.sendPing();
    this.pingTimer = window.setInterval(() => {
      this.sendPing();
    }, HEARTBEAT_INTERVAL_MS);
  }

  private clearHeartbeat(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  /** Skip the remaining backoff (e.g. /api/health answered again after the laptop woke up). */
  reconnectNow(): void {
    if (this.stopped || this.ws) return;
    this.clearReconnect();
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  private buildWsUrl(): string {
    const cleanToken = encodeURIComponent(this.token || '');
    if (!this.baseUrl) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${window.location.host}/ws?token=${cleanToken}`;
    }
    const wsBase = this.baseUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
    return `${wsBase}/ws?token=${cleanToken}`;
  }

  private openSocket(): void {
    if (this.stopped) return;
    this.clearReconnect();
    // Exactly one connection: retire any previous socket (and its listeners) before opening a new one
    this.teardownSocket();
    this.onStatus('connecting');

    try {
      const ws = new WebSocket(this.buildWsUrl());
      this.ws = ws;

      ws.onopen = async () => {
        if (this.ws !== ws) return;
        this.reconnectAttempt = 0;
        this.onStatus('syncing');
        this.startHeartbeat();
        // Catch-up after (re)connect: snapshot replaces the cached / stale frame, buffered events replay
        await this.sync.resyncFromSnapshot();
        if (this.ws === ws) this.onStatus('connected');
      };

      ws.onmessage = async (event) => {
        if (this.ws !== ws) return;
        try {
          const parsed = JSON.parse(String(event.data)) as { type?: string; clientTs?: unknown };
          if (parsed?.type === 'pong') {
            const rtt = computePongRttMs(parsed.clientTs);
            if (rtt !== null) {
              this.onStatus(this.sync.isSyncing() ? 'syncing' : 'connected', rtt);
            }
            return;
          }
          await this.sync.handleMessage(parsed as WsEnvelope);
        } catch {
          // Ignore malformed keepalive frames
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return; // a stale socket closing must not touch the current one
        this.clearHeartbeat();
        this.ws = null;
        if (!this.stopped) {
          this.onStatus('disconnected');
          this.scheduleReconnect();
        }
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        ws.close();
      };
    } catch {
      this.clearHeartbeat();
      this.ws = null;
      this.onStatus('disconnected');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnect();
    const delay = computeBackoffMs(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopped || this.ws) return;
      this.openSocket();
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
