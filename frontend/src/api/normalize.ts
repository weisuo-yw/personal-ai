import type {
  ActiveSession,
  DecorationRecord,
  OutingVenue,
  ResidentOuting,
  ShopState,
  ContractItem,
  DeviceId,
  EconomyInventoryItem,
  EconomyState,
  FaceType,
  HostPresence,
  LocalLlmEndpointStatus,
  LocalLlmStatus,
  MindReportData,
  MindResidentReport,
  NpcDialogueTurn,
  HouseRule,
  PendingDraft,
  ResidentId,
  ResidentQuota,
  ResidentRelationship,
  ResidentState,
  RoomEvent,
  RoomId,
  SharedDevice,
  SnapshotResponse,
  TownVenue,
  WeatherType,
  WorldSpace,
  WorldWeather,
} from './types';
import { extractInnerLife } from '@/scene/avatar/inner-life';
import { normalizeAppearance } from '@/scene/avatar/wardrobe';
import { normalizeFeedsStatus, normalizeLearning, normalizeMusic, toEpochMs } from '@/stores/music-learning';
import { normalizeLibrarySnapshot, normalizeMemeSummary, parseQqRequestMeta, safeHttpUrl } from './v24-normalize';
import { extractWorkState } from './v28-work';

function safeJsonParse<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

const DEVICE_NAMES: Record<DeviceId, string> = {
  shared_qq_phone: '共用 QQ 手机',
  study_tieba_pc: '书房贴吧电脑',
  sofa_douyin_pad: '客厅抖音平板',
};

export function normalizeResident(raw: Record<string, unknown>): ResidentState {
  const modelKind = (raw.model_kind || raw.model_provider || 'claude_bridge') as ResidentState['model_kind'];
  const activity = String(raw.activity || 'idle');
  const roomId = (raw.room_id || raw.current_room || 'living_room') as RoomId;
  const ledger = safeJsonParse<Record<string, unknown>>(
    raw.quota_ledger ?? raw.quota_ledger_json,
    {},
  );

  let quota: ResidentQuota | undefined = raw.quota as ResidentQuota | undefined;
  if (!quota) {
    if (modelKind === 'claude_bridge') {
      const count = typeof ledger.count === 'number' ? ledger.count : 0;
      const limit = typeof ledger.limit === 'number' && ledger.limit > 0 ? ledger.limit : 80;
      const weeklyLimit = typeof ledger.weekly_limit === 'number' && ledger.weekly_limit > 0 ? ledger.weekly_limit : 0;
      const weeklyPct =
        typeof ledger.weekly_pct === 'number'
          ? ledger.weekly_pct
          : weeklyLimit && typeof ledger.weekly_count === 'number'
            ? Math.min(100, Math.round((ledger.weekly_count / weeklyLimit) * 100))
            : undefined;
      quota = {
        provider: 'claude_bridge',
        count,
        limit,
        window_5h_pct: Math.min(100, Math.round((count / limit) * 100)),
        soft_braked: Boolean(ledger.active),
        weekly_pct: weeklyPct,
      };
    } else {
      const ob = ledger.official_balance as { total_balance?: string; currency?: string } | undefined;
      const officialText = ob?.total_balance
        ? `${ob.currency === 'USD' ? '$' : '¥'}${ob.total_balance} ${ob.currency || 'CNY'}`
        : undefined;
      quota = {
        provider: modelKind,
        daily_spent_usd: typeof ledger.spent_usd === 'number' ? ledger.spent_usd : 0,
        daily_limit_usd:
          typeof ledger.cap_usd === 'number'
            ? ledger.cap_usd
            : modelKind === 'gemini_api'
              ? 0.28
              : 0.5,
        official_balance_text: officialText,
        monthly_budget_usd: typeof ledger.monthly_budget_usd === 'number' ? ledger.monthly_budget_usd : undefined,
        monthly_spent_usd: typeof ledger.monthly_spent_usd === 'number' ? ledger.monthly_spent_usd : undefined,
      };
    }
  }

  return {
    resident_id: raw.resident_id as ResidentId,
    name: String(raw.name || raw.display_name || raw.resident_id),
    model_kind: modelKind,
    enabled: Boolean(raw.enabled ?? true),
    room_id: roomId,
    activity,
    pose:
      (raw.pose as ResidentState['pose']) ||
      (activity === 'sleeping' ? 'sleep' : 'stand'),
    energy: Number(raw.energy ?? 80),
    hunger: Number(raw.hunger ?? 80),
    social: Number(raw.social ?? raw.social_battery ?? 70),
    boredom: Number(raw.boredom ?? 20),
    mood: Number(raw.mood ?? 10),
    pocket_money: Number(raw.pocket_money ?? raw.wallet ?? 0),
    hobbies_json: (raw.hobbies || raw.hobbies_json) as ResidentState['hobbies_json'],
    quota,
    relationships: Array.isArray(raw.relationships) ? (raw.relationships as ResidentState['relationships']) : undefined,
    // Inner drive (inner_thought / stress / quiet_until / open_intentions / temperament): only when present
    ...extractInnerLife(raw),
    // Outing (venue trip): only when the backend sends the key, so older snapshots stay untouched
    ...(raw.outing !== undefined ? { outing: normalizeOuting(raw.outing) } : {}),
    ...(raw.venue_id !== undefined ? { venue_id: raw.venue_id ? String(raw.venue_id) : null } : {}),
    // Wardrobe: only when the backend sends it (absent -> the local wardrobe choice applies)
    ...(raw.appearance !== undefined ? { appearance: normalizeAppearance(raw.appearance) } : {}),
    // v2.8 work & happiness: only the keys the backend actually sent
    ...extractWorkState(raw),
  };
}

