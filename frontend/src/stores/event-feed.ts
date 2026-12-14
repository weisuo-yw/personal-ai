import type { RoomEvent } from '@/api/types';

/**
 * Event log (`recent_events`) merge rules shared by WS increments and `/api/snapshot`.
 *
 * The backend stamps every feed-producing WS event with the database primary key (`payload.id`) and
 * `payload.created_at`, identical to the matching `recent_events` row. Two layers keep the log free of
 * duplicates when the same message arrives through both channels:
 *   (a) id: an event whose id is already listed is merged into that row, never inserted again;
 *   (b) fingerprint: `actor_id + event_type + content` seen within 10 s is the same message — the row
 *       carrying a real (numeric) DB id wins, the other one is dropped.
 * A snapshot is authoritative: it replaces the list, keeping only very new real-id rows it does not know yet.
 */

export const FEED_LIMIT = 60;
export const FINGERPRINT_WINDOW_MS = 10_000;

/** A database primary key (number or numeric string) — as opposed to a client temp id like `ws-12`. */
export function isRealEventId(id: unknown): boolean {
  if (typeof id === 'number') return Number.isFinite(id);
  return typeof id === 'string' && /^\d+$/.test(id.trim());
}

function numericId(id: unknown): number | null {
  return isRealEventId(id) ? Number(id) : null;
}

function sameId(a: unknown, b: unknown): boolean {
  return a !== null && a !== undefined && b !== null && b !== undefined && String(a) === String(b);
}

/** created_at as epoch ms: accepts ms, unix seconds, numeric strings and ISO / SQLite datetime strings. */
export function eventTimeMs(created: unknown): number {
  if (typeof created === 'number' && Number.isFinite(created)) return created < 1e12 ? created * 1000 : created;
  if (typeof created === 'string' && created.trim()) {
    const s = created.trim();
    if (/^\d+(\.\d+)?$/.test(s)) return eventTimeMs(Number(s));
    // SQLite `YYYY-MM-DD HH:MM:SS` is UTC without a zone marker
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : NaN;
  }
  return NaN;
}

export function eventFingerprint(ev: Pick<RoomEvent, 'actor_id' | 'event_type' | 'content'>): string {
  return `${String(ev.actor_id ?? '')}\u0001${String(ev.event_type ?? '')}\u0001${String(ev.content ?? '').trim()}`;
}

function withinWindow(a: RoomEvent, b: RoomEvent, windowMs: number): boolean {
  const ta = eventTimeMs(a.created_at);
  const tb = eventTimeMs(b.created_at);
  // Unknown timestamps cannot prove the two are apart: treat them as the same message
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return true;
  return Math.abs(ta - tb) <= windowMs;
}

