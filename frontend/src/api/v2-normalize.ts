import type { ContractItem, ResidentId, ResidentState, RoomEvent, RoomId, SnapshotResponse, WorldSpace } from './types';
import type {
  BlindboxState,
  CycleEvent,
  DailyScoreHistoryPoint,
  DailyScoreStateV2,
  DailyScoreToday,
  EconomyLedgerV2,
  FridgeDoorLog,
  GazetteIssue,
  HouseGrade,
  InventoryItemV2,
  InventoryLedgerEntry,
  InventoryStateV2,
  IouNote,
  LedgerFlow,
  PlantStage,
  ResidentDailyScore,
  SocialTension,
  StockLevel,
  UpgradeItemV2,
  V2Extras,
  WallPinV2,
  WorldFlagsV2,
} from './v2-types';
import {
  classifyStock,
  computeDaysLeft,
  computeFridgeWarning,
  computeGrocerySurplus,
  computeItemSurplus,
  DEFAULT_DAILY_BURN,
  safetyStockFor,
  STAPLE_KEYS,
  WEEKLY_GROCERY_RESERVE,
} from '@/utils/surplus';
import { ROOM_NAME_MAP } from '@/utils/event-format';
import { beijingDayKey, nextBeijingDaily, nextBeijingWeekly, toEpochMs } from '@/utils/time';

type Raw = Record<string, unknown>;

const RESIDENT_IDS: ResidentId[] = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'];

export const ITEM_DISPLAY_FALLBACK: Record<string, string> = {
  coffee_beans: '咖啡豆',
  noodles: '挂面',
  instant_noodles: '泡面',
  rice: '大米',
  snacks: '零食',
  dish_soap: '洗洁精',
  eggs: '鸡蛋',
  milk: '鲜奶',
  greens: '青菜',
  fresh_meat: '鲜肉',
};

function obj(val: unknown): Raw | null {
  if (val && typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' ? (parsed as Raw) : null;
    } catch {
      return null;
    }
  }
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Raw) : null;
}

function arr(val: unknown): Raw[] {
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? (parsed as Raw[]) : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(val) ? (val.filter((x) => x && typeof x === 'object') as Raw[]) : [];
}

