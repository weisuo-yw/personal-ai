import type { ShopFlashSale } from './v27-types';
/**
 * v2.6 增量契约（商店 197 件 / 物品库 115 种）。所有新增字段允许缺失或为 null，缺失时降级。
 * 不新增任何 slot_key / 房间 / slot_type。
 */

export type ShopShelfId =
  | 'decor_personal'
  | 'decor_shared'
  | 'gift_treat'
  | 'consumable_fun'
  | 'grocery_fridge'
  | 'grocery_pantry';

/** `shop.shelves[]`：固定 6 项，含件数，直接做 Chips 角标 */
export interface ShopShelfChip {
  id: string;
  label: string;
  count: number;
}

/** 面板里用的统一条目（摆件 / 礼盒 / 消耗品 / 超市商品） */
export interface ShopItemView {
  item_key: string;
  name: string;
  shelf: string;
  price: number;
  today_price: number;
  on_sale: boolean;
  template_key: string | null;
  custom_color: string | null;
  slot_type: string | null;
  allowed_rooms: string[];
  /** 超市货架：不可摆放，anchor_key 无意义 */
  grocery: boolean;
  category: string | null;
  default_zone: string | null;
  unit: string;
  /** null = 不过期；undefined = 后端没给 */
  shelf_life_hours: number | null | undefined;
  fridge_slots: number | null;
  stock_qty: number | null;
  /** v2.7 导演限时折扣（同一时间最多 1 件）：today_price 已是折后价；null = 没有 */
  flash_sale: ShopFlashSale | null;
}

export type GroceryZone = 'fridge' | 'pantry' | 'living_room' | 'private' | 'hallway';

/** `room_event.metadata.inventory_badge` 同构 */
export interface GroceryBadge {
  item_key?: string;
  item_name?: string;
  delta?: number;
  after_qty?: number;
  unit?: string;
  surplus?: number;
  status?: string;
  [k: string]: unknown;
}

export interface ShopBuyBody {
  itemKey: string;
  qty?: number;
  share?: boolean;
  buyerId?: string;
  forResidentId?: string;
  useSharedFund?: boolean;
  /** 摆件购买时可一并指定要摆放的房间/槽位（可选） */
  roomId?: string;
  slotKey?: string;
}

/** `POST /api/shop/buy` 的归一化结果（成功与失败同构；字段缺失时降级） */
export interface ShopBuyResult {
  ok: boolean;
  reason: string | null;
  grocery: boolean;
  itemKey: string;
  name: string;
  qty: number;
  unit: string;
  unitPrice: number | null;
  price: number | null;
  listPrice: number | null;
  onSale: boolean;
  source: string | null;
  ownerId: string | null;
  zone: string | null;
  divertedToHallway: boolean;
  merged: boolean;
  badge: GroceryBadge | null;
  decorId: string | number | null;
  placed: boolean;
  refilled: boolean;
  consumed: boolean;
  effect: string | null;
}
