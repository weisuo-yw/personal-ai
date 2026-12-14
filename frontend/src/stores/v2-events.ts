import type { ResidentId, RoomEvent, RoomId, WsEnvelope } from '@/api/types';

/**
 * Raw (backend-shaped) V2 payloads kept next to the V1 snapshot. WS increments patch this object and the
 * store re-runs `normalizeV2Extras()` on it, so derivations stay identical between snapshot and events.
 */
export interface RawV2State {
  inventory?: Record<string, unknown>;
  daily_scores?: Record<string, unknown>;
  upgrades?: Array<Record<string, unknown>>;
  wall_pins?: Array<Record<string, unknown>>;
  world_flags?: Record<string, unknown>;
  economy_ledger?: Record<string, unknown>;
  monthly_gazette?: Array<Record<string, unknown>>;
  blindbox?: Record<string, unknown>;
  cycle_events?: Array<Record<string, unknown>>;
  blackout?: Record<string, unknown>;
  economy_summary?: Record<string, unknown>;
  fridge_door_logs?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export const V2_RAW_KEYS = [
  'inventory',
  'daily_scores',
  'upgrades',
  'wall_pins',
  'world_flags',
  'economy_ledger',
  'monthly_gazette',
  'blindbox',
  'cycle_events',
  'blackout',
  'economy_summary',
  'fridge_door_logs',
] as const;

/** Live V2 backend event names -> the reducer's canonical family cases */
const TYPE_ALIASES: Record<string, string> = {
  blackout_changed: 'blackout',
  fridge_door_log: 'fridge_door',
  upgrade_updated: 'crowdfund_update',
  wall_pin_added: 'wall_pin',
  daily_score_settled: 'daily_score',
};

/** Aliases a future backend may use for the same top-level blocks. */
const RAW_KEY_ALIASES: Record<string, (typeof V2_RAW_KEYS)[number]> = {
  crowdfunding: 'upgrades',
  photo_wall: 'wall_pins',
  gazette: 'monthly_gazette',
  ledger: 'economy_ledger',
  cycles: 'cycle_events',
};

export type V2EventFamily = 'action' | 'inventory' | 'world' | 'economy' | 'upgrade' | 'wall' | 'unknown';

export function classifyV2Event(type: string): V2EventFamily {
  const t = type.toLowerCase();
  if (/^(resident_action|resident_move|resident_speak|resident_vitals|device_update|snatch_event|phone_ring|host_presence)$/.test(t)) {
    return 'action';
  }
  if (/(inventory|fridge|stock|grocery)/.test(t)) return 'inventory';
  if (/(clutter|blackout|world_flag|weather|plant|robot)/.test(t)) return 'world';
  // crowdfund before economy: "crowdfund" also contains "fund"
  if (/(crowdfund|upgrade)/.test(t)) return 'upgrade';
  if (/(economy|contract|ledger|iou|fund|wallet)/.test(t)) return 'economy';
  if (/(wall_pin|photo|house_rule|daily_score|score|gazette)/.test(t)) return 'wall';
  return 'unknown';
}

export interface V2EventEffect {
  /** raw V2 state changed -> re-normalize */
  touched: boolean;
  feed: RoomEvent | null;
  scene: {
    type: 'upgrade_unlocked' | 'blackout' | 'robot_stuck' | 'blindbox' | 'inventory_alert' | 'resident_mood';
    payload: Record<string, unknown>;
  } | null;
}

type Raw = Record<string, unknown>;

function asObj(v: unknown): Raw | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null;
}

/** Merge any recognised top-level V2 block contained in a payload (works for any event type). */
export function mergeRawBlocks(state: RawV2State, payload: Raw): boolean {
  let touched = false;
  for (const [key, val] of Object.entries(payload)) {
    const target = (V2_RAW_KEYS as readonly string[]).includes(key) ? key : RAW_KEY_ALIASES[key];
    if (!target || val === undefined || val === null) continue;
    if (target === 'world_flags' && asObj(val)) {
      state.world_flags = { ...(state.world_flags || {}), ...(val as Raw) };
    } else {
      state[target] = val;
    }
    touched = true;
  }
  return touched;
}

function safeParse(text: string): Raw | null {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' ? (v as Raw) : null;
  } catch {
    return null;
  }
}

function upsertById(list: Raw[], idKey: string, item: Raw): Raw[] {
  const id = item[idKey];
  const idx = list.findIndex((x) => x[idKey] === id);
  if (idx >= 0) {
    const next = [...list];
    next[idx] = { ...list[idx], ...item };
    return next;
  }
  return [item, ...list];
}