function metaOf(ev: RoomEvent): Record<string, unknown> {
  const m = ev.metadata_json;
  if (!m) return {};
  if (typeof m === 'string') {
    try {
      const v = JSON.parse(m);
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return m;
}

/**
 * Kind family of an `object` event (`metadata.kind`), so a card the front end synthesised from a typed WS
 * event (`decoration_placed`, `outing_started` ...) and the backend's companion `room_event` match even if
 * their kind spellings differ (`decoration_placed` vs `decor_place`).
 */
export function feedKindFamily(ev: RoomEvent): string | null {
  const k = String(metaOf(ev).kind ?? '').toLowerCase();
  if (!k) return null;
  if (/outing/.test(k)) return /return|back|home/.test(k) ? 'outing_return' : 'outing_start';
  if (/session|activity/.test(k)) return /end|finish|close|stop/.test(k) ? 'session_end' : 'session_start';
  if (/gacha|capsule|claw/.test(k)) return 'gacha';
  if (/gift/.test(k)) return 'gift';
  if (/shop|purchase|buy/.test(k)) return 'shop';
  // One family for every decoration change: backends spell these kinds many ways (decor_place,
  // decoration_updated, decoration_removed ...); actor + time window + one-to-one absorption keep them apart
  if (/decor|placed|place_|refill|discard/.test(k)) return 'decor';
  return k;
}

/** A feed card the front end built from a typed WS event (not a backend room_events row). */
export function isSyntheticEvent(ev: RoomEvent): boolean {
  return metaOf(ev).synthetic === true;
}

function sameActorLoose(a: RoomEvent, b: RoomEvent): boolean {
  const x = String(a.actor_id ?? '');
  const y = String(b.actor_id ?? '');
  return x === y || x === 'system' || y === 'system' || !x || !y;
}

/** Index of the row `ev` duplicates (same id, else same fingerprint within the window), or -1. */
export function findDuplicateIndex(list: RoomEvent[], ev: RoomEvent, windowMs = FINGERPRINT_WINDOW_MS): number {
  if (ev.id !== null && ev.id !== undefined) {
    const byId = list.findIndex((x) => sameId(x.id, ev.id));
    if (byId >= 0) return byId;
  }
  const fp = eventFingerprint(ev);
  const evReal = isRealEventId(ev.id);
  const byFp = list.findIndex((x) => {
    // Two different DB rows are two real messages (the id layer already caught re-deliveries of one row)
    if (evReal && isRealEventId(x.id)) return false;
    return eventFingerprint(x) === fp && withinWindow(x, ev, windowMs);
  });
  if (byFp >= 0) return byFp;
  // (c) companion: a synthesised card and the backend room_event of the same kind / actor are one message
  const fam = feedKindFamily(ev);
  if (!fam) return -1;
  const evSyn = isSyntheticEvent(ev);
  return list.findIndex(
    (x) =>
      isSyntheticEvent(x) !== evSyn &&
      // a backend row absorbs at most one synthesised card
      !(evSyn ? metaOf(x) : metaOf(ev)).absorbed &&
      feedKindFamily(x) === fam &&
      sameActorLoose(x, ev) &&
      withinWindow(x, ev, windowMs),
  );
}

/** Merges two copies of one message: the real DB id (and its created_at) win, missing fields are filled in. */
function mergeDuplicate(existing: RoomEvent, incoming: RoomEvent): RoomEvent {
  const incomingWins = isRealEventId(incoming.id) && !isRealEventId(existing.id);
  const [primary, secondary] = incomingWins ? [incoming, existing] : [existing, incoming];
  const companion = isSyntheticEvent(existing) !== isSyntheticEvent(incoming);
  const meta = primary.metadata_json ?? secondary.metadata_json;
  return {
    ...secondary,
    ...primary,
    // Remember that this backend row already stands for one synthesised card
    metadata_json: companion ? { ...metaOf({ metadata_json: meta } as RoomEvent), synthetic: false, absorbed: true } : meta,
  };
}

/**
 * Adds one live event to the head of the feed (newest first) without ever duplicating a row.
 * Returns a new array; the input is not mutated.
 */
export function upsertFeedEvent(
  list: RoomEvent[],
  ev: RoomEvent,
  options: { limit?: number; windowMs?: number } = {},
): RoomEvent[] {
  const limit = options.limit ?? FEED_LIMIT;
  const idx = findDuplicateIndex(list, ev, options.windowMs ?? FINGERPRINT_WINDOW_MS);
  if (idx >= 0) {
    const next = [...list];
    next[idx] = mergeDuplicate(list[idx], ev);
    return next;
  }
  return [ev, ...list].slice(0, limit);
}

/** Collapses duplicates inside one list (keeps the first occurrence, upgraded to the real id). */
export function dedupeFeed(list: RoomEvent[], windowMs = FINGERPRINT_WINDOW_MS): RoomEvent[] {
  const out: RoomEvent[] = [];
  for (const ev of list) {
    const idx = findDuplicateIndex(out, ev, windowMs);
    if (idx >= 0) out[idx] = mergeDuplicate(out[idx], ev);
    else out.push(ev);
  }
  return out;
}

/**
 * Snapshot is the authority for the event log: its `recent_events` replace the local list. The only local
 * rows kept are real-id events newer than everything in the snapshot (`id > maxSnapshotId`) that do not
 * duplicate a snapshot row — i.e. increments that raced ahead of the snapshot query. Temp ids never survive.
 */
export function mergeSnapshotEvents(
  snapshotEvents: RoomEvent[],
  local: RoomEvent[],
  options: { limit?: number; windowMs?: number } = {},
): RoomEvent[] {
  const limit = options.limit ?? FEED_LIMIT;
  const windowMs = options.windowMs ?? FINGERPRINT_WINDOW_MS;
  const base = dedupeFeed(Array.isArray(snapshotEvents) ? snapshotEvents : [], windowMs);
  let maxSnapshotId = -Infinity;
  for (const ev of base) {
    const n = numericId(ev.id);
    if (n !== null && n > maxSnapshotId) maxSnapshotId = n;
  }
  const extras = local.filter((ev) => {
    const n = numericId(ev.id);
    if (n === null || n <= maxSnapshotId) return false;
    const fp = eventFingerprint(ev);
    return !base.some((s) => sameId(s.id, ev.id) || (eventFingerprint(s) === fp && withinWindow(s, ev, windowMs)));
  });
  return sortNewestFirst(dedupeFeed([...extras, ...base], windowMs)).slice(0, limit);
}

/**
 * The feed is newest-first (increments are prepended, the cap trims the oldest tail, components `.find()` the
 * latest line). The live backend returns `recent_events` oldest-first, so the snapshot is re-ordered here:
 * by created_at desc, then numeric id desc, otherwise original order.
 */
export function sortNewestFirst(list: RoomEvent[]): RoomEvent[] {
  return list
    .map((ev, idx) => ({ ev, idx, t: eventTimeMs(ev.created_at), n: numericId(ev.id) }))
    .sort((a, b) => {
      const ta = Number.isFinite(a.t) ? a.t : -Infinity;
      const tb = Number.isFinite(b.t) ? b.t : -Infinity;
      if (ta !== tb) return tb - ta;
      if (a.n !== null && b.n !== null && a.n !== b.n) return b.n - a.n;
      return a.idx - b.idx;
    })
    .map((x) => x.ev);
}