function num(val: unknown, fallback = 0): number {
  const n = typeof val === 'string' ? Number(val) : (val as number);
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

function str(val: unknown, fallback = ''): string {
  return val === null || val === undefined ? fallback : String(val);
}

const KNOWN_LEVELS: StockLevel[] = ['critical', 'warn', 'ok', 'abundant', 'empty'];

// ---------------------------------------------------------------- inventory

export function normalizeInventoryItem(raw: Raw): InventoryItemV2 {
  const key = str(raw.item_key || raw.key || raw.id);
  const hasBackendSafety = typeof raw.safety_stock === 'number';
  const usable = num(raw.usable_qty ?? raw.quantity ?? raw.qty);
  const safety = safetyStockFor(key, raw.safety_stock);
  const burn = num(raw.daily_burn, DEFAULT_DAILY_BURN[key] ?? 0);
  const surplus = typeof raw.surplus === 'number' ? raw.surplus : computeItemSurplus(usable, safety);
  const daysLeft =
    raw.days_left === null ? null : typeof raw.days_left === 'number' ? raw.days_left : computeDaysLeft(usable, burn);
  const backendLevel = str(raw.level || raw.status) as StockLevel;
  const computed = classifyStock(usable, safety);
  // Trust backend tiers, but never show "abundant" for an item that is actually below its line
  const level =
    KNOWN_LEVELS.includes(backendLevel) && !(usable < safety && (backendLevel === 'abundant' || backendLevel === 'ok'))
      ? backendLevel
      : computed;
  const zones = Array.isArray(raw.zones) ? (raw.zones as unknown[]).map(String) : [];
  const zone = str(raw.default_zone || raw.zone || zones[0] || (raw.category === 'fridge' ? 'fridge' : 'pantry'));
  const last = obj(raw.last_activity);

  return {
    item_key: key,
    display_name: str(raw.display_name || raw.name || ITEM_DISPLAY_FALLBACK[key] || key),
    category: str(raw.category, 'misc'),
    zone,
    zones: zones.length ? zones : [zone],
    owners: Array.isArray(raw.owners) && raw.owners.length ? (raw.owners as string[]) : ['shared'],
    unit: str(raw.unit),
    unit_price: num(raw.unit_price),
    usable_qty: usable,
    safety_stock: safety,
    surplus,
    daily_burn: burn,
    days_left: daysLeft,
    is_staple: typeof raw.is_staple === 'boolean' ? raw.is_staple : STAPLE_KEYS.has(key),
    level,
    expiring_qty: num(raw.expiring_qty),
    rotten_qty: num(raw.rotten_qty),
    earliest_expires_at: raw.earliest_expires_at ? toEpochMs(raw.earliest_expires_at) || null : null,
    last_activity: last
      ? {
          actor_id: str(last.actor_id, 'system'),
          actor_name: last.actor_name ? str(last.actor_name) : undefined,
          action: str(last.action),
          delta_qty: num(last.delta_qty),
          is_steal: Boolean(last.is_steal),
          created_at: toEpochMs(last.created_at),
        }
      : null,
    derived: !hasBackendSafety,
  };
}

function normalizeLedgerEntry(raw: Raw, idx: number): InventoryLedgerEntry {
  return {
    id: (raw.id as string | number) ?? `l-${idx}`,
    item_key: str(raw.item_key),
    actor_id: str(raw.actor_id, 'system'),
    action: str(raw.action),
    delta_qty: num(raw.delta_qty),
    after_item_qty: typeof raw.after_item_qty === 'number' ? raw.after_item_qty : null,
    surplus_after: typeof raw.surplus_after === 'number' ? raw.surplus_after : null,
    zone: raw.zone ? str(raw.zone) : undefined,
    owner_id: raw.owner_id ? str(raw.owner_id) : undefined,
    is_steal: Boolean(raw.is_steal),
    note: raw.note ? str(raw.note) : undefined,
    created_at: toEpochMs(raw.created_at),
  };
}

export function normalizeDoorLog(raw: Raw, idx: number): FridgeDoorLog {
  return {
    id: (raw.id as string | number) ?? `d-${idx}`,
    actor_id: str(raw.actor_id || raw.resident_id, 'system'),
    actor_name: raw.actor_name ? str(raw.actor_name) : undefined,
    action: str(raw.action, 'open'),
    item_key: raw.item_key ? str(raw.item_key) : undefined,
    item_name: raw.item_name ? str(raw.item_name) : undefined,
    is_steal: Boolean(raw.is_steal ?? raw.isSteal),
    note: raw.note ? str(raw.note) : raw.item_name ? `取了 ${str(raw.item_name)}` : undefined,
    created_at: toEpochMs(raw.created_at || raw.ts),
  };
}

export function normalizeInventory(rawInv: unknown, base: SnapshotResponse, now = Date.now()): InventoryStateV2 {
  const inv = obj(rawInv);
  const derived = !inv || !Array.isArray(inv.items);
  const items: InventoryItemV2[] = derived
    ? (base.economy.inventory || []).map((row) =>
        normalizeInventoryItem({
          item_key: row.item_key,
          category: row.category,
          quantity: row.quantity,
          unit: row.unit,
          unit_price: row.unit_price,
          default_zone: row.category === 'fridge' ? 'fridge' : row.category === 'supply' ? 'pantry' : undefined,
        }),
      )
    : arr(inv.items).map(normalizeInventoryItem);

  const fridgeRaw = obj(inv?.fridge);
  const capacity = num(fridgeRaw?.capacity, 12);
  const derivedUsed = Math.min(
    capacity,
    items.filter((i) => i.zone === 'fridge' && i.usable_qty > 0).reduce((acc, i) => acc + Math.ceil(i.usable_qty / 4), 0),
  );
  const budgetRaw = obj(inv?.budget);
  const fund = num(budgetRaw?.shared_fund, base.economy.shared_fund);
  const reserve = num(budgetRaw?.weekly_utility_reserve, WEEKLY_GROCERY_RESERVE);
  const disposable = typeof budgetRaw?.disposable_surplus === 'number'
    ? budgetRaw.disposable_surplus
    : computeGrocerySurplus(fund, reserve);
  const summary = obj(inv?.summary);
  const backendNote = { show: Boolean(summary?.fridge_sticky_note), text: str(summary?.fridge_sticky_text) };
  const warning = computeFridgeWarning(items, disposable, backendNote, now);

  return {
    items,
    fridge: {
      capacity,
      used_slots: num(fridgeRaw?.used_slots, derivedUsed),
      tier: num(fridgeRaw?.tier, 1),
      has_door_log: Boolean(fridgeRaw?.has_door_log),
    },
    budget: { shared_fund: fund, weekly_utility_reserve: reserve, disposable_surplus: disposable },
    sticky_note: { show: warning.show, text: warning.text },
    counts: {
      critical: num(summary?.critical_count, items.filter((i) => i.level === 'critical').length),
      warn: num(summary?.warn_count, items.filter((i) => i.level === 'warn').length),
      expiring_or_rotten: num(
        summary?.expiring_or_rotten_count,
        items.filter((i) => i.expiring_qty > 0 || i.rotten_qty > 0).length,
      ),
      hallway: num(summary?.hallway_count, items.filter((i) => i.zone === 'hallway' && i.usable_qty > 0).length),
    },
    ledger: arr(inv?.recent_ledger ?? inv?.ledger).map(normalizeLedgerEntry),
    door_logs: arr(inv?.door_logs ?? (rawInv as Raw | null)?.fridge_door_logs).map(normalizeDoorLog),
    derived,
  };
}

// ---------------------------------------------------------------- daily score

export function gradeFromScore(score: number): HouseGrade {
  if (score >= 85) return 'S';
  if (score >= 70) return 'A';
  if (score >= 55) return 'B';
  if (score >= 40) return 'C';
  return 'D';
}

const GRADE_LABELS: Record<HouseGrade, string> = {
  S: '神仙合租',
  A: '其乐融融',
  B: '凑合过日子',
  C: '危机预警',
  D: '濒临散伙',
};

function normalizeGrade(val: unknown, score: number): HouseGrade {
  const g = str(val).toUpperCase();
  return (['S', 'A', 'B', 'C', 'D'] as const).includes(g as HouseGrade) ? (g as HouseGrade) : gradeFromScore(score);
}

function tensionHealth(t: SocialTension): number {
  const [lo, hi] = t.target_range;
  if (t.score >= lo && t.score <= hi) return 100;
  const dist = t.score < lo ? lo - t.score : t.score - hi;
  return Math.max(0, Math.round(100 - dist * 2.5));
}

function normalizeResidentScore(raw: Raw): ResidentDailyScore {
  const dims = obj(raw.dims) || {};
  const penalties = arr(raw.penalties).map((p) => ({
    label: str(p.label || p.reason || p.type || '违规'),
    points: -Math.abs(num(p.points ?? p.delta ?? p.value)),
  }));
  return {
    resident_id: str(raw.resident_id) as ResidentId,
    display_name: str(raw.display_name || raw.name || raw.resident_id),
    score: num(raw.score),
    dims: {
      self_care: num(dims.self_care),
      chore: num(dims.chore),
      social: num(dims.social),
      contract: num(dims.contract),
      empathy: num(dims.empathy),
    },
    penalty_total: num(raw.penalty_total, penalties.reduce((a, p) => a + p.points, 0)),
    penalties,
    throttle_exempt: Boolean(raw.throttle_exempt ?? raw.exempt ?? (num(raw.target_scale, 1) < 0.999)),
  };
}

function deriveDailyScore(base: SnapshotResponse, tension: SocialTension, now: number): DailyScoreToday {
  const residents = base.residents.filter((r) => r.enabled);
  const residentScores: ResidentDailyScore[] = residents.map((r) => {
    const selfCare = Math.round(((r.energy + r.hunger) / 200) * 20);
    const social = Math.round((r.social / 100) * 20);
    const score = selfCare + social + 12;
    return {
      resident_id: r.resident_id,
      display_name: r.name,
      score,
      dims: { self_care: selfCare, chore: 0, social, contract: 12, empathy: 0 },
      penalty_total: 0,
      penalties: [],
      throttle_exempt: Boolean(r.quota?.soft_braked),
    };
  });
  const ind = residentScores.length
    ? residentScores.reduce((a, r) => a + r.score, 0) / residentScores.length
    : 0;
  const env = base.spaces.length ? base.spaces.reduce((a, s) => a + s.cleanliness, 0) / base.spaces.length : 70;
  const eco = Math.max(0, Math.min(100, 50 + computeGrocerySurplus(base.economy.shared_fund) / 4));
  const soc = tensionHealth(tension);
  const house = Math.round((ind * 0.35 + env * 0.25 + eco * 0.2 + soc * 0.2) * 10) / 10;
  const sorted = [...residentScores].sort((a, b) => b.score - a.score);
  const grade = gradeFromScore(house);
  return {
    day: beijingDayKey(now),
    house_score: house,
    house_grade: grade,
    grade_label: GRADE_LABELS[grade],
    components: [
      { key: 'ind', label: '个人均分', value: Math.round(ind * 10) / 10 },
      { key: 'env', label: '环境整洁', value: Math.round(env * 10) / 10 },
      { key: 'eco', label: '经济健康', value: Math.round(eco * 10) / 10 },
      { key: 'social', label: '社交张力', value: soc },
    ],
    mvp_resident_id: sorted[0]?.resident_id ?? null,
    bottom_resident_id: sorted.length > 1 ? sorted[sorted.length - 1].resident_id : null,
    weakest_dims: [],
    residents: residentScores,
    preview: true,
  };
}

export function normalizeDailyScores(
  rawScores: unknown,
  base: SnapshotResponse,
  tension: SocialTension,
  now = Date.now(),
): DailyScoreStateV2 {
  const ds = obj(rawScores);
  const todayRaw = obj(ds?.today ?? ds?.today_preview);
  const history: DailyScoreHistoryPoint[] = arr(ds?.history)
    .map((h) => {
      const score = num(h.house_score ?? h.score);
      return {
        day: str(h.day || h.date),
        house_score: score,
        house_grade: normalizeGrade(h.house_grade ?? h.grade, score),
      };
    })
    .filter((h) => h.day)
    .sort((a, b) => (a.day < b.day ? -1 : 1));

  if (!todayRaw) {
    return { today: deriveDailyScore(base, tension, now), history, derived: true };
  }

  const score = num(todayRaw.house_score ?? todayRaw.score);
  const grade = normalizeGrade(todayRaw.house_grade ?? todayRaw.grade, score);
  const residents = arr(todayRaw.residents).map(normalizeResidentScore);
  const socialValue =
    typeof todayRaw.social_score === 'number' ? todayRaw.social_score : tensionHealth(tension);

  return {
    today: {
      day: str(todayRaw.day, beijingDayKey(now)),
      house_score: score,
      house_grade: grade,
      grade_label: str(todayRaw.grade_label, GRADE_LABELS[grade]),
      components: [
        { key: 'ind', label: '个人均分', value: num(todayRaw.ind_avg) },
        { key: 'env', label: '环境整洁', value: num(todayRaw.env_score) },
        { key: 'eco', label: '经济健康', value: num(todayRaw.eco_score) },
        { key: 'social', label: '社交张力', value: socialValue },
      ],
      mvp_resident_id: (todayRaw.mvp_resident_id as ResidentId) || null,
      bottom_resident_id: (todayRaw.bottom_resident_id as ResidentId) || null,
      weakest_dims: Array.isArray(todayRaw.weakest_dims) ? (todayRaw.weakest_dims as string[]) : [],
      residents,
      preview: Boolean(ds?.today_preview) && !ds?.today,
    },
    history,
    derived: false,
  };
}

// ---------------------------------------------------------------- upgrades / crowdfunding

export function normalizeUpgrade(raw: Raw): UpgradeItemV2 {
  const target = num(raw.target_cost ?? raw.target);
  const funded = num(raw.funded_amount ?? raw.funded);
  const rawStatus = str(raw.status, 'locked').toLowerCase();
  const status: UpgradeItemV2['status'] =
    rawStatus === 'unlocked' || rawStatus === 'done' || rawStatus === 'built'
      ? 'unlocked'
      : rawStatus === 'funding' || rawStatus === 'crowdfunding' || funded > 0
        ? 'funding'
        : 'locked';
  const contributors = obj(raw.contributors ?? raw.contributors_json) || {};
  return {
    upgrade_id: str(raw.upgrade_id || raw.id),
    tier: num(raw.tier, 1),
    name: str(raw.name || raw.upgrade_id),
    room_id: str(raw.room_id, 'living_room'),
    anchor_key: str(raw.anchor_key || raw.upgrade_id),
    target_cost: target,
    funded_amount: funded,
    progress_pct:
      status === 'unlocked'
        ? 100
        : typeof raw.progress_pct === 'number'
          ? raw.progress_pct
          : target > 0
            ? Math.min(100, Math.round((funded / target) * 100))
            : 0,
    status,
    weekly_maintenance: num(raw.weekly_maintenance),
    benefit_summary: str(raw.benefit_summary || raw.description),
    contributors: Object.fromEntries(Object.entries(contributors).map(([k, v]) => [k, num(v)])),
    unlocked_at: raw.unlocked_at ? toEpochMs(raw.unlocked_at) : null,
  };
}

/** The crowdfunding goal the top bar shows: an in-progress one first, else the cheapest locked one. */
export function pickActiveCrowdfund(upgrades: UpgradeItemV2[]): UpgradeItemV2 | null {
  const funding = upgrades.filter((u) => u.status === 'funding').sort((a, b) => b.progress_pct - a.progress_pct);
  if (funding.length) return funding[0];
  const locked = upgrades.filter((u) => u.status === 'locked').sort((a, b) => a.tier - b.tier || a.target_cost - b.target_cost);
  return locked[0] ?? null;
}

// ---------------------------------------------------------------- wall pins / flags

function safePinImageUrl(v: unknown): string | undefined {
  const s = str(v).trim();
  if (!s) return undefined;
  if (/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(s) && s.length < 2_500_000) return s;
  // 只放行 http(s) 和同源路径；`//host/x` 是协议相对的外站地址，不带 CORS 会污染照片墙画布
  if (/^https?:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) return s;
  return undefined;
}

export function normalizeWallPin(raw: Raw, idx = 0): WallPinV2 {
  const meta = obj(raw.metadata ?? raw.metadata_json);
  const rawTags = Array.isArray(raw.tags) ? raw.tags : Array.isArray(meta?.tags) ? meta.tags : [];
  const tags = rawTags.map((t) => str(t).trim()).filter(Boolean).slice(0, 6);
  const mood = str(raw.mood ?? meta?.mood).trim() || undefined;
  const residentHook = str(raw.resident_hook ?? raw.residentHook ?? meta?.resident_hook).trim() || undefined;
  const imageUrl = safePinImageUrl(raw.image_url ?? raw.imageUrl ?? meta?.image_url);
  return {
    pin_id: str(raw.pin_id || raw.id, `pin-${idx}`),
    pin_type: str(raw.pin_type || raw.type, 'meme'),
    title: str(raw.title),
    content: str(raw.content || raw.text),
    author_id: str(raw.author_id, 'system'),
    created_at: toEpochMs(raw.created_at),
    ...(mood ? { mood } : {}),
    ...(tags.length ? { tags } : {}),
    ...(residentHook ? { resident_hook: residentHook } : {}),
    ...(imageUrl ? { image_url: imageUrl } : {}),
  };
}

function plantStageFrom(val: unknown): PlantStage | null {
  const s = str(val).toLowerCase();
  if (!s) return null;
  if (/(wilt|wither|dead|dry|枯)/.test(s)) return 'wilted';
  if (/(bloom|flower|blossom|开花|盛开)/.test(s)) return 'bloom';
  if (/(sprout|seed|grow|幼苗|发芽)/.test(s)) return 'sprout';
  return null;
}

function derivePlantStage(spaces: WorldSpace[], residents: ResidentState[]): PlantStage {
  const balcony = spaces.find((s) => s.room_id === 'balcony');
  const objects = obj(balcony?.objects_json);
  const fromObjects = plantStageFrom(objects?.potted_succulent ?? objects?.potted_plant);
  if (fromObjects) return fromObjects;
  const care = Math.max(
    0,
    ...residents.map((r) => num(obj(r.hobbies_json)?.plant_care, 0)),
  );
  if (balcony && balcony.cleanliness < 30) return 'wilted';
  return care >= 3 ? 'bloom' : 'sprout';
}

export function deriveSocialTension(base: SnapshotResponse, now = Date.now()): SocialTension {
  const sixH = now - 6 * 3600_000;
  const recent = base.recent_events.filter((e) => toEpochMs(e.created_at) >= sixH);
  const speaks = recent.filter((e) => /speak/.test(e.event_type)).length;
  const snatches = recent.filter((e) => /snatch/.test(e.event_type)).length;
  const angers = base.residents.flatMap((r) => (r.relationships || []).map((rel) => rel.anger));
  const avgAnger = angers.length ? angers.reduce((a, b) => a + b, 0) / angers.length : 0;
  const avgClean = base.spaces.length ? base.spaces.reduce((a, s) => a + s.cleanliness, 0) / base.spaces.length : 70;
  const score = Math.round(
    Math.max(0, Math.min(100, 20 + Math.min(30, speaks * 0.6) + snatches * 6 + avgAnger * 0.8 + (70 - avgClean) * 0.3)),
  );
  return {
    score,
    band: score < 30 ? 'low' : score > 65 ? 'high' : 'healthy',
    target_range: [30, 65],
    signals: { speaks_6h: speaks, snatches_6h: snatches, steals_6h: 0, avg_anger: Math.round(avgAnger), avg_cleanliness: Math.round(avgClean) },
  };
}

function normalizeTension(raw: unknown): SocialTension | null {
  const t = obj(raw);
  if (!t || typeof t.score !== 'number') return null;
  const range = Array.isArray(t.target_range) && t.target_range.length === 2
    ? ([num(t.target_range[0], 30), num(t.target_range[1], 65)] as [number, number])
    : ([30, 65] as [number, number]);
  const signals = obj(t.signals) || {};
  return {
    score: t.score,
    band: str(t.band, t.score < range[0] ? 'low' : t.score > range[1] ? 'high' : 'healthy'),
    target_range: range,
    signals: Object.fromEntries(Object.entries(signals).map(([k, v]) => [k, num(v)])),
  };
}

export function normalizeWorldFlags(raw: Raw, base: SnapshotResponse, now = Date.now()): WorldFlagsV2 {
  const f = obj(raw.world_flags) || {};
  const blackoutObj = obj(raw.blackout);
  const blackoutUntil = Math.max(num(f.blackout_until), num(blackoutObj?.until));
  const robot = obj(f.robot_vacuum);
  const tension =
    normalizeTension(f.social_tension) ||
    normalizeTension(obj(raw.daily_scores)?.social_tension) ||
    deriveSocialTension(base, now);
  const clutter = obj(f.clutter_levels) || {};
  return {
    // Either source may be fresher (blackout_changed patches both); active OR an unexpired until wins
    is_blackout: Boolean(f.is_blackout) || Boolean(blackoutObj?.active) || blackoutUntil > now,
    blackout_until: blackoutUntil,
    clutter_levels: Object.fromEntries(Object.entries(clutter).map(([k, v]) => [k, num(v)])),
    potted_plant_stage: plantStageFrom(f.potted_plant_stage) || derivePlantStage(base.spaces, base.residents),
    is_crowdfunding_frozen: Boolean(f.is_crowdfunding_frozen),
    crowdfunding_frozen_until: num(f.crowdfunding_frozen_until),
    robot_stuck: Boolean(robot?.stuck ?? f.robot_stuck ?? f.robot_vacuum_stuck),
    robot_unlocked: Boolean(robot?.unlocked),
    social_tension: tension,
  };
}

// ---------------------------------------------------------------- economy ledger

function normalizeFlow(raw: Raw, idx: number): LedgerFlow {
  return {
    id: str(raw.id, `f-${idx}`),
    label: str(raw.label || raw.note || raw.reason || raw.kind),
    amount: num(raw.amount ?? raw.delta),
    actor_id: raw.actor_id ? str(raw.actor_id) : raw.resident_id ? str(raw.resident_id) : undefined,
    counterparty_id: raw.counterparty_id ? str(raw.counterparty_id) : raw.to_id ? str(raw.to_id) : undefined,
    created_at: toEpochMs(raw.created_at || raw.ts),
  };
}

function iouFromContract(c: ContractItem): IouNote | null {
  const isIou = /iou|debt|loan/i.test(c.kind || '');
  const m = /(\d+(?:\.\d+)?)\s*元/.exec(c.description);
  const amount = typeof c.amount === 'number' ? c.amount : m ? Number(m[1]) : null;
  if (amount === null || !(isIou || /(借|欠|还|补齐|欠条)/.test(c.description))) return null;
  return {
    id: `iou-${c.id}`,
    debtor_id: c.from_id,
    creditor_id: c.to_id,
    amount,
    reason: c.description,
    status: c.status === 'fulfilled' ? 'paid' : c.status === 'breached' ? 'overdue' : 'open',
    created_at: toEpochMs(c.created_at),
  };
}

function deriveFlowsFromEvents(events: RoomEvent[]): { external: LedgerFlow[]; internal: LedgerFlow[] } {
  const external: LedgerFlow[] = [];
  const internal: LedgerFlow[] = [];
  for (const ev of events) {
    const meta = obj(ev.metadata_json) || obj((ev as unknown as Raw).metadata) || {};
    if (typeof meta.paid === 'number') {
      internal.push({
        id: `ev-${ev.id}`,
        label: `打扫悬赏 · ${ROOM_NAME_MAP[str(meta.roomId || ev.room_id) as RoomId] || str(meta.roomId || ev.room_id)}`,
        amount: meta.paid,
        actor_id: ev.actor_id,
        counterparty_id: 'shared_fund',
        created_at: toEpochMs(ev.created_at),
      });
    }
    if (typeof meta.income === 'number') {
      external.push({
        id: `ev-${ev.id}`,
        label: str(meta.source, '外部进账'),
        amount: meta.income,
        actor_id: ev.actor_id,
        created_at: toEpochMs(ev.created_at),
      });
    }
  }
  return { external, internal };
}

export function normalizeLedger(raw: Raw, base: SnapshotResponse, now = Date.now()): EconomyLedgerV2 {
  const l = obj(raw.economy_ledger ?? raw.ledger);
  const savings: EconomyLedgerV2['private_savings'] = {};
  for (const r of base.residents) savings[r.resident_id] = r.pocket_money;
  const summary = obj(raw.economy_summary);
  const reserve = num(
    summary?.weekly_utility_reserve ?? obj(obj(raw.inventory)?.budget)?.weekly_utility_reserve,
    WEEKLY_GROCERY_RESERVE,
  );
  const nextSettlement = num(summary?.next_sunday_bill_at ?? l?.next_settlement_at, nextBeijingWeekly(now, 0, 20));
  const perResident: EconomyLedgerV2['per_resident_income'] = {};
  const perRaw = obj(summary?.per_resident_income);
  if (perRaw) {
    for (const [id, v] of Object.entries(perRaw)) {
      const o = obj(v);
      perResident[id as ResidentId] = o
        ? Object.fromEntries(Object.entries(o).map(([k, n]) => [k, num(n)]))
        : { total: num(v) };
    }
  }
  const todayExternal = num(summary?.today_external_income);
  const contractIous = base.contracts.map(iouFromContract).filter((x): x is IouNote => Boolean(x));

  if (!l) {
    const flows = deriveFlowsFromEvents(base.recent_events);
    return {
      external_income: flows.external,
      internal_transfers: flows.internal,
      private_savings: savings,
      ious: contractIous,
      next_settlement_at: nextSettlement,
      weekly_reserve: reserve,
      today_external_income: todayExternal,
      per_resident_income: perResident,
      derived: !summary,
    };
  }
  const savingsRaw = obj(l.private_savings);
  if (savingsRaw) for (const [k, v] of Object.entries(savingsRaw)) savings[k as ResidentId] = num(v);
  const ious = arr(l.ious).map((i, idx) => ({
    id: str(i.id, `iou-${idx}`),
    debtor_id: str(i.debtor_id || i.from_id),
    creditor_id: str(i.creditor_id || i.to_id),
    amount: num(i.amount),
    reason: str(i.reason || i.description),
    status: (['open', 'paid', 'overdue'].includes(str(i.status)) ? str(i.status) : 'open') as IouNote['status'],
    created_at: toEpochMs(i.created_at),
  }));
  return {
    external_income: arr(l.external_income).map(normalizeFlow),
    internal_transfers: arr(l.internal_transfers).map(normalizeFlow),
    private_savings: savings,
    ious: ious.length ? ious : contractIous,
    next_settlement_at: nextSettlement,
    weekly_reserve: reserve,
    today_external_income: todayExternal,
    per_resident_income: perResident,
    derived: false,
  };
}

// ---------------------------------------------------------------- cycles / gazette / blindbox

const CYCLE_LABELS: Record<string, { label: string; description?: string }> = {
  movie_gossip_night_at: { label: '投影吃瓜夜', description: '周五 / 周六 21:00 客厅集合' },
  sunday_settlement_at: { label: '周日 280 元买菜水电结算', description: '公用基金先扣 280 元预留' },
  monthly_gazette_at: { label: '黑历史月报出刊', description: '自动汇总本月名场面' },
  daily_score_at: { label: '每日评分结算' },
};

export function deriveCycles(
  raw: Raw,
  upgrades: UpgradeItemV2[],
  flags: WorldFlagsV2,
  now = Date.now(),
): CycleEvent[] {
  const explicit = arr(raw.cycle_events ?? raw.cycles).map((c, idx) => ({
    id: str(c.id, `cyc-${idx}`),
    label: str(c.label || c.name),
    next_at: toEpochMs(c.next_at),
    description: c.description ? str(c.description) : undefined,
  }));
  if (explicit.length) return explicit.sort((a, b) => a.next_at - b.next_at);

  const nextEvents = obj(obj(raw.world_flags)?.next_cycle_events);
  if (nextEvents && Object.keys(nextEvents).length) {
    const list: CycleEvent[] = Object.entries(nextEvents)
      .map(([key, at]) => ({
        id: key,
        label: CYCLE_LABELS[key]?.label || key.replace(/_at$/, '').replace(/_/g, ' '),
        description: CYCLE_LABELS[key]?.description,
        next_at: toEpochMs(at),
      }))
      .filter((c) => c.next_at > 0);
    list.push({ id: 'daily_score', label: '每日评分结算', next_at: nextBeijingDaily(now, 23, 55), description: '全屋总分与个人 5 维得分入账' });
    if (flags.is_blackout && flags.blackout_until > now) {
      list.push({ id: 'blackout_end', label: '停电恢复', next_at: flags.blackout_until });
    }
    return list.sort((a, b) => a.next_at - b.next_at);
  }

  const list: CycleEvent[] = [
    { id: 'daily_score', label: '每日评分结算', next_at: nextBeijingDaily(now, 23, 55), description: '全屋总分与个人 5 维得分入账' },
    { id: 'sunday_settle', label: '周日 280 元买菜水电结算', next_at: nextBeijingWeekly(now, 0, 20), description: '公用基金先扣 280 元预留' },
    { id: 'monthly_gazette', label: '黑历史月报出刊', next_at: nextMonthStart(now), description: '自动汇总本月名场面' },
  ];
  if (upgrades.some((u) => u.upgrade_id === 'projector_beanbag' && u.status === 'unlocked')) {
    const fri = nextBeijingWeekly(now, 5, 21);
    const sat = nextBeijingWeekly(now, 6, 21);
    list.push({ id: 'movie_night', label: '投影吃瓜夜', next_at: Math.min(fri, sat) });
  }
  if (flags.is_blackout && flags.blackout_until > now) {
    list.push({ id: 'blackout_end', label: '停电恢复', next_at: flags.blackout_until });
  }
  return list.sort((a, b) => a.next_at - b.next_at);
}

function nextMonthStart(now: number): number {
  const d = new Date(now + 8 * 3600_000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 9) - 8 * 3600_000;
}

export function normalizeGazette(raw: Raw): GazetteIssue[] {
  return arr(raw.monthly_gazette ?? raw.gazette).map((g, idx) => {
    const created = toEpochMs(g.created_at);
    return {
      id: str(g.id || g.issue_id, `gz-${idx}`),
      // V2 issues have no month field: derive it from created_at (Beijing time)
      month: str(g.month || g.period) || (created ? beijingDayKey(created).slice(0, 7) : ''),
      title: str(g.title, '黑历史月报'),
      highlights: Array.isArray(g.highlights)
        ? (g.highlights as unknown[]).map((h) => str(typeof h === 'object' && h ? (h as Raw).text ?? (h as Raw).title : h))
        : str(g.content)
            .split(/\n+|(?<=[。！？])/)
            .map((x) => x.trim().replace(/^[-*•\d.、\s]+/, ''))
            .filter(Boolean),
    };
  });
}

export function deriveBlindbox(raw: Raw, inventory: InventoryStateV2): BlindboxState {
  const b = obj(raw.blindbox);
  if (b) {
    const batches = arr(b.hallway_batches);
    const first = batches[0] || {};
    const pending =
      typeof b.pending_count === 'number' ? b.pending_count > 0 || batches.length > 0 : Boolean(b.pending ?? b.active ?? batches.length);
    return {
      pending,
      label: str(b.label || b.name || first.display_name || first.item_name || first.custom_name || first.item_key, pending ? '神秘盲盒' : ''),
      dropped_at: toEpochMs(b.dropped_at || b.created_at || first.created_at),
    };
  }
  const box = inventory.items.find((i) => i.zone === 'hallway' && i.category === 'durable_box' && i.usable_qty > 0);
  return { pending: Boolean(box), label: box?.display_name || '', dropped_at: box?.last_activity?.created_at || 0 };
}

// ---------------------------------------------------------------- entry

export function normalizeV2Extras(rawInput: unknown, base: SnapshotResponse, now = Date.now()): V2Extras {
  const raw = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Raw;
  const flags = normalizeWorldFlags(raw, base, now);
  const inventory = normalizeInventory(raw.inventory, base, now);
  if (!inventory.door_logs.length) {
    const topLogs = arr(raw.fridge_door_logs).map(normalizeDoorLog);
    if (topLogs.length) inventory.door_logs = topLogs;
  }
  const upgrades = arr(raw.upgrades ?? raw.crowdfunding).map(normalizeUpgrade).sort((a, b) => a.tier - b.tier);
  return {
    inventory,
    dailyScores: normalizeDailyScores(raw.daily_scores, base, flags.social_tension, now),
    upgrades,
    wallPins: arr(raw.wall_pins ?? raw.photo_wall).map(normalizeWallPin),
    flags,
    ledger: normalizeLedger(raw, base, now),
    gazette: normalizeGazette(raw),
    cycles: deriveCycles(raw, upgrades, flags, now),
    blindbox: deriveBlindbox(raw, inventory),
  };
}

export function emptyV2Extras(): V2Extras {
  const empty: SnapshotResponse = {
    latest_seq: 0,
    spaces: [],
    residents: [],
    devices: [],
    recent_events: [],
    economy: { shared_fund: 0 },
    house_rules: [],
    contracts: [],
    pending_drafts: [],
  };
  return normalizeV2Extras({}, empty);
}

export { RESIDENT_IDS };