/** `residents[].outing`: camelCase object (snake_case tolerated) or null. */
export function normalizeOuting(raw: unknown): ResidentOuting | null {
  const o = typeof raw === 'string' ? safeJsonParse<Record<string, unknown> | null>(raw, null) : (raw as Record<string, unknown> | null);
  if (!o || typeof o !== 'object') return null;
  const venueId = String(o.venueId ?? o.venue_id ?? '');
  if (!venueId) return null;
  return {
    venueId,
    companionId: ((o.companionId ?? o.companion_id) as ResidentId | null | undefined) ?? null,
    startedAt: (o.startedAt ?? o.started_at) as number | string | undefined,
    returnAt: (o.returnAt ?? o.return_at) as number | string | undefined,
    budgetSpent: typeof (o.budgetSpent ?? o.budget_spent) === 'number' ? Number(o.budgetSpent ?? o.budget_spent) : undefined,
    initiator: (o.initiator as string | undefined) ?? undefined,
    fromRoom: ((o.fromRoom ?? o.from_room) as RoomId | null | undefined) ?? null,
  };
}

/** Normalize backend weather condition strings (OpenWeather / WMO / legacy) to render WeatherType. */
export function normalizeWeatherCondition(raw: unknown): WeatherType {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'sunny';
  if (/(snow|sleet|blizzard|flurr|雪)/.test(s)) return 'snowy';
  if (/(rain|drizzle|shower|storm|thunder|雨)/.test(s)) return 'rainy';
  if (/(fog|mist|haze|smoke|雾|霾)/.test(s)) return 'foggy';
  if (/(cloud|overcast|阴|云)/.test(s)) return 'cloudy';
  return 'sunny';
}

export function defaultWeather(condition: WeatherType = 'sunny'): WorldWeather {
  return {
    city: '',
    condition,
    renderCondition: condition,
    temp_c: null,
    sunrise_utc: null,
    sunset_utc: null,
    sunrise_ms: null,
    sunset_ms: null,
    updated_at: null,
    updated_ms: null,
  };
}

/** Normalize v2.2 top-level `weather` or fallback to legacy `spaces[living_room].weather_json` / `meta.weather`. */
export function normalizeWeather(
  rawWeather: unknown,
  spaces?: WorldSpace[],
  metaWeather?: unknown,
): WorldWeather {
  const o = typeof rawWeather === 'string'
    ? safeJsonParse<Record<string, unknown> | null>(rawWeather, null)
    : rawWeather && typeof rawWeather === 'object'
      ? (rawWeather as Record<string, unknown>)
      : null;

  if (o && (o.condition !== undefined || o.weather !== undefined || o.city !== undefined || o.sunrise_utc !== undefined)) {
    const condStr = String(o.condition ?? o.weather ?? 'sunny');
    const sunriseUtc = typeof o.sunrise_utc === 'string' && o.sunrise_utc ? o.sunrise_utc : null;
    const sunsetUtc = typeof o.sunset_utc === 'string' && o.sunset_utc ? o.sunset_utc : null;
    const updatedAt = typeof o.updated_at === 'string' && o.updated_at ? o.updated_at : null;
    const tempVal = Number(o.temp_c ?? o.tempC ?? NaN);
    return {
      city: typeof o.city === 'string' ? o.city : '',
      condition: condStr,
      renderCondition: normalizeWeatherCondition(condStr),
      temp_c: Number.isFinite(tempVal) ? tempVal : null,
      sunrise_utc: sunriseUtc,
      sunset_utc: sunsetUtc,
      sunrise_ms: toEpochMs(o.sunrise_ms ?? sunriseUtc),
      sunset_ms: toEpochMs(o.sunset_ms ?? sunsetUtc),
      updated_at: updatedAt,
      updated_ms: toEpochMs(o.updated_ms ?? updatedAt),
    };
  }

  // Fallback to legacy living_room space weather_json
  const living = spaces?.find((s) => s.room_id === 'living_room');
  if (living?.weather_json) {
    const lw = typeof living.weather_json === 'string'
      ? safeJsonParse<Record<string, unknown>>(living.weather_json, {})
      : (living.weather_json as Record<string, unknown>);
    const condStr = String(lw.weather ?? lw.condition ?? 'sunny');
    const tempVal = Number(lw.tempC ?? lw.temp_c ?? NaN);
    return {
      ...defaultWeather(normalizeWeatherCondition(condStr)),
      condition: condStr,
      temp_c: Number.isFinite(tempVal) ? tempVal : null,
    };
  }
  if (typeof metaWeather === 'string' && metaWeather) {
    return { ...defaultWeather(normalizeWeatherCondition(metaWeather)), condition: metaWeather };
  }
  return defaultWeather('sunny');
}

