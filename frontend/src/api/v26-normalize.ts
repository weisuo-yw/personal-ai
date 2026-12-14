import type { InventoryItemV2 } from './v2-types';
import type { GroceryBadge, ShopBuyBody, ShopBuyResult, ShopItemView, ShopShelfChip } from './v26-types';
import { normalizeFlashSale } from './v27-normalize';

/**
 * v2.6 纯函数：货架 / 商品规整、搜索筛选、购买文案、失败原因中文、物品库「仅看在库/异常」。
 * 任何字段缺失或为 null 都静默降级，不抛异常。
 */

type Raw = Record<string, unknown>;

export const GROCERY_MAX_QTY_DEFAULT = 10;

/** 6 个货架的兜底中文名（后端 `shelves[].label` 优先） */
export const SHELF_LABELS: Record<string, string> = {
  decor_personal: '个人摆件',
  decor_shared: '公区摆件',
  gift_treat: '礼盒请客',
  consumable_fun: '趣味消耗',
  grocery_fridge: '超市·冰箱生鲜',
  grocery_pantry: '超市·粮仓日用',
};

/** 16 种可染色模型白名单（与 3D 目录一一对应；选模型只看 template_key） */
export const DYEABLE_TEMPLATES: ReadonlySet<string> = new Set([
  'ceramic_mug',
  'clay_vase',
  'knit_cushion',
  'wood_frame',
  'plush_doll',
  'scented_candle',
  'board_game_box',
  'balcony_camping_chair',
  'mini_turntable',
  'aroma_diffuser',
  'mini_cactus',
  'gacha_desk_cat',
  'gacha_mini_robot',
  'gacha_star_lamp',
  'gacha_pocket_cactus',
  'claw_plush_toy',
]);