function feedEvent(ev: WsEnvelope, p: Raw, content: string, eventType = 'object', meta?: Raw): RoomEvent {
  return {
    id: `ws-${ev.seq}`,
    room_id: ((p.roomId || p.room_id) as RoomId) || 'kitchen',
    actor_id: ((p.residentId || p.resident_id || p.actor_id) as ResidentId) || 'system',
    event_type: eventType,
    content,
    metadata_json: meta,
    created_at: ev.ts,
  };
}

function applyInventoryDelta(state: RawV2State, ev: WsEnvelope, p: Raw): V2EventEffect {
  const badge = asObj(p.badge) || asObj(p.inventory_badge);
  const rawItem = asObj(p.item) || badge || p;
  // Normalise V2 badge field names (item_name / delta / after_qty / surplus) onto the item shape
  const item: Raw = {
    ...rawItem,
    display_name: rawItem.display_name ?? rawItem.item_name,
    usable_qty: rawItem.usable_qty ?? rawItem.after_qty,
    surplus_after: rawItem.surplus_after ?? rawItem.surplus,
  };
  const key = String(item.item_key || item.itemKey || p.itemKey || '');
  let surplusAfter: number | undefined = typeof item.surplus_after === 'number' ? item.surplus_after : undefined;
  const delta = typeof item.delta_qty === 'number' ? item.delta_qty : typeof item.delta === 'number' ? item.delta : 0;
  const isSteal = Boolean(item.is_steal ?? item.isSteal ?? p.is_steal ?? p.isSteal);
  const summaryPatch = asObj(p.snapshotSummary) || asObj(p.summary);
  if (state.inventory) {
    if (summaryPatch) state.inventory = { ...state.inventory, summary: { ...(asObj(state.inventory.summary) || {}), ...summaryPatch } };
    if (asObj(p.fridge)) state.inventory = { ...state.inventory, fridge: { ...(asObj(state.inventory.fridge) || {}), ...(p.fridge as Raw) } };
  }

  if (key && state.inventory && Array.isArray(state.inventory.items)) {
    const items = state.inventory.items as Raw[];
    const idx = items.findIndex((x) => x.item_key === key);
    if (idx >= 0) {
      const cur = { ...items[idx] };
      const usable = typeof item.usable_qty === 'number' ? item.usable_qty : Number(cur.usable_qty ?? 0) + delta;
      cur.usable_qty = Math.max(0, Math.round(usable * 100) / 100);
      const safety = Number(cur.safety_stock ?? 0);
      cur.surplus = surplusAfter ?? Math.round((Number(cur.usable_qty) - safety) * 10) / 10;
      surplusAfter = Number(cur.surplus);
      if (typeof item.rotten_qty === 'number') cur.rotten_qty = item.rotten_qty;
      if (typeof item.expiring_qty === 'number') cur.expiring_qty = item.expiring_qty;
      if (item.status) cur.status = item.status;
      cur.last_activity = {
        actor_id: p.residentId || p.resident_id || p.actor_id || 'system',
        action: item.action || p.action || (delta < 0 ? 'consume' : 'restock'),
        delta_qty: delta,
        is_steal: isSteal,
        created_at: ev.ts,
      };
      const next = [...items];
      next[idx] = cur;
      state.inventory = { ...state.inventory, items: next };
    }
  }
  if (asObj(p.budget) && state.inventory) state.inventory = { ...state.inventory, budget: p.budget };

  const label = String(item.display_name || key);
  const action = String(item.action || p.action || (delta < 0 ? 'consume' : 'restock'));
  const content =
    typeof p.content === 'string'
      ? p.content
      : `${label} ${delta > 0 ? '+' : ''}${delta}${isSteal ? '（私藏被偷吃）' : ''}`;
  const alert = isSteal || action === 'spoil' || action === 'rot' || action === 'deplete';
  // The live backend reports the same consumption as a room_event (with an inventory_badge): only mock /
  // legacy payloads that carry their own `content` become feed cards here, so the timeline has no duplicates.
  return {
    touched: true,
    feed: typeof p.content !== 'string' ? null : feedEvent(ev, p, content, 'object', {
      itemKey: key,
      delta,
      surplus_after: surplusAfter,
      is_steal: isSteal,
      action,
      after_qty: item.usable_qty,
    }),
    scene: alert ? { type: 'inventory_alert', payload: { itemKey: key, action, isSteal } } : null,
  };
}

/**
 * Applies the 6 V2 WS event families to the raw V2 state. Unknown event types are still scanned for
 * recognised top-level blocks (`inventory`, `world_flags`, ...) so a backend upgrade works without code changes.
 */