/** One `snapshot.decorations[]` or v2.2 `placed_decorations[]` row; tolerant of JSON-string state and 0/1 booleans. */
export function normalizeDecoration(raw: Record<string, unknown>, forcePlaced = false): DecorationRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const templateKey = raw.template_key ? String(raw.template_key) : null;
  const itemKey = String(raw.item_key ?? templateKey ?? String(raw.anchor_key ?? '').replace(/^DECOR_/, ''));
  const id = raw.decor_id ?? raw.id ?? (raw.room_id && raw.slot_key ? `${raw.room_id}:${raw.slot_key}:${itemKey}` : null);
  if (id === undefined || id === null || !itemKey) return null;
  const state = safeJsonParse<Record<string, unknown> | null>(raw.state ?? raw.state_json, null);
  const placedFlag =
    forcePlaced ||
    raw.placed === true ||
    raw.placed === 1 ||
    raw.placed === '1' ||
    raw.placed === 'true' ||
    (raw.placed === undefined && Boolean(raw.room_id && raw.slot_key));
  const customColor = typeof raw.custom_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.custom_color.trim())
    ? raw.custom_color.trim()
    : null;
  const displayName = raw.display_name !== undefined ? String(raw.display_name) : raw.name !== undefined ? String(raw.name) : null;
  return {
    decor_id: id as string | number,
    item_key: itemKey,
    name: displayName ?? undefined,
    display_name: displayName,
    template_key: templateKey,
    custom_color: customColor,
    is_honor_plaque: Boolean(raw.is_honor_plaque) || itemKey === 'honor_plaque',
    shelf: raw.shelf !== undefined ? String(raw.shelf) : undefined,
    owner_id: raw.owner_id !== undefined ? String(raw.owner_id) : undefined,
    room_id: (raw.room_id as string | null | undefined) ?? null,
    slot_key: (raw.slot_key as string | null | undefined) ?? null,
    anchor_key: String(raw.anchor_key ?? `DECOR_${templateKey || itemKey}`),
    state: state && typeof state === 'object' ? { ...state, active: state.active === undefined ? undefined : Boolean(state.active) } : null,
    placed: placedFlag,
    placed_by: (raw.placed_by as string | null | undefined) ?? null,
    created_at: raw.created_at as number | string | undefined,
    updated_at: raw.updated_at as number | string | undefined,
  };
}

export function normalizeDecorations(raw: unknown, forcePlaced = false): DecorationRecord[] {
  return Array.isArray(raw)
    ? raw.map((d) => normalizeDecoration(d as Record<string, unknown>, forcePlaced)).filter((d): d is DecorationRecord => !!d)
    : [];
}

/** Merge legacy `decorations[]` and v2.2 `placed_decorations[]` without duplicating by decor_id or (room,slot). */
export function mergeDecorations(legacyRaw: unknown, placedRaw: unknown): DecorationRecord[] {
  const legacy = normalizeDecorations(legacyRaw, false);
  const placed = normalizeDecorations(placedRaw, true);
  if (!placed.length) return legacy;
  const out = [...legacy];
  for (const p of placed) {
    const idx = out.findIndex(
      (x) =>
        String(x.decor_id) === String(p.decor_id) ||
        (x.placed && p.room_id && p.slot_key && x.room_id === p.room_id && x.slot_key === p.slot_key),
    );
    if (idx >= 0) out[idx] = { ...out[idx], ...p, placed: true };
    else out.push(p);
  }
  return out;
}

export function normalizeSession(raw: Record<string, unknown>): ActiveSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.session_id ?? raw.id;
  const participants = safeJsonParse<unknown>(raw.participants ?? raw.participants_json, []);
  if (id === undefined || id === null || !raw.type) return null;
  return {
    session_id: id as string | number,
    type: String(raw.type),
    mode: raw.mode === 'solo' ? 'solo' : 'multi',
    room_id: String(raw.room_id ?? 'living_room'),
    anchor_key: (raw.anchor_key as string | null | undefined) ?? null,
    participants: Array.isArray(participants) ? (participants as unknown[]).map(String) : [],
    label: raw.label !== undefined ? String(raw.label) : undefined,
    activity: raw.activity !== undefined ? String(raw.activity) : undefined,
    started_at: raw.started_at as number | string | undefined,
    ends_at: raw.ends_at as number | string | undefined,
  };
}

