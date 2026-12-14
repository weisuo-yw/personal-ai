import { reactive } from 'vue';
import type { ResidentId, RoomEvent, RoomId } from '@/api/types';
import type { InventoryItemV2 } from '@/api/v2-types';
import { portraitUrlFor } from '@/utils/asset-url';
import { formatSigned } from '@/utils/surplus';

export interface ResidentMeta {
  name: string;
  accent: string;
  portraitUrl: string;
  isVariantB: boolean;
}

export type ActorId = ResidentId | 'system' | 'landlord';

export const RESIDENT_META: Record<ActorId, ResidentMeta> = {
  'claude-a': {
    name: '克劳德A',
    accent: '#e8834a',
    portraitUrl: portraitUrlFor('claude-a'),
    isVariantB: false,
  },
  'claude-b': {
    name: '克劳德B',
    accent: '#7c6ee6',
    portraitUrl: portraitUrlFor('claude-b'),
    isVariantB: true,
  },
  'gemini-c': {
    name: '双子C',
    accent: '#4c9aff',
    portraitUrl: portraitUrlFor('gemini-c'),
    isVariantB: false,
  },
  'deepseek-d': {
    name: '深寻D',
    accent: '#36c2a8',
    portraitUrl: portraitUrlFor('deepseek-d'),
    isVariantB: false,
  },
  system: {
    name: '系统',
    accent: '#64748b',
    portraitUrl: '',
    isVariantB: false,
  },
  landlord: {
    name: '房东',
    accent: '#8d6e53',
    portraitUrl: '',
    isVariantB: false,
  },
};

/**
 * 房间显示名。卧室名跟着房主当前的名字走（居民会自己在门牌上改名：克劳德A → 知橘），
 * 所以是响应式的：store 拿到居民名单后调 syncBedroomNames，模板 / computed 里的引用会自动更新。
 */
export const ROOM_NAME_MAP: Record<RoomId, string> = reactive({
  living_room: '客厅',
  kitchen: '厨房',
  study: '书房',
  balcony: '阳台',
  bedroom_claude_a: '克劳德A的卧室',
  bedroom_claude_b: '克劳德B的卧室',
  bedroom_gemini_c: '双子C的卧室',
  bedroom_deepseek_d: '深寻D的卧室',
  rooftop_terrace: '天台',
});

export const bedroomIdOf = (residentId: string): string => `bedroom_${residentId.replace(/-/g, '_')}`;

/** 按居民当前名字刷新卧室名（与后端 world_spaces 的「知橘的卧室」一致）。只改已知的卧室，空名字忽略。 */
export function syncBedroomNames(residents: ReadonlyArray<{ resident_id: string; name?: string | null }>): void {
  const map = ROOM_NAME_MAP as Record<string, string>;
  for (const r of residents) {
    const id = bedroomIdOf(String(r.resident_id || ''));
    const name = String(r.name || '').trim();
    if (name && id in map && map[id] !== `${name}的卧室`) map[id] = `${name}的卧室`;
  }
}

const TEXT_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bshared_qq_phone\b/g, '共用 QQ 手机'],
  [/\bstudy_tieba_pc\b/g, '书房贴吧电脑'],
  [/\bsofa_douyin_pad\b/g, '客厅抖音平板'],
  [/\bcoffee_beans\b/g, '咖啡豆'],
  [/\binstant_noodles\b/g, '泡面'],
  [/\bnoodles\b/g, '挂面'],
  [/\brice\b/g, '大米'],
  [/\bsnacks\b/g, '零食'],
  [/\bdish_soap\b/g, '洗洁精'],
  [/\bclaude-a\b/g, '克劳德A'],
  [/\bclaude-b\b/g, '克劳德B'],
  [/\bgemini-c\b/g, '双子C'],
  [/\bdeepseek-d\b/g, '深寻D'],
];

export const ITEM_LABEL_MAP: Record<string, string> = {
  coffee_beans: '咖啡豆',
  noodles: '挂面',
  instant_noodles: '泡面',
  rice: '大米',
  eggs: '鸡蛋',
  milk: '鲜奶',
  greens: '青菜',
  fresh_meat: '鲜肉',
  snacks: '零食',
  dish_soap: '洗洁精',
  shared_fund: '合租公用金',
};

export type EventKind = 'speak' | 'move' | 'object' | 'snatch' | 'chore' | 'ambient' | 'other';

export interface FormattedRoomEvent {
  id: string | number;
  kind: EventKind;
  typeLabel: string;
  actorId: ActorId;
  actorName: string;
  actorAccent: string;
  actorPortraitUrl: string;
  isVariantB: boolean;
  targetId: ResidentId | null;
  targetName: string | null;
  roomId: RoomId;
  roomName: string;
  content: string;
  timeText: string;
  timestampMs: number;
}

