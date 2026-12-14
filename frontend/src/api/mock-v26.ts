import type { ShopState } from './types';

/**
 * v2.6 mock：给演示模式补上 6 个货架、几件新摆件（映射 16 模板 + 染色）和一批超市商品，
 * 并模拟 `POST /api/shop/buy` 的成功 / 400 失败响应。仅 mock 连接模式使用，形状同线上实测响应。
 */

type Raw = Record<string, unknown>;

const GROCERY_BASE = { allowed_rooms: [], slot_type: 'none', daily_discount_eligible: 0, template_key: null, custom_color: null, on_sale: false };

function grocery(key: string, name: string, shelf: 'grocery_fridge' | 'grocery_pantry', price: number, extra: Raw): Raw {
  return {
    item_key: key,
    name,
    shelf,
    price,
    today_price: price,
    anchor_key: `DECOR_${key}`,
    stock_qty: 0,
    ...GROCERY_BASE,
    ...extra,
  };
}

export const MOCK_V26_CATALOG: Raw[] = [
  // 新摆件：映射到 16 种可染色模型之一
  { item_key: 'cat_paw_mug', name: '猫爪马克杯', shelf: 'decor_personal', price: 38, today_price: 38, on_sale: false, allowed_rooms: ['own_bedroom', 'living_room'], slot_type: 'desk', anchor_key: 'DECOR_ceramic_mug', template_key: 'ceramic_mug', custom_color: '#F7B2BD' },
  { item_key: 'enamel_camp_mug', name: '搪瓷露营杯', shelf: 'decor_personal', price: 32, today_price: 32, on_sale: false, allowed_rooms: ['own_bedroom', 'living_room'], slot_type: 'desk', anchor_key: 'DECOR_ceramic_mug', template_key: 'ceramic_mug', custom_color: '#6E93B8' },
  { item_key: 'lavender_candle', name: '薰衣草香薰蜡烛', shelf: 'decor_personal', price: 46, today_price: 46, on_sale: false, allowed_rooms: ['own_bedroom'], slot_type: 'desk', anchor_key: 'DECOR_scented_candle', template_key: 'scented_candle', custom_color: '#B79CE0', max_charges: 12 },
  { item_key: 'moss_cushion', name: '苔绿针织抱枕', shelf: 'decor_shared', price: 52, today_price: 52, on_sale: false, allowed_rooms: ['living_room'], slot_type: 'table', anchor_key: 'DECOR_knit_cushion', template_key: 'knit_cushion', custom_color: '#7FA88A' },
  { item_key: 'story_box_deluxe', name: '剧本杀推理盒', shelf: 'decor_shared', price: 88, today_price: 70, on_sale: true, allowed_rooms: ['living_room', 'loft'], slot_type: 'table', anchor_key: 'DECOR_board_game_box', template_key: 'board_game_box', custom_color: '#C0705A' },
  { item_key: 'sparkler_pack', name: '仙女棒套装', shelf: 'consumable_fun', price: 12, today_price: 12, on_sale: false, allowed_rooms: [], slot_type: 'none', anchor_key: 'DECOR_sparkler_pack', template_key: null, custom_color: null },
  // 超市·冰箱生鲜
  grocery('strawberry', '草莓', 'grocery_fridge', 18, { category: 'snack_boost', default_zone: 'fridge', unit: '盒', shelf_life_hours: 48, fridge_slots: 0.4, stock_qty: 1 }),
  grocery('yogurt_plain', '原味酸奶', 'grocery_fridge', 9, { category: 'staple_fresh', default_zone: 'fridge', unit: '杯', shelf_life_hours: 168, fridge_slots: 0.2, stock_qty: 0 }),
  grocery('yogurt_greek', '希腊酸奶', 'grocery_fridge', 14, { category: 'staple_fresh', default_zone: 'fridge', unit: '杯', shelf_life_hours: 168, fridge_slots: 0.2, stock_qty: 0 }),
  grocery('yogurt_drink', '乳酸菌酸奶饮', 'grocery_fridge', 7, { category: 'snack_boost', default_zone: 'fridge', unit: '瓶', shelf_life_hours: 240, fridge_slots: 0.2, stock_qty: 2 }),
  grocery('tomato', '番茄', 'grocery_fridge', 8, { category: 'staple_fresh', default_zone: 'fridge', unit: '份', shelf_life_hours: 120, fridge_slots: 0.3, stock_qty: 3 }),
  grocery('broccoli', '西兰花', 'grocery_fridge', 10, { category: 'staple_fresh', default_zone: 'fridge', unit: '颗', shelf_life_hours: 96, fridge_slots: 0.3, stock_qty: 0 }),
  grocery('milk', '鲜牛奶', 'grocery_fridge', 12, { category: 'staple_fresh', default_zone: 'fridge', unit: '盒', shelf_life_hours: 120, fridge_slots: 0.5, stock_qty: 4 }),
  grocery('eggs', '土鸡蛋', 'grocery_fridge', 15, { category: 'staple_fresh', default_zone: 'fridge', unit: '盒', shelf_life_hours: 336, fridge_slots: 0.5, stock_qty: 6 }),
  // 超市·粮仓日用
  grocery('rice', '东北大米', 'grocery_pantry', 24, { category: 'staple_fresh', default_zone: 'pantry', unit: '袋', shelf_life_hours: null, fridge_slots: 0, stock_qty: 5 }),
  grocery('noodles', '手工挂面', 'grocery_pantry', 11, { category: 'staple_fresh', default_zone: 'pantry', unit: '把', shelf_life_hours: null, fridge_slots: 0, stock_qty: 3 }),
  grocery('tissues', '抽纸', 'grocery_pantry', 16, { category: 'household_supply', default_zone: 'pantry', unit: '包', shelf_life_hours: null, fridge_slots: 0, stock_qty: 2 }),
  grocery('dish_soap', '洗洁精', 'grocery_pantry', 13, { category: 'household_supply', default_zone: 'pantry', unit: '瓶', shelf_life_hours: null, fridge_slots: 0, stock_qty: 5 }),
];