export function normalizeSessions(raw: unknown): ActiveSession[] {
  return Array.isArray(raw) ? raw.map((s) => normalizeSession(s as Record<string, unknown>)).filter((s): s is ActiveSession => !!s) : [];
}

export function normalizeShop(raw: unknown): ShopState | undefined {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as ShopState) : undefined;
}

export function normalizeVenues(raw: unknown): TownVenue[] {
  return Array.isArray(raw)
    ? (raw as Array<Record<string, unknown>>)
        .filter((v) => v && v.venue_id)
        .map((v) => {
          const palette = safeJsonParse<Record<string, string>>(v.theme_palette, {});
          const npcRaw = v.active_npc && typeof v.active_npc === 'object' ? (v.active_npc as Record<string, unknown>) : null;
          return {
            ...(v as unknown as OutingVenue),
            venue_id: String(v.venue_id),
            name: String(v.name ?? v.venue_id),
            category: v.category ? String(v.category) : undefined,
            description: v.description ? String(v.description) : undefined,
            scene_template: v.scene_template ? String(v.scene_template) : 'builtin',
            theme_palette: palette && typeof palette === 'object' ? palette : {},
            occupants: Array.isArray(v.occupants) ? (v.occupants as unknown[]).map(String) : [],
            active_npc: npcRaw && npcRaw.npc_id
              ? { npc_id: String(npcRaw.npc_id), name: String(npcRaw.name ?? npcRaw.npc_id), status: npcRaw.status ? String(npcRaw.status) : undefined }
              : null,
            status: v.status ? String(v.status) : v.unlocked === false ? 'locked' : 'unlocked',
          };
        })
    : [];
}

export function normalizeDevice(raw: Record<string, unknown>): SharedDevice {
  const deviceId = raw.device_id as DeviceId;
  const rawQueue = raw.queue_ids ?? raw.queue ?? safeJsonParse<ResidentId[]>(raw.queue_json, []);
  const rawStatus = String(raw.status || 'idle').toLowerCase();
  const status: SharedDevice['status'] =
    rawStatus === 'typing'
      ? 'typing'
      : rawStatus === 'held' || rawStatus === 'in_use' || rawStatus === 'grace_lock' || rawStatus === 'throttled'
        ? 'in_use'
        : 'idle';
  const phase: SharedDevice['phase'] =
    rawStatus === 'held' || rawStatus === 'in_use'
      ? 'held'
      : rawStatus === 'grace_lock'
        ? 'grace_lock'
        : rawStatus === 'throttled'
          ? 'throttled'
          : rawStatus === 'typing'
            ? 'typing'
            : 'idle';
  const graceRaw = Number(raw.grace_until ?? raw.grace_lock_until ?? 0);

  return {
    device_id: deviceId,
    name: String(raw.name || DEVICE_NAMES[deviceId] || deviceId),
    room_id: (raw.room_id || 'living_room') as RoomId,
    holder_id: (raw.holder_id as ResidentId | null) || null,
    queue_ids: Array.isArray(rawQueue) ? (rawQueue as ResidentId[]) : [],
    grace_until: graceRaw > 0 ? graceRaw : null,
    status,
    phase,
  };
}

export function normalizeSpace(raw: Record<string, unknown>): WorldSpace {
  const parsedHost = safeJsonParse<Record<string, unknown>>(
    raw.host_presence ?? raw.host_presence_json,
    {},
  );
  const hasHost = parsedHost && Object.keys(parsedHost).length > 0 && (parsedHost.status || parsedHost.activeApp);

  const parsedWeather = safeJsonParse<Record<string, unknown>>(
    raw.weather ?? raw.weather_json,
    {},
  );
  const hasWeather = parsedWeather && Object.keys(parsedWeather).length > 0 && parsedWeather.weather;

  return {
    room_id: raw.room_id as RoomId,
    name: String(raw.name || raw.room_id),
    is_private: raw.is_private ? 1 : 0,
    cleanliness: Number(raw.cleanliness ?? 80),
    weather_json: hasWeather ? (parsedWeather as WorldSpace['weather_json']) : undefined,
    host_presence_json: hasHost ? (parsedHost as unknown as HostPresence) : undefined,
    objects_json: (raw.objects || raw.objects_json) as WorldSpace['objects_json'],
  };
}