function isObj(v: unknown): v is Raw {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function finite(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function safeHex(v: unknown): string | null {
  return typeof v === 'string' && HEX_RE.test(v.trim()) ? v.trim() : null;
}

export function isGroceryShelf(shelf: unknown): boolean {
  return typeof shelf === 'string' && shelf.startsWith('grocery_');
}

// ---------------------------------------------------------------- shelves

/** 后端无 `shelves`（旧后端）时返回 null：面板退化为原单列表，不显示货架 Chips。 */
export function normalizeShelves(shop: unknown): ShopShelfChip[] | null {
  if (!isObj(shop) || !Array.isArray(shop.shelves)) return null;
  const out: ShopShelfChip[] = [];
  for (const s of shop.shelves) {
    if (!isObj(s) || typeof s.id !== 'string' || !s.id) continue;
    out.push({
      id: s.id,
      label: typeof s.label === 'string' && s.label ? s.label : SHELF_LABELS[s.id] || s.id,
      count: Math.max(0, finite(s.count) ?? 0),
    });
  }
  return out.length ? out : null;
}

export function groceryMaxQty(shop: unknown): number {
  const n = isObj(shop) ? finite(shop.grocery_max_qty) : null;
  return n !== null && n >= 1 ? Math.floor(n) : GROCERY_MAX_QTY_DEFAULT;
}

// ---------------------------------------------------------------- catalog

export function normalizeShopItem(raw: unknown): ShopItemView | null {
  if (!isObj(raw)) return null;
  const key = typeof raw.item_key === 'string' ? raw.item_key : '';
  if (!key) return null;
  const shelf = typeof raw.shelf === 'string' ? raw.shelf : '';
  const price = finite(raw.price) ?? 0;
  const today = finite(raw.today_price) ?? price;
  const life = raw.shelf_life_hours;
  return {
    item_key: key,
    name: typeof raw.name === 'string' && raw.name ? raw.name : key,
    shelf,
    price,
    today_price: today,
    on_sale: raw.on_sale === true || (raw.on_sale === undefined && today < price),
    template_key: typeof raw.template_key === 'string' && raw.template_key ? raw.template_key : null,
    custom_color: safeHex(raw.custom_color),
    slot_type: typeof raw.slot_type === 'string' ? raw.slot_type : null,
    allowed_rooms: Array.isArray(raw.allowed_rooms) ? raw.allowed_rooms.filter((r): r is string => typeof r === 'string') : [],
    grocery: isGroceryShelf(shelf),
    category: typeof raw.category === 'string' ? raw.category : null,
    default_zone: typeof raw.default_zone === 'string' ? raw.default_zone : null,
    unit: typeof raw.unit === 'string' ? raw.unit : '份',
    shelf_life_hours: life === null ? null : finite(life) ?? undefined,
    fridge_slots: finite(raw.fridge_slots),
    stock_qty: finite(raw.stock_qty),
    flash_sale: normalizeFlashSale(raw.flash_sale),
  };
}

export function normalizeShopItems(catalog: unknown): ShopItemView[] {
  if (!Array.isArray(catalog)) return [];
  const out: ShopItemView[] = [];
  for (const c of catalog) {
    const v = normalizeShopItem(c);
    if (v) out.push(v);
  }
  return out;
}

/** 货架筛选 + 搜索（同时匹配 item_key 与 name，不区分大小写）。shelf = 'all' 或空 = 全部。 */
export function filterShopItems(items: ShopItemView[], shelf: string, query: string): ShopItemView[] {
  const q = query.trim().toLowerCase();
  return items.filter((i) => {
    if (shelf && shelf !== 'all' && i.shelf !== shelf) return false;
    if (!q) return true;
    return i.item_key.toLowerCase().includes(q) || i.name.toLowerCase().includes(q);
  });
}

/** 「全部」Chip 的角标：目录件数优先，其次各货架合计 */
export function shelfTotal(items: ShopItemView[], shelves: ShopShelfChip[] | null): number {
  if (items.length) return items.length;
  return (shelves || []).reduce((n, s) => n + s.count, 0);
}

// ---------------------------------------------------------------- qty / failure copy

export function clampQty(raw: unknown, max = GROCERY_MAX_QTY_DEFAULT): number {
  const n = finite(raw);
  if (n === null) return 1;
  return Math.min(max, Math.max(1, Math.floor(n)));
}

const REASON_TEXT: Record<string, string> = {
  invalid_qty: '数量不合法，一次最多 10 份（至少 1 份）',
  insufficient_wallet: '居民钱包余额不足',
  insufficient_shared_fund: '公用基金余额不足',
  fund_reserve_low: '公用金需给周日预留留出 ¥30，这笔不能动公用金',
  resident_buys_for_self: '居民只能给自己买，不能替别人买',
  landlord_needs_recipient: '房东赞助个人物品需要指定送给哪位居民（只有公区摆件可以不指定）',
  personal_requires_wallet: '个人物品不能动用公用基金：请选房东赞助（送给某位居民）或居民钱包',
  shared_requires_fund: '公区摆件要用房东赞助或公用基金购买，居民钱包买不了',
  unknown_item: '商店里没有这件商品（目录可能已更新，请刷新）',
  unknown_resident: '找不到这位居民',
  slot_occupied: '这个槽位已经有摆件了',
  slot_taken: '这个槽位已经有摆件了',
  invalid_slot: '这个槽位不适合这件摆件',
  invalid_room: '这件摆件不能放在这个房间',
  room_not_allowed: '这件摆件不能放在这个房间',
  not_placeable: '这件商品不可摆放',
  unauthorized: '需要房东口令才能购买',
  read_only: '当前为只读分享模式',
};

export function shopFailureText(reason: unknown, status?: number): string {
  const key = typeof reason === 'string' ? reason : '';
  if (key && REASON_TEXT[key]) return REASON_TEXT[key];
  if (status === 401 || status === 403) return REASON_TEXT.unauthorized;
  if (status === 404) return '后端还没有商店购买接口（可能尚未更新）';
  if (status && status >= 500) return '后端出错了，请稍后再试';
  return key ? `购买失败（${key}）` : '购买失败';
}

// ---------------------------------------------------------------- buy result

const ZONE_LABEL: Record<string, string> = {
  fridge: '冰箱',
  pantry: '储物柜',
  living_room: '客厅',
  private: '私藏柜',
  hallway: '玄关',
};

export function zoneLabel(zone: string | null | undefined): string {
  return (zone && ZONE_LABEL[zone]) || zone || '';
}

export function normalizeBuyResult(raw: unknown): ShopBuyResult {
  const r: Raw = isObj(raw) ? raw : {};
  const badge = isObj(r.badge) ? (r.badge as GroceryBadge) : null;
  const decorId = r.decorId ?? r.decor_id ?? null;
  return {
    ok: r.ok === true,
    reason: typeof r.reason === 'string' ? r.reason : null,
    grocery: r.grocery === true,
    itemKey: typeof r.itemKey === 'string' ? r.itemKey : typeof r.item_key === 'string' ? r.item_key : '',
    name: typeof r.name === 'string' ? r.name : '',
    qty: finite(r.qty) ?? 1,
    unit: typeof r.unit === 'string' ? r.unit : '',
    unitPrice: finite(r.unitPrice),
    price: finite(r.price),
    listPrice: finite(r.listPrice),
    onSale: r.onSale === true,
    source: typeof r.source === 'string' ? r.source : null,
    ownerId: typeof r.ownerId === 'string' ? r.ownerId : null,
    zone: typeof r.zone === 'string' ? r.zone : null,
    divertedToHallway: r.divertedToHallway === true,
    merged: r.merged === true,
    badge,
    decorId: typeof decorId === 'string' || typeof decorId === 'number' ? decorId : null,
    placed: r.placed === true,
    refilled: r.refilled === true,
    consumed: r.consumed === true,
    effect: typeof r.effect === 'string' ? r.effect : null,
  };
}

function fmtMoney(n: number | null): string {
  return n === null ? '' : `¥${Number.isInteger(n) ? n : n.toFixed(1)}`;
}

const EFFECT_TEXT: Record<string, string> = {
  plant_boost: '植物长势变好了',
  photo: '拍立得照片洗出来了',
  party: '小小派对开始了',
};

/**
 * 购买成功提示。超市：「已买入 2盒「草莓」¥36 → 冰箱（公用）」，冰箱满格时写「冰箱满格，暂放玄关」。
 * @param ownerName 归属显示名（'shared' → 公用）
 */
export function describeBuyResult(res: ShopBuyResult, ownerName: (id: string) => string): string {
  const label = res.name || res.itemKey || '商品';
  if (res.grocery) {
    const owner = res.ownerId ? `（${res.ownerId === 'shared' ? '公用' : ownerName(res.ownerId)}）` : '';
    const where = res.divertedToHallway ? '冰箱满格，暂放玄关' : zoneLabel(res.zone) || '库存';
    const money = fmtMoney(res.price);
    return `已买入 ${res.qty}${res.unit}「${label}」${money} → ${where}${owner}${res.merged ? ' · 并入同日批次' : ''}`;
  }
  const money = fmtMoney(res.price);
  if (res.refilled) return `已给「${label}」加满${money ? `（${money}）` : ''}`;
  if (res.consumed) return `已使用「${label}」：${(res.effect && EFFECT_TEXT[res.effect]) || '立即生效'}${money ? `（${money}）` : ''}`;
  return `已购入「${label}」${money}${res.placed ? '，并摆进了房间' : '（在背包里等待摆放）'}`;
}

/** 超市商品选中后的提示行：入库分区 · 保质期 · 每份占格 · 家里现有 */
export function groceryHintParts(item: ShopItemView, homeQty: number | null): string[] {
  const parts: string[] = [];
  const zone = zoneLabel(item.default_zone);
  parts.push(`入库：${zone || '待分区'}`);
  if (item.shelf_life_hours === null) parts.push('保质期：不过期');
  else if (typeof item.shelf_life_hours === 'number') {
    const h = item.shelf_life_hours;
    parts.push(`保质期：${h >= 48 && h % 24 === 0 ? `${h / 24} 天` : `${h} 小时`}`);
  }
  if (item.default_zone === 'fridge' || (item.fridge_slots ?? 0) > 0) {
    parts.push(`每份占 ${item.fridge_slots ?? 0} 格${item.default_zone === 'fridge' ? '（冰箱满格自动暂放玄关）' : ''}`);
  }
  const have = homeQty ?? item.stock_qty;
  if (have !== null && have !== undefined) parts.push(`家里现有 ${have}${item.unit}`);
  return parts;
}

export type ShopPayer = 'landlord' | 'shared_fund' | 'wallet';

/**
 * 每类商品后端真正接受的付款方式（shop.mjs buyShopItem）：
 * - 超市：三种都行；
 * - 公区摆件 decor_shared：归属固定为 shared，房东赞助或动用公用基金（居民钱包会被拒 shared_requires_fund）；
 * - 其余个人物品：房东赞助（必须指定送给谁）或居民钱包；公用基金会被后端忽略成免费赞助，所以不提供。
 */
export function allowedPayers(item: Pick<ShopItemView, 'grocery' | 'shelf'>): ShopPayer[] {
  if (item.grocery) return ['landlord', 'shared_fund', 'wallet'];
  if (item.shelf === 'decor_shared') return ['landlord', 'shared_fund'];
  return ['landlord', 'wallet'];
}

/** 买这件东西必须先选一位居民吗（与后端 landlord_needs_recipient / 钱包买家一致） */
export function buyNeedsResident(item: Pick<ShopItemView, 'grocery' | 'shelf'>, payer: ShopPayer, share: boolean): boolean {
  if (payer === 'wallet') return true;
  if (payer !== 'landlord') return false;
  if (item.grocery) return !share;
  return item.shelf !== 'decor_shared';
}

/** 请求体：只带有值的字段，不传 qty/share 时与 v2.4 行为完全一致 */
export function buildBuyBody(input: {
  item: ShopItemView;
  qty?: number;
  share?: boolean;
  payer: 'landlord' | 'shared_fund' | 'wallet';
  residentId?: string;
  roomId?: string;
  slotKey?: string;
  maxQty?: number;
}): ShopBuyBody {
  const { item, payer } = input;
  const body: ShopBuyBody = { itemKey: item.item_key };
  if (item.grocery) {
    body.qty = clampQty(input.qty, input.maxQty);
    if (payer === 'wallet') {
      if (input.residentId) body.buyerId = input.residentId;
      if (input.share) body.share = true;
    } else if (payer === 'shared_fund') {
      body.useSharedFund = true;
    } else if (!input.share && input.residentId) {
      // 房东赞助 + 指定居民 = 该居民私藏；不指定 = 公用，不扣钱
      body.forResidentId = input.residentId;
    }
    return body;
  }
  if (item.shelf === 'decor_shared') {
    // 公区摆件归属固定为 shared：不带收件人；居民钱包买不了公区摆件
    if (payer === 'shared_fund') body.useSharedFund = true;
  } else if (payer === 'wallet') {
    if (input.residentId) body.buyerId = input.residentId;
  } else if (input.residentId) {
    // 个人物品：房东赞助送给某位居民（后端对个人物品忽略 useSharedFund，所以不发）
    body.forResidentId = input.residentId;
  }
  if (input.roomId && input.slotKey) {
    body.roomId = input.roomId;
    body.slotKey = input.slotKey;
  }
  return body;
}

// ---------------------------------------------------------------- inventory (L4)

export const INVENTORY_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: 'staple_fresh', label: '口粮生鲜' },
  { id: 'snack_boost', label: '提神零食' },
  { id: 'household_supply', label: '日用耗材' },
  { id: 'durable_box', label: '盲盒耐用' },
];

