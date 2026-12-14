import { describe, expect, it } from 'vitest';
import type { RoomEvent } from '@/api/types';
import {
  eventTimeMs,
  isRealEventId,
  mergeSnapshotEvents,
  upsertFeedEvent,
} from '@/stores/event-feed';

const T0 = Date.UTC(2026, 10, 28, 12, 0, 0);

function ev(id: RoomEvent['id'], content: string, at = T0, extra: Partial<RoomEvent> = {}): RoomEvent {
  return {
    id,
    room_id: 'living_room',
    actor_id: 'claude-a',
    event_type: 'resident_speak',
    content,
    created_at: at,
    ...extra,
  };
}

describe('event-feed id helpers', () => {
  it('treats numbers and numeric strings as DB ids, ws-/ev- ids as temp', () => {
    expect(isRealEventId(42)).toBe(true);
    expect(isRealEventId('42')).toBe(true);
    expect(isRealEventId('ws-12')).toBe(false);
    expect(isRealEventId('ev-1700000000000-0.3')).toBe(false);
    expect(isRealEventId(undefined)).toBe(false);
  });

  it('parses ms, unix seconds and SQLite UTC datetimes', () => {
    expect(eventTimeMs(T0)).toBe(T0);
    expect(eventTimeMs(T0 / 1000)).toBe(T0);
    expect(eventTimeMs('2026-11-28 12:00:00')).toBe(T0);
    expect(eventTimeMs('2026-11-28T12:00:00Z')).toBe(T0);
  });
});

describe('upsertFeedEvent — layer (a): id', () => {
  it('never inserts an id that is already listed (re-delivered WS frame / WS after snapshot)', () => {
    let list: RoomEvent[] = [ev(7, '早上好')];
    list = upsertFeedEvent(list, ev(7, '早上好'));
    list = upsertFeedEvent(list, ev('7', '早上好')); // same key as string
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(7);
  });

  it('dedupes by id even when the WS copy formats content differently', () => {
    let list: RoomEvent[] = [ev(8, '克劳德A 从 kitchen 走到了 study', T0, { event_type: 'resident_move' })];
    list = upsertFeedEvent(list, ev(8, '克劳德A 移动到 study (browsing)', T0 + 30_000, { event_type: 'resident_move' }));
    expect(list).toHaveLength(1);
  });

  it('still inserts genuinely new events at the head', () => {
    let list: RoomEvent[] = [ev(1, 'a')];
    list = upsertFeedEvent(list, ev(2, 'b'));
    expect(list.map((e) => e.id)).toEqual([2, 1]);
  });
});

describe('upsertFeedEvent — layer (b): 10 s fingerprint', () => {
  it('replaces a temp-id row with the incoming real numeric id', () => {
    let list: RoomEvent[] = [ev('ws-31', '谁把我的咖啡喝了？', T0)];
    list = upsertFeedEvent(list, ev(501, '谁把我的咖啡喝了？', T0 + 2_000));
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(501);
    expect(list[0].created_at).toBe(T0 + 2_000);
  });

  it('keeps the real numeric id when a temp-id copy arrives later', () => {
    let list: RoomEvent[] = [ev(501, '谁把我的咖啡喝了？', T0)];
    list = upsertFeedEvent(list, ev('ws-32', '谁把我的咖啡喝了？', T0 + 3_000));
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(501);
  });

  it('does not merge the same words outside the 10 s window or from another actor / type', () => {
    let list: RoomEvent[] = [ev('ws-1', '好', T0)];
    list = upsertFeedEvent(list, ev('ws-2', '好', T0 + 11_000));
    list = upsertFeedEvent(list, ev('ws-3', '好', T0 + 1_000, { actor_id: 'claude-b' }));
    list = upsertFeedEvent(list, ev('ws-4', '好', T0 + 1_000, { event_type: 'room_event' }));
    expect(list).toHaveLength(4);
  });

  it('keeps two distinct DB rows with identical text (they are two real messages)', () => {
    let list: RoomEvent[] = [ev(10, '好')];
    list = upsertFeedEvent(list, ev(11, '好', T0 + 1_000));
    expect(list.map((e) => e.id)).toEqual([11, 10]);
  });

  it('caps the feed at 60 rows', () => {
    let list: RoomEvent[] = [];
    for (let i = 0; i < 70; i += 1) list = upsertFeedEvent(list, ev(i, `line ${i}`));
    expect(list).toHaveLength(60);
    expect(list[0].id).toBe(69);
  });
});

describe('mergeSnapshotEvents — snapshot is authoritative', () => {
  it('drops every temp row after a snapshot replace, even ones newer than the snapshot', () => {
    const local = [ev('ws-90', '临时条目', T0 + 60_000), ev('ev-legacy', '旧缓存条目', T0 - 60_000), ev(5, 'x')];
    const snapshot = [ev(6, 'y'), ev(5, 'x')];
    const merged = mergeSnapshotEvents(snapshot, local);
    expect(merged.map((e) => e.id)).toEqual([6, 5]);
    expect(merged.some((e) => !isRealEventId(e.id))).toBe(false);
  });

  it('keeps only real-id increments newer than maxSnapshotId that no snapshot row fingerprints', () => {
    const snapshot = [ev(20, '最新快照条目', T0), ev(19, '更早的', T0 - 5_000)];
    const local = [
      ev(22, '刚刚到的新消息', T0 + 1_000), // newer and unknown -> kept
      ev(21, '最新快照条目', T0 + 500, { actor_id: 'claude-a' }), // newer but same fingerprint -> dropped
      ev(18, '已被快照淘汰', T0 - 9_000), // older than snapshot -> dropped
    ];
    const merged = mergeSnapshotEvents(snapshot, local);
    expect(merged.map((e) => e.id)).toEqual([22, 20, 19]);
  });

  it('re-orders an oldest-first backend snapshot to newest-first so the cap trims the oldest rows', () => {
    const snapshot = Array.from({ length: 60 }, (_, i) => ev(1000 + i, `line ${i}`, T0 + i * 1_000));
    let list = mergeSnapshotEvents(snapshot, []);
    expect(list[0].id).toBe(1059);
    list = upsertFeedEvent(list, ev(1060, 'newest', T0 + 61_000));
    expect(list[0].id).toBe(1060);
    expect(list).toHaveLength(60);
    expect(list.some((e) => e.id === 1059)).toBe(true); // the newest snapshot row survives the cap
    expect(list.some((e) => e.id === 1000)).toBe(false); // the oldest one is trimmed
  });

  it('a WS increment and a polled snapshot of the same message end up as one row', () => {
    // WS frame first (real id), then /api/snapshot that already contains it
    let list = upsertFeedEvent([], ev(301, '晚安', T0));
    list = mergeSnapshotEvents([ev(301, '晚安', T0), ev(300, '我去洗澡了', T0 - 4_000)], list);
    // WS re-delivers after the snapshot (e.g. buffered during the resync)
    list = upsertFeedEvent(list, ev(301, '晚安', T0));
    expect(list.map((e) => e.id)).toEqual([301, 300]);
  });
});