const SHELF_ROWS: Array<{ id: string; label: string }> = [
  { id: 'decor_personal', label: '个人摆件' },
  { id: 'decor_shared', label: '公区摆件' },
  { id: 'gift_treat', label: '礼盒请客' },
  { id: 'consumable_fun', label: '趣味消耗' },
  { id: 'grocery_fridge', label: '超市·冰箱生鲜' },
  { id: 'grocery_pantry', label: '超市·粮仓日用' },
];

/** 在演示用的 14 件旧目录上叠加 v2.6 货架与新商品（旧条目补 template_key / custom_color = null）。 */
export function withMockV26Shop(shop: ShopState | null | undefined): ShopState {
  const base = (shop?.catalog || []).map((c) => ({ template_key: null, custom_color: null, today_price: c.price, on_sale: false, ...c }));
  const have = new Set(base.map((c) => c.item_key));
  const extra = MOCK_V26_CATALOG.filter((c) => !have.has(String(c.item_key)));
  const catalog = [...base, ...extra] as ShopState['catalog'];
  const counts = new Map<string, number>();
  for (const c of catalog || []) counts.set(String(c.shelf), (counts.get(String(c.shelf)) || 0) + 1);
  return {
    ...(shop || {}),
    catalog,
    shelves: SHELF_ROWS.map((s) => ({ ...s, count: counts.get(s.id) || 0 })),
    grocery_max_qty: 10,
  } as ShopState;
}

export interface MockBuyOutcome {
  status: number;
  body: Raw;
}

/** 模拟 `POST /api/shop/buy`：超市返回 grocery 结果（decorId: null），越界 qty 返回 400 invalid_qty。 */
export function mockShopBuy(body: Raw, catalog: Raw[], residentName: (id: string) => string): MockBuyOutcome {
  const key = String(body.itemKey ?? '');
  const item = catalog.find((c) => c.item_key === key);
  if (!item) return { status: 400, body: { ok: false, reason: 'unknown_item' } };
  const shelf = String(item.shelf || '');
  const price = Number(item.today_price ?? item.price ?? 0);
  if (shelf.startsWith('grocery_')) {
    const qty = body.qty === undefined ? 1 : Number(body.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10) return { status: 400, body: { ok: false, reason: 'invalid_qty' } };
    const buyer = typeof body.buyerId === 'string' ? body.buyerId : null;
    const forId = typeof body.forResidentId === 'string' ? body.forResidentId : null;
    const useFund = body.useSharedFund === true;
    if (buyer && forId && buyer !== forId) return { status: 400, body: { ok: false, reason: 'resident_buys_for_self' } };
    const ownerId = useFund ? 'shared' : buyer ? (body.share === true ? 'shared' : buyer) : forId || 'shared';
    const source = useFund ? 'shared_fund' : buyer ? 'wallet' : 'landlord_sponsor';
    const zone = String(item.default_zone || 'pantry');
    const diverted = zone === 'fridge' && qty * Number(item.fridge_slots || 0) > 3.5;
    const total = price * qty;
    const after = Number(item.stock_qty || 0) + qty;
    void residentName;
    return {
      status: 200,
      body: {
        ok: true,
        grocery: true,
        itemKey: key,
        name: String(item.name),
        qty,
        unit: String(item.unit || '份'),
        unitPrice: price,
        price: total,
        listPrice: total,
        onSale: false,
        source,
        ownerId,
        zone: diverted ? 'hallway' : zone,
        divertedToHallway: diverted,
        batchId: `mock-batch-${Date.now()}`,
        merged: false,
        badge: { item_key: key, item_name: String(item.name), delta: qty, after_qty: after, unit: String(item.unit || '份'), surplus: after, status: 'abundant', is_steal: false },
        decorId: null,
        placed: false,
      },
    };
  }
  return {
    status: 200,
    body: {
      ok: true,
      itemKey: key,
      name: String(item.name),
      price,
      listPrice: Number(item.price ?? price),
      onSale: price < Number(item.price ?? price),
      decorId: `mock-decor-${Date.now()}`,
      placed: Boolean(body.roomId && body.slotKey),
      source: body.useSharedFund ? 'shared_fund' : body.buyerId ? 'wallet' : 'landlord_sponsor',
    },
  };
}

/** 演示用：把目录里还没入库的超市商品作为 0 库存 / 无安全线的行补进物品库（模拟线上 115 种）。 */
export function augmentMockInventory(inv: Record<string, unknown> | undefined, catalog: Raw[]): Record<string, unknown> {
  const base: Record<string, unknown> = inv ? { ...inv } : {};
  const items = Array.isArray(base.items) ? [...(base.items as Raw[])] : [];
  const have = new Set(items.map((i) => i.item_key));
  for (const c of catalog) {
    if (!String(c.shelf || '').startsWith('grocery_') || have.has(c.item_key)) continue;
    items.push({
      item_key: c.item_key,
      display_name: c.name,
      category: c.category,
      default_zone: c.default_zone,
      unit: c.unit,
      unit_price: c.price,
      safety_stock: 0,
      usable_qty: Number(c.stock_qty || 0) > 0 && c.item_key === 'strawberry' ? 1 : 0,
      expiring_qty: 0,
      rotten_qty: 0,
      surplus: 0,
      daily_burn: 0,
      days_left: null,
      is_staple: false,
      status: 'abundant',
      zones: [c.default_zone],
      owners: ['shared'],
    });
  }
  return { ...base, items };
}