export function normalizeEconomy(raw: unknown): EconomyState {
  if (Array.isArray(raw)) {
    const rows = raw as Array<Record<string, unknown>>;
    const fundItem = rows.find((item) => item?.item_key === 'shared_fund') as
      | { quantity?: number }
      | undefined;
    const inventory: EconomyInventoryItem[] = rows
      .filter((item) => item?.item_key && item.item_key !== 'shared_fund')
      .map((item) => ({
        item_key: String(item.item_key),
        category: item.category ? String(item.category) : undefined,
        quantity: Number(item.quantity ?? 0),
        unit: item.unit ? String(item.unit) : undefined,
        unit_price: typeof item.unit_price === 'number' ? item.unit_price : undefined,
      }));
    return {
      shared_fund: Number(fundItem?.quantity ?? 0),
      inventory,
    };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return {
      shared_fund: Number(obj.shared_fund ?? 0),
      weekly_rent_due: typeof obj.weekly_rent_due === 'number' ? obj.weekly_rent_due : undefined,
      last_chore_by: obj.last_chore_by as ResidentId | undefined,
      last_chore_room: obj.last_chore_room as RoomId | undefined,
    };
  }
  return { shared_fund: 0 };
}

export function normalizeHouseRule(raw: Record<string, unknown>): HouseRule {
  const rawStatus = String(raw.status || (raw.active === false ? 'repealed' : 'active')).toLowerCase();
  const status: HouseRule['status'] =
    rawStatus === 'active' || rawStatus === 'passed'
      ? 'active'
      : rawStatus === 'voting' || rawStatus === 'pending' || rawStatus === 'proposed'
        ? 'voting'
        : 'repealed';
  return {
    id: String(raw.id ?? raw.rule_id ?? Math.random()),
    title: String(raw.title ?? raw.rule_text ?? ''),
    created_by: (raw.created_by ?? raw.proposer_id ?? 'admin') as ResidentId | 'admin',
    active: raw.active !== undefined ? Boolean(raw.active) : status === 'active',
    status,
    votes: safeJsonParse<Record<string, string>>(raw.votes ?? raw.votes_json, {}),
    created_at: (raw.created_at as number | string | undefined) ?? undefined,
  };
}

const DRAFT_STATUSES: ReadonlyArray<PendingDraft['status']> = ['pending', 'approved', 'rejected', 'published'];

export function normalizeDraft(raw: Record<string, unknown>): PendingDraft {
  const platform: PendingDraft['platform'] =
    raw.platform === 'tieba' ? 'tieba' : raw.platform === 'qq_request' ? 'qq_request' : 'douyin';
  const rawStatus = String(raw.status ?? 'pending').toLowerCase();
  const status = (DRAFT_STATUSES as readonly string[]).includes(rawStatus) ? (rawStatus as PendingDraft['status']) : 'pending';
  const targetRef = raw.target_ref ?? raw.targetRef;
  const targetUrl = safeHttpUrl(raw.target_url ?? raw.targetUrl);
  return {
    id: String(raw.id ?? raw.draft_id ?? Math.random()),
    platform,
    author_id: (raw.author_id ?? raw.author_resident_id ?? raw.resident_id ?? 'claude-a') as ResidentId,
    target: String(raw.target ?? raw.title ?? ''),
    content: String(raw.content ?? raw.draft_content ?? raw.body ?? ''),
    reason: String(raw.reason ?? raw.motivation ?? ''),
    status,
    created_at: (raw.created_at ?? Date.now()) as number | string,
    ...(platform === 'qq_request' ? { qq_request: parseQqRequestMeta(targetRef) } : {}),
    ...(targetUrl ? { target_url: targetUrl } : {}),
    ...(typeof raw.auto === 'boolean' ? { auto: raw.auto } : {}),
  };
}

/**
 * V2 `relations`: flat 4x4 directed list { owner_id, target_id, intimacy, trust, banter, transient_anger,
 * impression_tags } -> per-resident `relationships` (closeness / trust / frenemy / anger).
 */
export function normalizeRelations(rows: Record<string, unknown>[]): Map<ResidentId, ResidentRelationship[]> {
  const out = new Map<ResidentId, ResidentRelationship[]>();
  for (const r of rows) {
    if (r.target_type && r.target_type !== 'resident') continue;
    const owner = r.owner_id as ResidentId;
    const target = r.target_id as ResidentId;
    if (!owner || !target || owner === target) continue;
    const tags = safeJsonParse<unknown>(r.impression_tags ?? r.impression_tags_json, []);
    const list = out.get(owner) || [];
    list.push({
      target_id: target,
      closeness: Number(r.intimacy ?? r.closeness ?? 0),
      trust: Number(r.trust ?? 0),
      frenemy: Number(r.banter ?? r.frenemy ?? 0),
      anger: Number(r.transient_anger ?? r.anger ?? 0),
      tags: Array.isArray(tags) ? (tags as unknown[]).map(String) : [],
    });
    out.set(owner, list);
  }
  return out;
}

export function attachRelations(residents: ResidentState[], rows: Record<string, unknown>[]): void {
  const byOwner = normalizeRelations(rows);
  for (const res of residents) {
    const rels = byOwner.get(res.resident_id);
    if (rels?.length) res.relationships = rels;
  }
}