export function reduceV2Event(state: RawV2State, ev: WsEnvelope): V2EventEffect {
  const p = (ev.payload || {}) as Raw;
  const type = TYPE_ALIASES[String(ev.type)] || String(ev.type);
  const effect: V2EventEffect = { touched: mergeRawBlocks(state, p), feed: null, scene: null };

  switch (type) {
    case 'room_event': {
      const e = asObj(p.event) || p;
      const meta = asObj(e.metadata) || (typeof e.metadata_json === 'string' ? safeParse(e.metadata_json) : asObj(e.metadata_json));
      if (e.content) {
        effect.feed = {
          // DB primary key from the backend (same as the snapshot row); temp id only as a last resort
          id: ((e.id ?? p.id) as string | number | undefined) ?? `ws-${ev.seq}`,
          room_id: ((e.room_id || e.roomId) as RoomId) || 'living_room',
          actor_id: ((e.actor_id || e.residentId) as ResidentId) || 'system',
          event_type: String(e.event_type || 'object'),
          content: String(e.content),
          metadata_json: meta || undefined,
          created_at: ((e.created_at || p.created_at) as number | string | undefined) || ev.ts,
        };
      }
      const hint = meta?.expression_hint ?? e.expression_hint;
      if (hint === 'shamed' || hint === 'rage') {
        effect.scene = { type: 'resident_mood', payload: { residentId: e.actor_id, mood: hint } };
      } else if (meta?.inventory_badge && asObj(meta.inventory_badge)?.is_steal) {
        effect.scene = { type: 'inventory_alert', payload: { residentId: e.actor_id, isSteal: true } };
      }
      return effect;
    }
    case 'hallway_drop': {
      const prev = state.blindbox || {};
      const batch = asObj(p.batch) || asObj(p.drop) || (p.item_key || p.item_name || p.custom_name ? p : null);
      const batches = Array.isArray(prev.hallway_batches) ? (prev.hallway_batches as Raw[]) : [];
      if (!asObj(p.blindbox)) {
        state.blindbox = {
          ...prev,
          pending_count: typeof p.pending_count === 'number' ? p.pending_count : Number(prev.pending_count ?? 0) + 1,
          hallway_batches: batch ? [batch, ...batches] : batches,
        };
      }
      effect.touched = true;
      effect.scene = { type: 'blindbox', payload: { label: batch?.item_name ?? batch?.custom_name ?? '' } };
      const label = String(batch?.item_name || batch?.custom_name || batch?.display_name || '神秘盲盒');
      effect.feed = feedEvent(ev, { ...p, room_id: 'living_room' }, typeof p.content === 'string' ? p.content : `盲盒空投落在玄关：${label}`, 'object');
      return effect;
    }
    case 'periodic_event': {
      if (asObj(p.next_cycle_events)) {
        state.world_flags = { ...(state.world_flags || {}), next_cycle_events: p.next_cycle_events };
        effect.touched = true;
      }
      const text = String(p.content || p.text || p.label || p.title || '');
      if (text) effect.feed = feedEvent(ev, { ...p, room_id: p.room_id || 'living_room' }, text, 'periodic_event');
      return effect;
    }
    case 'resident_action': {
      const text = String(p.text || p.content || p.action || '');
      if (text) effect.feed = feedEvent(ev, p, text, String(p.event_type || 'action'), asObj(p.metadata) || undefined);
      return effect;
    }
    case 'inventory_delta':
    case 'inventory_update': {
      if (p.item || p.badge || p.inventory_badge || p.item_key || p.itemKey) {
        const res = applyInventoryDelta(state, ev, p);
        return { ...res, touched: true };
      }
      return effect;
    }
    case 'fridge_door': {
      const inv = state.inventory || {};
      const logs = Array.isArray(inv.door_logs) ? (inv.door_logs as Raw[]) : [];
      const log = asObj(p.log) || p;
      state.inventory = {
        ...inv,
        door_logs: [
          {
            id: log.id ?? `ws-${ev.seq}`,
            actor_id: log.residentId || log.actor_id,
            actor_name: log.actor_name,
            action: log.action || 'open',
            item_key: log.item_key,
            item_name: log.item_name,
            is_steal: log.is_steal,
            note: log.note,
            created_at: log.created_at ?? ev.ts,
          },
          ...logs,
        ].slice(0, 40),
      };
      effect.touched = true;
      return effect;
    }
    case 'blackout': {
      const src = asObj(p.blackout) || p;
      const active = Boolean(src.active ?? src.is_blackout ?? true);
      const until = Number(src.until ?? src.blackout_until ?? 0);
      state.world_flags = { ...(state.world_flags || {}), is_blackout: active, blackout_until: active ? until : 0 };
      state.blackout = { active, until: active ? until : 0 };
      effect.touched = true;
      effect.scene = { type: 'blackout', payload: { active } };
      effect.feed = feedEvent(ev, { ...p, room_id: 'living_room' }, active ? '全屋跳闸停电了！只剩 QQ 手机亮着' : '来电了，全屋恢复供电', 'blackout');
      return effect;
    }
    case 'clutter_update': {
      const room = String(p.roomId || p.room_id || '');
      if (room && typeof p.level === 'number') {
        const flags = state.world_flags || {};
        state.world_flags = { ...flags, clutter_levels: { ...(asObj(flags.clutter_levels) || {}), [room]: p.level } };
        effect.touched = true;
      }
      if (p.robot_stuck !== undefined) {
        state.world_flags = { ...(state.world_flags || {}), robot_stuck: Boolean(p.robot_stuck) };
        effect.touched = true;
        if (p.robot_stuck) effect.scene = { type: 'robot_stuck', payload: {} };
      }
      return effect;
    }
    case 'world_flags':
      // Either { world_flags: {...} } (merged above) or { flags: {...} }
      if (asObj(p.flags)) state.world_flags = { ...(state.world_flags || {}), ...(p.flags as Raw) };
      effect.touched = true;
      return effect;
    case 'ledger_entry': {
      const ledger = { external_income: [], internal_transfers: [], ...(state.economy_ledger || {}) } as Raw;
      const entry = asObj(p.entry) || p;
      const listKey = String(entry.kind || entry.track) === 'external' ? 'external_income' : 'internal_transfers';
      ledger[listKey] = [{ ...entry, id: entry.id ?? `ws-${ev.seq}`, created_at: entry.created_at ?? ev.ts }, ...((ledger[listKey] as Raw[]) || [])].slice(0, 60);
      state.economy_ledger = ledger;
      effect.touched = true;
      return effect;
    }
    case 'iou_update': {
      const iou = asObj(p.iou) || p;
      const ledger = { ...(state.economy_ledger || {}) } as Raw;
      ledger.ious = upsertById(Array.isArray(ledger.ious) ? (ledger.ious as Raw[]) : [], 'id', iou);
      state.economy_ledger = ledger;
      effect.touched = true;
      return effect;
    }
    case 'crowdfund_update':
    case 'upgrade_unlocked': {
      const up = asObj(p.upgrade) || p;
      const id = String(up.upgrade_id || up.upgradeId || up.id || String(up.anchorKey || up.anchor_key || '').replace(/^UPGRADE_/, '') || '');
      if (id) {
        const list = Array.isArray(state.upgrades) ? state.upgrades : [];
        const patch: Raw = { ...up, upgrade_id: id };
        if (type === 'upgrade_unlocked') {
          patch.status = 'unlocked';
          patch.unlocked_at = up.unlocked_at ?? ev.ts;
        }
        state.upgrades = upsertById(list, 'upgrade_id', patch);
        effect.touched = true;
        if (type === 'upgrade_unlocked') {
          const name = String(up.name || list.find((u) => u.upgrade_id === id)?.name || id);
          effect.scene = { type: 'upgrade_unlocked', payload: { upgradeId: id } };
          effect.feed = feedEvent(ev, { ...p, room_id: up.room_id || 'living_room' }, `众筹达成！解锁「${name}」`, 'upgrade');
        }
      }
      return effect;
    }
    case 'wall_pin': {
      const pin = asObj(p.pin) || p;
      const list = Array.isArray(state.wall_pins) ? state.wall_pins : [];
      if (p.removed && pin.pin_id) {
        state.wall_pins = list.filter((x) => x.pin_id !== pin.pin_id);
      } else if (pin.pin_id || pin.title || pin.content) {
        state.wall_pins = upsertById(list, 'pin_id', { ...pin, pin_id: pin.pin_id ?? `ws-${ev.seq}`, created_at: pin.created_at ?? ev.ts });
      }
      effect.touched = true;
      return effect;
    }
    case 'daily_score': {
      const ds = { ...(state.daily_scores || {}) } as Raw;
      if (asObj(p.today)) ds.today = p.today;
      if (asObj(p.today_preview)) ds.today_preview = p.today_preview;
      if (Array.isArray(p.history)) ds.history = p.history;
      const settled = asObj(p.settled) || asObj(p.score);
      if (settled && !Array.isArray(p.history)) {
        const hist = Array.isArray(ds.history) ? [...(ds.history as Raw[])] : [];
        hist.push({ day: settled.day, house_score: settled.house_score, house_grade: settled.house_grade });
        ds.history = hist.slice(-14);
      }
      state.daily_scores = ds;
      effect.touched = true;
      return effect;
    }
    default:
      return effect;
  }
}