function parseMetadata(raw: RoomEvent['metadata_json']): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return raw;
}

export function formatBeijingTime(createdAt: number | string): { text: string; ms: number } {
  const ms = typeof createdAt === 'number' ? createdAt : Date.parse(String(createdAt));
  if (!Number.isFinite(ms) || ms <= 0) {
    return { text: '--:--:--', ms: 0 };
  }
  const utcMs = ms + new Date(ms).getTimezoneOffset() * 60_000;
  const bj = new Date(utcMs + 8 * 3600_000);
  const hh = String(bj.getHours()).padStart(2, '0');
  const mm = String(bj.getMinutes()).padStart(2, '0');
  const ss = String(bj.getSeconds()).padStart(2, '0');
  return { text: `${hh}:${mm}:${ss}`, ms };
}

export function prettifyEventContent(text: string): string {
  let out = text || '';
  for (const [pattern, replacement] of TEXT_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function classifyEventType(eventType: string): { kind: EventKind; label: string } {
  const t = (eventType || '').toLowerCase();
  if (t === 'speak' || t === 'resident_speak') return { kind: 'speak', label: '对话' };
  if (t === 'move' || t === 'resident_move') return { kind: 'move', label: '移动' };
  if (t === 'object') return { kind: 'object', label: '物品' };
  // v2.7 导演环境叙事（actor_id = 'director'）：旁白，不是居民发言
  if (t === 'ambient') return { kind: 'ambient', label: '旁白' };
  if (t === 'snatch_event' || t === 'snatch') return { kind: 'snatch', label: '抢号' };
  if (t === 'chore') return { kind: 'chore', label: '打扫' };
  if (t === 'upgrade') return { kind: 'object', label: '升级' };
  if (t === 'blackout') return { kind: 'other', label: '停电' };
  if (t === 'action' || t === 'resident_action') return { kind: 'other', label: '行动' };
  if (t === 'thought' || t === 'resident_thought') return { kind: 'other', label: '心声' };
  if (t === 'dm') return { kind: 'other', label: '私信' };
  // 房东在居民抽屉里和她私聊（content 是摘要，不是逐字对话）
  if (t === 'landlord_chat') return { kind: 'other', label: '私聊' };
  if (t === 'periodic' || t === 'periodic_event') return { kind: 'other', label: '周期' };
  return { kind: 'other', label: eventType || '事件' };
}

/** Sub-label for `object` events by metadata.kind (shop / decorations / outings / sessions). */
export function objectKindLabel(kind: string): string | null {
  const k = kind.toLowerCase();
  if (/outing/.test(k)) return '外出';
  if (/session|activity/.test(k)) return '活动';
  if (/gacha|capsule|claw/.test(k)) return '扭蛋';
  if (/gift/.test(k)) return '礼物';
  if (/shop|purchase|buy/.test(k)) return '购物';
  if (/decor|place|refill|discard/.test(k)) return '摆件';
  return null;
}

export function formatRoomEvent(ev: RoomEvent): FormattedRoomEvent {
  const meta = parseMetadata(ev.metadata_json);
  const actorId = (ev.actor_id in RESIDENT_META ? ev.actor_id : 'system') as ActorId;
  const actorMeta = RESIDENT_META[actorId];

  const rawTarget = typeof meta.targetId === 'string' ? (meta.targetId as ResidentId) : null;
  const targetId = rawTarget && rawTarget in RESIDENT_META ? rawTarget : null;
  const targetName = targetId ? RESIDENT_META[targetId].name : null;

  const classified = classifyEventType(ev.event_type);
  const { kind } = classified;
  const label = kind === 'object' && typeof meta.kind === 'string' ? objectKindLabel(meta.kind) || classified.label : classified.label;
  const { text: timeText, ms: timestampMs } = formatBeijingTime(ev.created_at);

  let content = prettifyEventContent(ev.content);
  if (kind === 'speak' && content.startsWith(`${actorMeta.name}: `)) {
    content = content.slice(`${actorMeta.name}: `.length);
  }

  return {
    id: ev.id,
    kind,
    typeLabel: label,
    actorId,
    actorName: actorMeta.name,
    actorAccent: actorMeta.accent,
    actorPortraitUrl: actorMeta.portraitUrl,
    isVariantB: actorMeta.isVariantB,
    targetId,
    targetName,
    roomId: ev.room_id,
    roomName: ROOM_NAME_MAP[ev.room_id] || ev.room_id,
    content,
    timeText,
    timestampMs,
  };
}

// ------------------------------------------------------------------ V2: item change chips

export type ItemAlert = 'steal' | 'depleted' | 'spoiled';

export interface ItemChangeInfo {
  itemKey: string;
  label: string;
  /** signed quantity change, null when unknown */
  delta: number | null;
  /** surplus after the change (negative = shortfall), null when unknown */
  surplus: number | null;
  /** red left bar: private stash stolen, stock depleted or food spoiled */
  alert: ItemAlert | null;
  /** "大米 -1.5" */
  changeChip: string;
  /** "盈余 +0.5" / "缺口 -1" */
  surplusChip: string | null;
}

const POSITIVE_ACTIONS = /^(restock|buy|purchase|shop_purchase|blindbox|refill|gift|add)$/i;
const CONSUME_RE = /(?:消耗|取用|吃掉?|喝掉?|用掉?)了?\s*(\d+(?:\.\d+)?)\s*([^\s\d]{0,2})\s*([a-z_]+)/i;

export type ItemLookup = (
  itemKey: string,
) => Pick<InventoryItemV2, 'display_name' | 'surplus' | 'usable_qty'> | undefined;

/**
 * Item / inventory events -> change + surplus chips and the red alert bar.
 * Works with V2 metadata ({itemKey, delta, surplus_after, is_steal, action}) and the live V1 shape
 * ("双子C 消耗了 1份 noodles" + {itemKey, qty}); surplus falls back to the current inventory line.
 */
export function deriveItemChange(ev: RoomEvent, lookup?: ItemLookup): ItemChangeInfo | null {
  const outer = parseMetadata(
    ev.metadata_json ?? (ev as unknown as { metadata?: RoomEvent['metadata_json'] }).metadata,
  );
  // V2 backend attaches a ready-made badge: { item_key, item_name, delta, after_qty, unit, surplus, status, is_steal }
  const badge =
    outer.inventory_badge && typeof outer.inventory_badge === 'object'
      ? (outer.inventory_badge as Record<string, unknown>)
      : null;
  const meta: Record<string, unknown> = badge
    ? {
        ...outer,
        itemKey: badge.item_key ?? outer.itemKey,
        delta: typeof badge.delta === 'number' ? badge.delta : outer.delta,
        surplus_after: typeof badge.surplus === 'number' ? badge.surplus : outer.surplus_after,
        after_qty: typeof badge.after_qty === 'number' ? badge.after_qty : outer.after_qty,
        is_steal: badge.is_steal ?? outer.is_steal ?? outer.isSteal,
        action: outer.action ?? (badge.status === 'rotten' ? 'spoil' : undefined),
        badgeName: badge.item_name,
      }
    : { ...outer, is_steal: outer.is_steal ?? outer.isSteal };
  const content = ev.content || '';
  let itemKey = String(meta.itemKey ?? meta.item_key ?? '');
  let parsedQty: number | null = null;
  if (!itemKey) {
    const m = CONSUME_RE.exec(content);
    if (!m) return null;
    itemKey = m[3];
    parsedQty = Number(m[1]);
  }
  if (!itemKey || meta.deviceId) return null;

  const action = String(meta.action ?? '').toLowerCase();
  let delta: number | null = null;
  if (typeof meta.delta === 'number') delta = meta.delta;
  else if (typeof meta.delta_qty === 'number') delta = meta.delta_qty;
  else {
    const qty = typeof meta.qty === 'number' ? meta.qty : parsedQty;
    if (qty !== null && Number.isFinite(qty)) delta = POSITIVE_ACTIONS.test(action) ? Math.abs(qty) : -Math.abs(qty);
  }

  const item = lookup?.(itemKey);
  const surplus =
    typeof meta.surplus_after === 'number'
      ? meta.surplus_after
      : item && Number.isFinite(item.surplus)
        ? item.surplus
        : null;
  const label =
    (typeof meta.badgeName === 'string' && meta.badgeName) || item?.display_name || ITEM_LABEL_MAP[itemKey] || itemKey;

  const afterQty =
    typeof meta.after_qty === 'number' ? meta.after_qty : typeof meta.after_item_qty === 'number' ? meta.after_item_qty : null;
  let alert: ItemAlert | null = null;
  if (meta.is_steal === true || meta.is_steal === 1 || /偷吃|steal/i.test(content)) alert = 'steal';
  else if (/^(spoil|rot|expire|rotten)$/.test(action) || /变质|过期|腐烂|发霉/.test(content)) alert = 'spoiled';
  else if (action === 'deplete' || afterQty === 0 || /耗尽|用完|吃完了最后|见底/.test(content)) alert = 'depleted';

  return {
    itemKey,
    label,
    delta,
    surplus,
    alert,
    changeChip: delta === null ? label : `${label} ${formatSigned(delta)}`,
    surplusChip: surplus === null ? null : surplus < 0 ? `缺口 ${formatSigned(surplus)}` : `盈余 ${formatSigned(surplus)}`,
  };
}

export const ITEM_ALERT_LABEL: Record<ItemAlert, string> = {
  steal: '私藏被偷吃',
  depleted: '库存耗尽',
  spoiled: '食材变质',
};