/** Contracts / IOUs: tolerate both the V1 shape and V2 field names. */
export function normalizeContract(raw: Record<string, unknown>): ContractItem {
  const rawStatus = String(raw.status ?? 'active').toLowerCase();
  const status: ContractItem['status'] =
    /fulfil|paid|done|settled|complete/.test(rawStatus) ? 'fulfilled' : /breach|overdue|default|void/.test(rawStatus) ? 'breached' : 'active';
  const amount = Number(raw.amount ?? raw.value ?? NaN);
  return {
    id: String(raw.id ?? raw.contract_id ?? raw.iou_id ?? Math.random()),
    from_id: (raw.from_id ?? raw.debtor_id ?? raw.party_a ?? raw.proposer_id ?? 'claude-a') as ResidentId,
    to_id: (raw.to_id ?? raw.creditor_id ?? raw.party_b ?? raw.counterparty_id ?? 'claude-a') as ResidentId,
    description: String(raw.description ?? raw.terms ?? raw.title ?? raw.content ?? ''),
    status,
    created_at: (raw.created_at ?? Date.now()) as number | string,
    amount: Number.isFinite(amount) ? amount : undefined,
    kind: raw.kind || raw.type ? String(raw.kind ?? raw.type) : undefined,
    due_at: (raw.due_at as number | string | undefined) ?? undefined,
  };
}

function musicBlocks(raw: Record<string, unknown>): Pick<SnapshotResponse, 'music' | 'learning' | 'feeds_status' | 'memes' | 'library'> {
  const out: Pick<SnapshotResponse, 'music' | 'learning' | 'feeds_status' | 'memes' | 'library'> = {};
  const memes = raw.memes !== undefined ? normalizeMemeSummary(raw.memes) : null;
  const library = raw.library !== undefined ? normalizeLibrarySnapshot(raw.library) : null;
  if (memes) out.memes = memes;
  if (library) out.library = library;
  const serverTime = toEpochMs((raw.meta as Record<string, unknown> | undefined)?.server_time);
  const music = raw.music !== undefined ? normalizeMusic(raw.music, Date.now(), serverTime) : null;
  const learning = raw.learning !== undefined ? normalizeLearning(raw.learning) : null;
  const feeds = raw.feeds_status !== undefined ? normalizeFeedsStatus(raw.feeds_status) : null;
  if (music) out.music = music;
  if (learning) out.learning = learning;
  if (feeds) out.feeds_status = feeds;
  return out;
}

export function normalizeSnapshot(rawInput: unknown): SnapshotResponse {
  const raw = (rawInput || {}) as Record<string, unknown>;
  const spacesRaw = Array.isArray(raw.spaces) ? (raw.spaces as Record<string, unknown>[]) : [];
  const residentsRaw = Array.isArray(raw.residents) ? (raw.residents as Record<string, unknown>[]) : [];
  const devicesRaw = Array.isArray(raw.devices) ? (raw.devices as Record<string, unknown>[]) : [];
  const rulesRaw = Array.isArray(raw.house_rules) ? (raw.house_rules as Record<string, unknown>[]) : [];
  const draftsRaw = Array.isArray(raw.pending_drafts)
    ? (raw.pending_drafts as Record<string, unknown>[])
    : Array.isArray(raw.drafts)
      ? (raw.drafts as Record<string, unknown>[])
      : [];
  const contractsRaw = Array.isArray(raw.contracts) ? (raw.contracts as Record<string, unknown>[]) : [];
  const eventsRaw = Array.isArray(raw.recent_events) ? (raw.recent_events as RoomEvent[]) : [];
  const residents = residentsRaw.map(normalizeResident);
  if (Array.isArray(raw.relations)) attachRelations(residents, raw.relations as Record<string, unknown>[]);

  const spaces = spacesRaw.map(normalizeSpace);
  const weather = normalizeWeather(raw.weather, spaces, (raw.meta as Record<string, unknown> | undefined)?.weather);
  const venuesSource = Array.isArray(raw.venues) ? raw.venues : raw.outing_venues;
  const hasDecor = raw.decorations !== undefined || raw.placed_decorations !== undefined;

  return {
    latest_seq: Number(raw.latest_seq ?? raw.seq ?? 0),
    spaces,
    residents,
    devices: devicesRaw.map(normalizeDevice),
    recent_events: eventsRaw,
    economy: normalizeEconomy(raw.economy),
    house_rules: rulesRaw.map(normalizeHouseRule),
    contracts: contractsRaw.map(normalizeContract),
    pending_drafts: draftsRaw.map(normalizeDraft),
    meta: (raw.meta as SnapshotResponse['meta']) || undefined,
    weather,
    // Optional newer blocks: absent on older backends (callers treat undefined as "not supported")
    ...(hasDecor ? { decorations: mergeDecorations(raw.decorations, raw.placed_decorations) } : {}),
    ...(raw.active_sessions !== undefined ? { active_sessions: normalizeSessions(raw.active_sessions) } : {}),
    ...(raw.shop !== undefined ? { shop: normalizeShop(raw.shop) } : {}),
    ...(venuesSource !== undefined ? { outing_venues: normalizeVenues(venuesSource), venues: normalizeVenues(venuesSource) } : {}),
    // Music / learning / feeds: absent (or unusable) on older backends -> left undefined = "not supported"
    ...musicBlocks(raw),
  };
}

