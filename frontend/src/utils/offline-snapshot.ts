/**
 * Offline resilience: every valid snapshot is stored (compacted) in localStorage so a cold start or a
 * dropped connection still renders the last known layout instead of an empty / error screen.
 * Never contains credentials — only world state.
 */
export const OFFLINE_SNAPSHOT_KEY = 'terrarium_offline_snapshot_v1';
export const OFFLINE_SNAPSHOT_MAX_AGE_MS = 7 * 86_400_000;

type Raw = Record<string, unknown>;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CachedSnapshot {
  savedAt: number;
  snapshot: Raw;
}

const DROP_TOP_LEVEL = ['recent_audit', 'cognition_stats', 'ok'];
const DROP_RESIDENT_KEYS = ['hourly_activity', 'hourly_activity_json'];

function stripHostThumbnail(space: Raw): Raw {
  const out = { ...space };
  for (const key of ['host_presence', 'host_presence_json']) {
    const hp = out[key];
    if (hp && typeof hp === 'object') {
      const { screenThumbnail: _drop, ...rest } = hp as Raw;
      out[key] = rest;
    } else if (typeof hp === 'string' && hp.includes('screenThumbnail')) {
      try {
        const parsed = JSON.parse(hp) as Raw;
        delete parsed.screenThumbnail;
        out[key] = parsed;
      } catch {
        out[key] = {};
      }
    }
  }
  return out;
}

/** Keeps layout-relevant state, trims long lists and drops big blobs (screen thumbnails, hourly curves). */
export function compactSnapshot(raw: unknown): Raw {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Raw;
  const out: Raw = {};
  for (const [k, v] of Object.entries(src)) {
    if (DROP_TOP_LEVEL.includes(k)) continue;
    out[k] = v;
  }
  if (Array.isArray(src.recent_events)) out.recent_events = (src.recent_events as unknown[]).slice(0, 24);
  if (Array.isArray(src.spaces)) out.spaces = (src.spaces as Raw[]).map(stripHostThumbnail);
  if (Array.isArray(src.residents)) {
    out.residents = (src.residents as Raw[]).map((r) => {
      const copy = { ...r };
      for (const key of DROP_RESIDENT_KEYS) delete copy[key];
      return copy;
    });
  }
  const inv = src.inventory as Raw | undefined;
  if (inv && typeof inv === 'object') {
    out.inventory = {
      ...inv,
      recent_ledger: Array.isArray(inv.recent_ledger) ? (inv.recent_ledger as unknown[]).slice(0, 20) : inv.recent_ledger,
      door_logs: Array.isArray(inv.door_logs) ? (inv.door_logs as unknown[]).slice(0, 20) : inv.door_logs,
    };
  }
  return out;
}

export function isValidSnapshot(raw: unknown): raw is Raw {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Raw;
  return Array.isArray(r.residents) && r.residents.length > 0 && Array.isArray(r.spaces);
}

export function saveOfflineSnapshot(raw: unknown, storage: StorageLike | null = safeStorage(), now = Date.now()): boolean {
  if (!storage || !isValidSnapshot(raw)) return false;
  try {
    const payload: CachedSnapshot = { savedAt: now, snapshot: compactSnapshot(raw) };
    storage.setItem(OFFLINE_SNAPSHOT_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false; // quota / private mode
  }
}

/** Ensure legacy v1/v2 offline caches hydrate with safe v2.2 defaults (weather / venues). */
export function hydrateLegacySnapshotDefaults(raw: Raw): Raw {
  const out: Raw = { ...raw };
  if (out.weather === undefined) {
    const living = Array.isArray(out.spaces)
      ? (out.spaces as Raw[]).find((s) => s && s.room_id === 'living_room')
      : undefined;
    const legacyW = living?.weather_json ?? living?.weather;
    let cond = 'sunny';
    let tempC: number | null = null;
    if (typeof legacyW === 'string') {
      try {
        const p = JSON.parse(legacyW) as Raw;
        if (typeof p.weather === 'string') cond = p.weather;
        if (typeof p.tempC === 'number') tempC = p.tempC;
      } catch {
        // ignore
      }
    } else if (legacyW && typeof legacyW === 'object') {
      const p = legacyW as Raw;
      if (typeof p.weather === 'string') cond = p.weather;
      if (typeof p.tempC === 'number') tempC = p.tempC;
    }
    out.weather = { city: '', condition: cond, temp_c: tempC, sunrise_utc: null, sunset_utc: null, updated_at: null };
  }
  if (!Array.isArray(out.venues)) {
    out.venues = Array.isArray(out.outing_venues) ? out.outing_venues : [];
  }
  return out;
}

export function loadOfflineSnapshot(
  storage: StorageLike | null = safeStorage(),
  now = Date.now(),
  maxAgeMs = OFFLINE_SNAPSHOT_MAX_AGE_MS,
): CachedSnapshot | null {
  if (!storage) return null;
  try {
    const text = storage.getItem(OFFLINE_SNAPSHOT_KEY);
    if (!text) return null;
    const parsed = JSON.parse(text) as CachedSnapshot;
    if (!parsed || typeof parsed.savedAt !== 'number' || !isValidSnapshot(parsed.snapshot)) return null;
    if (now - parsed.savedAt > maxAgeMs) return null;
    return { savedAt: parsed.savedAt, snapshot: hydrateLegacySnapshotDefaults(parsed.snapshot) };
  } catch {
    return null;
  }
}

export type BootSource = 'live' | 'cache' | 'none';

/** Live wins; otherwise fall back to the cached compact snapshot ("静谧画框态"). */
export function resolveBootSnapshot(
  live: unknown,
  cached: CachedSnapshot | null,
): { source: BootSource; snapshot: Raw | null } {
  if (isValidSnapshot(live)) return { source: 'live', snapshot: live };
  if (cached && isValidSnapshot(cached.snapshot)) return { source: 'cache', snapshot: cached.snapshot };
  return { source: 'none', snapshot: null };
}

function safeStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}