/**
 * 「仅看在库/异常」：usable_qty > 0 || rotten_qty > 0 || status !== 'abundant' || safety_stock > 0。
 * 新增的 94 种 safety_stock = 0，库存 0 时 status 仍是 abundant，不是异常；
 * 旧后端无 status 时本地推导出的 'empty' 且无安全线同样不算异常。
 */
export function isInventoryHighlight(i: Pick<InventoryItemV2, 'usable_qty' | 'rotten_qty' | 'safety_stock' | 'level' | 'expiring_qty'>): boolean {
  if (i.usable_qty > 0 || i.rotten_qty > 0 || i.expiring_qty > 0 || i.safety_stock > 0) return true;
  return i.level !== 'abundant' && i.level !== 'empty';
}

export function filterInventory(
  items: InventoryItemV2[],
  opts: { query: string; category: string; onlyActive: boolean },
): InventoryItemV2[] {
  const q = opts.query.trim().toLowerCase();
  return items.filter((i) => {
    if (opts.category && opts.category !== 'all' && i.category !== opts.category) return false;
    if (opts.onlyActive && !isInventoryHighlight(i)) return false;
    if (!q) return true;
    return i.item_key.toLowerCase().includes(q) || i.display_name.toLowerCase().includes(q);
  });
}

/** 该物品是否能在商店超市货架补货（返回商店条目；没有则 null） */
export function restockEntry(itemKey: string, shop: ShopItemView[] | Map<string, ShopItemView>): ShopItemView | null {
  const hit = shop instanceof Map ? shop.get(itemKey) : shop.find((s) => s.item_key === itemKey);
  return hit && hit.grocery ? hit : null;
}

export function groceryIndex(items: ShopItemView[]): Map<string, ShopItemView> {
  const m = new Map<string, ShopItemView>();
  for (const i of items) if (i.grocery) m.set(i.item_key, i);
  return m;
}