/**
 * /api/mind-report：同时兼容
 *  - v2.2 约定：{ summary, creation_metrics, wish_metrics }（原样透传，保持 Mock 100% 兼容）
 *  - 真实后端（V2）：{ ok, seasonKey, days, residents[{ resident_id, msgs, template_rate, bets:{...}, … }], style_distance, generated_at }
 * 真实形态下没有的字段不编造；只把已有统计汇总成 creation_metrics，供「创作与体检」看板展示。
 */
export function normalizeMindReport(rawInput: unknown): MindReportData {
  const raw = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
  const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number.isFinite(Number(v)) ? Number(v) : d);
  const rows: MindResidentReport[] = Array.isArray(raw.residents)
    ? (raw.residents as Array<Record<string, unknown>>)
        .filter((r) => r && typeof r === 'object' && (r.resident_id || r.display_name))
        .map((r) => {
          const bets = (r.bets && typeof r.bets === 'object' ? r.bets : {}) as Record<string, unknown>;
          return {
            resident_id: String(r.resident_id ?? ''),
            display_name: String(r.display_name ?? r.name ?? r.resident_id ?? ''),
            msgs: num(r.msgs),
            template_rate: num(r.template_rate),
            repeat_events: num(r.repeat_events),
            dislike_events: num(r.dislike_events),
            beg_events: num(r.beg_events),
            bets_total: num(bets.total),
            bets_resolved: num(bets.resolved),
            bets_hit_rate: num(bets.hit_rate),
            owner_share: num(r.owner_share),
            joined: Boolean(r.joined),
            intent: r.intent ? String(r.intent) : '',
            scaffold: r.scaffold ? String(r.scaffold) : '',
          };
        })
    : [];

  const out: MindReportData = { ...(raw as MindReportData) };
  const gen = raw.generated_at ?? raw.generatedAt;
  if (gen !== undefined) out.generated_at = typeof gen === 'number' || typeof gen === 'string' ? gen : undefined;
  if (raw.days !== undefined) out.days = num(raw.days);
  const season = raw.seasonKey ?? raw.season_key;
  if (season !== undefined) out.season_key = String(season);
  if (raw.style_distance !== undefined) out.style_distance = num(raw.style_distance);
  if (rows.length) out.residents = rows;

  // 仅在后端没给 creation_metrics 时，由 residents[] 汇总（只用真实数字）
  if (!raw.creation_metrics && rows.length) {
    const sum = (f: (r: MindResidentReport) => number) => rows.reduce((a, r) => a + f(r), 0);
    out.creation_metrics = {
      total_msgs: sum((r) => r.msgs),
      avg_template_rate: Number((sum((r) => r.template_rate) / rows.length).toFixed(3)),
      repeat_events: sum((r) => r.repeat_events),
      dislike_events: sum((r) => r.dislike_events),
      beg_events: sum((r) => r.beg_events),
      ...(raw.style_distance !== undefined ? { style_distance: Number(num(raw.style_distance).toFixed(3)) } : {}),
    };
  }
  if (!raw.summary && rows.length) {
    out.summary = `近 ${out.days ?? '?'} 天 · 赛季 ${out.season_key ?? '—'} · 共 ${rows.length} 位居民（后端体检报告）`;
  }
  return out;
}

const VALID_FACES = new Set<FaceType>([
  'neutral',
  'happy',
  'smug',
  'annoyed',
  'sleepy',
  'panic',
  'focused',
  'shamed',
  'rage',
]);

/**
 * Maps backend v2.3 6-expression tags (happy | shy | angry | sleepy | surprised | thinking | neutral)
 * or direct FaceType strings into frontend FaceType for Live2D / billboard rendering.
 */
export function mapExpressionToFace(expr: unknown, fallback: FaceType = 'neutral'): FaceType {
  if (typeof expr !== 'string' || !expr.trim()) return fallback;
  const k = expr.trim().toLowerCase();
  if (VALID_FACES.has(k as FaceType)) return k as FaceType;
  switch (k) {
    case 'shy':
    case 'embarrassed':
    case 'blush':
      return 'shamed';
    case 'angry':
    case 'mad':
    case 'furious':
      return 'rage';
    case 'surprised':
    case 'shocked':
    case 'amazed':
      return 'panic';
    case 'thinking':
    case 'curious':
    case 'serious':
      return 'focused';
    case 'sad':
    case 'grumpy':
    case 'upset':
      return 'annoyed';
    case 'proud':
    case 'playful':
      return 'smug';
    case 'tired':
    case 'drowsy':
      return 'sleepy';
    case 'joy':
    case 'cheerful':
    case 'smile':
      return 'happy';
    default:
      return fallback;
  }
}

/** Normalizes one row from `GET /api/venues/:venueId/npc-dialogues` or WS `npc.dialogue`. */
export function normalizeNpcDialogueTurn(
  raw: Record<string, unknown>,
  fallbackVenueId = 'cafe_corner',
  fallbackTs = Date.now(),
): NpcDialogueTurn | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = String(raw.text ?? raw.content ?? '').trim();
  if (!text) return null;
  const venueId = String(raw.venue_id ?? raw.venueId ?? fallbackVenueId);
  const npcId = String(raw.npc_id ?? raw.npcId ?? 'barista_01');
  const residentId = String(raw.resident_id ?? raw.residentId ?? 'claude-a');
  const speaker = String(raw.speaker ?? 'npc');
  const turnIdx = Number(raw.turn_index ?? raw.turnIndex ?? 0);
  const ts = toEpochMs(raw.ts ?? raw.created_at ?? raw.createdAt) ?? fallbackTs;
  const id = String(raw.id ?? raw.dialogue_id ?? `npc-${venueId}-${ts}-${turnIdx}`);
  const speakerName =
    typeof raw.speaker_name === 'string' && raw.speaker_name
      ? raw.speaker_name
      : speaker === 'npc'
        ? String(raw.npc_name ?? '千问咖啡师')
        : undefined;
  const expr = typeof raw.expression === 'string' && raw.expression.trim() ? raw.expression.trim() : null;
  const audioUrl = typeof raw.audio_url === 'string' && raw.audio_url.trim() ? raw.audio_url.trim() : null;
  return {
    id,
    venue_id: venueId,
    npc_id: npcId,
    resident_id: residentId,
    speaker,
    speaker_name: speakerName,
    text,
    turn_index: Number.isFinite(turnIdx) ? turnIdx : 0,
    is_final: Boolean(raw.is_final ?? raw.isFinal),
    expression: expr,
    audio_url: audioUrl,
    ts,
  };
}

/** Tolerant parser for `GET /api/local-llm/status`. */
export function normalizeLocalLlmStatus(rawInput: unknown): LocalLlmStatus {
  const raw = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
  const asObj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : Number.isFinite(Number(v)) ? Number(v) : d);

  const switchesObj = asObj(raw.switches ?? raw.flags ?? raw.features);
  const switches: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(switchesObj)) {
    if (typeof v === 'boolean' || v === 0 || v === 1) switches[k] = Boolean(v);
  }
  // Also harvest top-level `*_enabled` booleans if backend places them at root
  for (const [k, v] of Object.entries(raw)) {
    if (k.endsWith('_enabled') && (typeof v === 'boolean' || v === 0 || v === 1)) {
      switches[k] = Boolean(v);
    }
  }

  const llmObj = asObj(raw.llm ?? raw.local_llm ?? raw.chat);
  const embObj = asObj(raw.embedding ?? raw.embed ?? raw.local_embed);

  const llm: LocalLlmEndpointStatus = {
    enabled: Boolean(llmObj.enabled ?? switches.local_llm_enabled ?? false),
    healthy: Boolean(llmObj.healthy ?? llmObj.online ?? llmObj.ready ?? llmObj.ok ?? false),
    url: typeof llmObj.url === 'string' ? llmObj.url : undefined,
    model: typeof llmObj.model === 'string' ? llmObj.model : undefined,
    queue_depth: num(llmObj.queue_depth ?? llmObj.queueDepth ?? llmObj.queued ?? raw.queue_depth, 0),
    in_flight: Boolean(llmObj.in_flight ?? llmObj.busy ?? false),
    last_error: typeof llmObj.last_error === 'string' ? llmObj.last_error : null,
  };
  const embedding: LocalLlmEndpointStatus = {
    enabled: Boolean(embObj.enabled ?? switches.local_embed_enabled ?? false),
    healthy: Boolean(embObj.healthy ?? embObj.online ?? embObj.ready ?? embObj.ok ?? false),
    url: typeof embObj.url === 'string' ? embObj.url : undefined,
    model: typeof embObj.model === 'string' ? embObj.model : undefined,
    queue_depth: num(embObj.queue_depth ?? embObj.queueDepth ?? 0, 0),
    in_flight: Boolean(embObj.in_flight ?? embObj.busy ?? false),
    last_error: typeof embObj.last_error === 'string' ? embObj.last_error : null,
  };

  return {
    ok: raw.ok !== false,
    llm,
    embedding,
    recheck_queue_pending: num(raw.recheck_queue_pending ?? raw.recheckQueuePending ?? 0, 0),
    host_presence_stripped_count: num(raw.host_presence_stripped_count ?? raw.hostPresenceStrippedCount ?? 0, 0),
    switches,
    raw,
  };
}
