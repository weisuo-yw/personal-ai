import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { DecorationRecord, ShopState, WsEnvelope } from '@/api/types';
import type { InventoryItemV2 } from '@/api/v2-types';
import { normalizeDecoration } from '@/api/normalize';
import { normalizeInventoryItem } from '@/api/v2-normalize';
import {
  allowedPayers,
  buildBuyBody,
  buyNeedsResident,
  clampQty,
  describeBuyResult,
  DYEABLE_TEMPLATES,
  filterInventory,
  filterShopItems,
  groceryHintParts,
  groceryIndex,
  groceryMaxQty,
  isInventoryHighlight,
  normalizeBuyResult,
  normalizeShelves,
  normalizeShopItems,
  restockEntry,
  shelfTotal,
  shopFailureText,
} from '@/api/v26-normalize';
import { MOCK_V26_CATALOG, mockShopBuy, withMockV26Shop } from '@/api/mock-v26';
import { DECOR_ITEMS, resolveDecorModel } from '@/scene/decor/catalog';
import { planDecorPlacements } from '@/scene/decor/controller';
import { buildSlotAnchors } from '@/scene/decor/slots';
import { describeDecorEvent, type DescribeContext } from '@/stores/decor-events';
import { useWorldStore } from '@/stores/world';
import { deriveItemChange } from '@/utils/event-format';

const ev = (type: string, payload: Record<string, unknown>, seq = 1): WsEnvelope =>
  ({ seq, type, ts: Date.now(), payload }) as unknown as WsEnvelope;

const ownerName = (id: string) => (id === 'shared' ? '公用' : id);

describe('v2.6 L1: template + custom_color rendering', () => {
  it('has a 3D model for every one of the 16 dyeable templates', () => {
    expect(DYEABLE_TEMPLATES.size).toBe(16);
    for (const k of DYEABLE_TEMPLATES) expect(DECOR_ITEMS[k], `missing model ${k}`).toBeDefined();
  });

  it('picks the model by template_key only, falls back to item_key otherwise', () => {
    expect(resolveDecorModel({ item_key: 'cat_paw_mug', template_key: 'ceramic_mug', anchor_key: 'DECOR_ceramic_mug' })).toMatchObject({
      itemKey: 'cat_paw_mug',
      modelKey: 'ceramic_mug',
      fromTemplate: true,
    });
    // original items: template_key === item_key
    expect(resolveDecorModel({ item_key: 'mini_cactus', template_key: 'mini_cactus' }).modelKey).toBe('mini_cactus');
    // non-whitelisted / missing template -> item_key (anchor_key is never used to pick a model)
    expect(resolveDecorModel({ item_key: 'switch_console', template_key: null, anchor_key: 'DECOR_ceramic_mug' }).modelKey).toBe('switch_console');
    expect(resolveDecorModel({ item_key: 'study_poster', template_key: 'not_a_model' }).modelKey).toBe('study_poster');
    expect(resolveDecorModel({ item_key: 'honor_plaque' }).modelKey).toBe('honor_plaque');
    expect(resolveDecorModel(null).modelKey).toBe('');
  });

  it('renders a pink cat_paw_mug on desk and a differently coloured enamel mug on desk_2 without overlap', () => {
    const anchors = buildSlotAnchors([]);
    const rows: DecorationRecord[] = [
      { decor_id: 'a', item_key: 'cat_paw_mug', template_key: 'ceramic_mug', custom_color: '#F7B2BD', display_name: '猫爪马克杯', anchor_key: 'DECOR_ceramic_mug', room_id: 'bedroom_claude_a', slot_key: 'desk', placed: true },
      { decor_id: 'b', item_key: 'enamel_camp_mug', template_key: 'ceramic_mug', custom_color: '#6E93B8', display_name: '搪瓷露营杯', anchor_key: 'DECOR_ceramic_mug', room_id: 'bedroom_claude_a', slot_key: 'desk_2', placed: true },
    ];
    const plan = planDecorPlacements(rows, anchors);
    expect(plan.map((p) => p.templateKey)).toEqual(['ceramic_mug', 'ceramic_mug']);
    const a = plan.find((p) => p.id === 'a')!;
    const b = plan.find((p) => p.id === 'b')!;
    expect(a.customColor).toBe('#F7B2BD');
    expect(a.displayName).toBe('猫爪马克杯');
    expect(b.customColor).toBe('#6E93B8');
    expect(a.anchor.slotKey).toBe('desk');
    expect(b.anchor.slotKey).toBe('desk_2');
    // (room_id, slot_key) is the identity, not anchor_key
    expect(`${a.roomId}/${a.anchor.slotKey}`).not.toBe(`${b.roomId}/${b.anchor.slotKey}`);
  });

  it('keeps original items rendering as before (switch_console / mini_cactus / study_poster)', () => {
    const anchors = buildSlotAnchors([]);
    const plan = planDecorPlacements(
      [
        { decor_id: '1', item_key: 'switch_console', template_key: null, custom_color: null, room_id: 'living_room', slot_key: 'tv_stand', placed: true },
        { decor_id: '2', item_key: 'mini_cactus', template_key: 'mini_cactus', custom_color: null, room_id: 'bedroom_claude_a', slot_key: 'desk', placed: true },
        { decor_id: '3', item_key: 'study_poster', template_key: null, room_id: 'study', slot_key: 'study_wall', placed: true, state: { title: 'x' } },
      ],
      anchors,
    );
    expect(plan.map((p) => p.templateKey).sort()).toEqual(['mini_cactus', 'study_poster', 'switch_console']);
    expect(plan.find((p) => p.id === '2')?.customColor).toBeNull();
  });

  it('never plans unplaced / inventory-only rows (supermarket purchases create no decoration)', () => {
    const anchors = buildSlotAnchors([]);
    expect(planDecorPlacements([{ decor_id: 'x', item_key: 'cat_paw_mug', template_key: 'ceramic_mug', room_id: null, slot_key: null, placed: false }], anchors)).toEqual([]);
  });

  it('tolerates sparse / null rows without throwing', () => {
    const anchors = buildSlotAnchors([]);
    expect(() => planDecorPlacements([null as unknown as DecorationRecord, { decor_id: 1, item_key: '', room_id: null, slot_key: null, placed: true }], anchors)).not.toThrow();
    expect(normalizeDecoration({ decor_id: 'k', item_key: 'x', custom_color: 'not-a-color', template_key: null, placed: true })?.custom_color).toBeNull();
  });
});

describe('v2.6 L1: WS decor.placed / decoration_updated', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('decor.placed instantiates a template item and keeps what the snapshot already knew', () => {
    const store = useWorldStore();
    store.decorations = [
      { decor_id: 'd1', item_key: 'lavender_candle', template_key: 'scented_candle', custom_color: '#B79CE0', owner_id: 'claude-a', room_id: null, slot_key: null, placed: false, state: { active: true, charges: 6 } },
    ];
    store.handleWsEvent(
      ev('decor.placed', {
        decor_id: 'd1',
        room_id: 'bedroom_claude_a',
        slot_key: 'desk',
        item_key: 'lavender_candle',
        template_key: 'scented_candle',
        custom_color: '#B79CE0',
        display_name: '薰衣草香薰蜡烛',
        is_honor_plaque: false,
      }),
    );
    const d = store.decorations.find((x) => x.decor_id === 'd1')!;
    expect(d.placed).toBe(true);
    expect(d.slot_key).toBe('desk');
    expect(d.owner_id).toBe('claude-a');
    expect(d.state).toMatchObject({ charges: 6 });
    expect(d.template_key).toBe('scented_candle');
  });

  it('decoration_updated refilled / charges refresh state.charges in place', () => {
    const store = useWorldStore();
    store.decorations = [
      { decor_id: 'd2', item_key: 'aroma_diffuser', template_key: 'aroma_diffuser', room_id: 'bedroom_claude_a', slot_key: 'desk', placed: true, state: { active: true, charges: 0 } },
    ];
    const dec = (charges: number) => ({ decor_id: 'd2', item_key: 'aroma_diffuser', template_key: 'aroma_diffuser', room_id: 'bedroom_claude_a', slot_key: 'desk', placed: true, state: { active: true, charges } });
    store.handleWsEvent(ev('decoration_updated', { action: 'refilled', decoration: dec(20) }, 2));
    expect(store.decorations[0].state?.charges).toBe(20);
    store.handleWsEvent(ev('decoration_updated', { action: 'charges', decoration: dec(19) }, 3));
    expect(store.decorations[0].state?.charges).toBe(19);
  });

  it('supermarket shop_purchase (decorId: null) adds no decoration', () => {
    const store = useWorldStore();
    store.decorations = [];
    store.handleWsEvent(ev('shop_purchase', { grocery: true, qty: 2, itemKey: 'strawberry', decorId: null, zone: 'fridge', price: 36 }));
    expect(store.decorations).toEqual([]);
  });
});

const SHOP: ShopState = {
  shelves: [
    { id: 'decor_personal', label: '个人摆件', count: 40 },
    { id: 'decor_shared', label: '公区摆件', count: 24 },
    { id: 'gift_treat', label: '礼盒请客', count: 16 },
    { id: 'consumable_fun', label: '趣味消耗', count: 6 },
    { id: 'grocery_fridge', label: '超市·冰箱生鲜', count: 81 },
    { id: 'grocery_pantry', label: '超市·粮仓日用', count: 30 },
  ],
  grocery_max_qty: 10,
  catalog: [],
};

describe('v2.6 L2/L3: shop shelves, search and buying', () => {
  it('reads six shelf chips with counts that add up to 197', () => {
    const shelves = normalizeShelves(SHOP)!;
    expect(shelves.map((s) => s.count)).toEqual([40, 24, 16, 6, 81, 30]);
    expect(shelves.reduce((n, s) => n + s.count, 0)).toBe(197);
    expect(shelfTotal([], shelves)).toBe(197);
    expect(groceryMaxQty(SHOP)).toBe(10);
  });

  it('degrades to a single list on an old backend (no shelves) without throwing', () => {
    expect(normalizeShelves({ catalog: [] })).toBeNull();
    expect(normalizeShelves(null)).toBeNull();
    expect(normalizeShelves({ shelves: 'nope' })).toBeNull();
    expect(groceryMaxQty(undefined)).toBe(10);
    const old = normalizeShopItems([{ item_key: 'mini_cactus', name: '多肉小盆栽', shelf: 'decor_personal', price: 28 }, { nope: true }, null]);
    expect(old).toHaveLength(1);
    expect(old[0]).toMatchObject({ template_key: null, custom_color: null, grocery: false, today_price: 28, on_sale: false });
  });

  it('searches item_key and name case-insensitively; 酸奶 leaves only the yogurts', () => {
    const items = normalizeShopItems(withMockV26Shop({ catalog: [] }).catalog);
    const hits = filterShopItems(items, 'all', '酸奶');
    expect(hits.length).toBe(3);
    expect(hits.every((h) => h.grocery)).toBe(true);
    expect(filterShopItems(items, 'all', 'YOGURT_').length).toBe(3);
    expect(filterShopItems(items, 'grocery_pantry', '酸奶')).toEqual([]);
    expect(filterShopItems(items, 'decor_personal', '').every((i) => i.shelf === 'decor_personal')).toBe(true);
  });

  it('shows template name data and colour for decor items', () => {
    const items = normalizeShopItems(MOCK_V26_CATALOG);
    const mug = items.find((i) => i.item_key === 'cat_paw_mug')!;
    expect(mug.template_key).toBe('ceramic_mug');
    expect(mug.custom_color).toBe('#F7B2BD');
    expect(DECOR_ITEMS[mug.template_key!].label).toBe('手作马克杯');
    expect(items.find((i) => i.item_key === 'story_box_deluxe')).toMatchObject({ on_sale: true, today_price: 70 });
  });

  it('describes the grocery hint (zone / shelf life / slots / stock)', () => {
    const items = normalizeShopItems(MOCK_V26_CATALOG);
    const sb = items.find((i) => i.item_key === 'strawberry')!;
    const parts = groceryHintParts(sb, 2);
    expect(parts.join(' ')).toContain('入库：冰箱');
    expect(parts.join(' ')).toContain('保质期：2 天');
    expect(parts.join(' ')).toContain('每份占 0.4 格');
    expect(parts.join(' ')).toContain('家里现有 2盒');
    const rice = items.find((i) => i.item_key === 'rice')!;
    expect(groceryHintParts(rice, null).join(' ')).toContain('不过期');
    expect(groceryHintParts(rice, null).join(' ')).not.toContain('占');
  });

  it('builds request bodies per payer/ownership rules', () => {
    const items = normalizeShopItems(MOCK_V26_CATALOG);
    const sb = items.find((i) => i.item_key === 'strawberry')!;
    const mug = items.find((i) => i.item_key === 'cat_paw_mug')!;
    // landlord sponsor + public -> nothing extra
    expect(buildBuyBody({ item: sb, qty: 2, share: true, payer: 'landlord' })).toEqual({ itemKey: 'strawberry', qty: 2 });
    // landlord sponsor + private for a resident
    expect(buildBuyBody({ item: sb, qty: 2, share: false, payer: 'landlord', residentId: 'claude-a' })).toEqual({ itemKey: 'strawberry', qty: 2, forResidentId: 'claude-a' });
    // shared fund
    expect(buildBuyBody({ item: sb, qty: 1, share: true, payer: 'shared_fund' })).toEqual({ itemKey: 'strawberry', qty: 1, useSharedFund: true });
    // resident wallet, private by default / share=true -> public
    expect(buildBuyBody({ item: sb, qty: 1, share: false, payer: 'wallet', residentId: 'claude-a' })).toEqual({ itemKey: 'strawberry', qty: 1, buyerId: 'claude-a' });
    expect(buildBuyBody({ item: sb, qty: 1, share: true, payer: 'wallet', residentId: 'claude-a' })).toEqual({ itemKey: 'strawberry', qty: 1, buyerId: 'claude-a', share: true });
    // decor: never sends qty / share; sponsor for a resident + slot
    expect(buildBuyBody({ item: mug, payer: 'landlord', residentId: 'claude-a', roomId: 'bedroom_claude_a', slotKey: 'desk' })).toEqual({
      itemKey: 'cat_paw_mug',
      forResidentId: 'claude-a',
      roomId: 'bedroom_claude_a',
      slotKey: 'desk',
    });
    expect(buildBuyBody({ item: mug, payer: 'landlord' })).toEqual({ itemKey: 'cat_paw_mug' });
    // 个人物品不发 useSharedFund（后端会忽略成免费赞助）
    expect(buildBuyBody({ item: mug, payer: 'shared_fund', residentId: 'claude-a' })).toEqual({ itemKey: 'cat_paw_mug', forResidentId: 'claude-a' });
    // 公区摆件：归属固定 shared，不带收件人
    const cushion = items.find((i) => i.item_key === 'moss_cushion')!;
    expect(buildBuyBody({ item: cushion, payer: 'landlord', residentId: 'claude-a' })).toEqual({ itemKey: 'moss_cushion' });
    expect(buildBuyBody({ item: cushion, payer: 'shared_fund' })).toEqual({ itemKey: 'moss_cushion', useSharedFund: true });
  });

  it('offers only the payers the backend accepts, and asks for a resident only when it must', () => {
    const items = normalizeShopItems(MOCK_V26_CATALOG);
    const sb = items.find((i) => i.item_key === 'strawberry')!;
    const mug = items.find((i) => i.item_key === 'cat_paw_mug')!;
    const cushion = items.find((i) => i.item_key === 'moss_cushion')!;
    expect(mug.shelf).not.toBe('decor_shared');
    expect(allowedPayers(sb)).toEqual(['landlord', 'shared_fund', 'wallet']);
    expect(allowedPayers(cushion)).toEqual(['landlord', 'shared_fund']);
    expect(allowedPayers(mug)).toEqual(['landlord', 'wallet']);
    // 公区摆件 + 房东赞助：不需要选居民（后端 ownerId = shared）
    expect(buyNeedsResident(cushion, 'landlord', true)).toBe(false);
    expect(buyNeedsResident(mug, 'landlord', true)).toBe(true);
    expect(buyNeedsResident(mug, 'wallet', true)).toBe(true);
    expect(buyNeedsResident(sb, 'landlord', true)).toBe(false);
    expect(buyNeedsResident(sb, 'landlord', false)).toBe(true);
    expect(buyNeedsResident(sb, 'shared_fund', true)).toBe(false);
    expect(clampQty(11)).toBe(10);
    expect(clampQty('abc')).toBe(1);
    expect(clampQty(0)).toBe(1);
  });

  it('writes the success toast: 2盒「草莓」¥36 → 冰箱（公用），hallway overflow too', () => {
    const out = mockShopBuy({ itemKey: 'strawberry', qty: 2, share: true }, MOCK_V26_CATALOG, ownerName);
    expect(out.status).toBe(200);
    const res = normalizeBuyResult(out.body);
    expect(res.grocery).toBe(true);
    expect(res.decorId).toBeNull();
    expect(describeBuyResult(res, ownerName)).toBe('已买入 2盒「草莓」¥36 → 冰箱（公用）');
    const full = normalizeBuyResult({ ...out.body, zone: 'hallway', divertedToHallway: true });
    expect(describeBuyResult(full, ownerName)).toContain('冰箱满格，暂放玄关');
    const mine = normalizeBuyResult({ ...out.body, ownerId: 'claude-a' });
    expect(describeBuyResult(mine, (id) => `居民${id}`)).toContain('（居民claude-a）');
  });

  it('maps failure reasons to Chinese, qty 11 -> 一次最多 10 份', () => {
    const bad = mockShopBuy({ itemKey: 'strawberry', qty: 11 }, MOCK_V26_CATALOG, ownerName);
    expect(bad.status).toBe(400);
    expect(shopFailureText(bad.body.reason)).toContain('一次最多 10 份');
    for (const r of ['invalid_qty', 'insufficient_wallet', 'insufficient_shared_fund', 'fund_reserve_low', 'resident_buys_for_self', 'unknown_item']) {
      expect(shopFailureText(r)).toMatch(/[一-龥]/);
      expect(shopFailureText(r)).not.toContain(r);
    }
    expect(shopFailureText('some_new_reason')).toContain('some_new_reason');
    expect(shopFailureText(undefined, 401)).toContain('房东口令');
    expect(shopFailureText(undefined)).toBe('购买失败');
  });

  it('consumables: refilled / consumed responses read naturally', () => {
    const refill = normalizeBuyResult({ ok: true, name: '香薰补充液', price: 18, refilled: true });
    expect(describeBuyResult(refill, ownerName)).toContain('加满');
    const used = normalizeBuyResult({ ok: true, name: '植物营养液', price: 8, consumed: true, effect: 'plant_boost' });
    expect(describeBuyResult(used, ownerName)).toContain('植物长势变好了');
    expect(normalizeBuyResult(undefined).ok).toBe(false);
    expect(normalizeBuyResult('garbage').ok).toBe(false);
  });
});

describe('v2.6 L2/L3: store buy flow (mock backend)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    // the mock adapter schedules its director with window timers; this suite runs in a node environment
    vi.stubGlobal('window', { setInterval, clearInterval, setTimeout, clearTimeout, location: { search: '', hostname: 'localhost' } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('buys strawberries into the shared stock, no decoration is created, inventory goes up', async () => {
    const store = useWorldStore();
    store.connectionMode = 'mock';
    store.startRuntime();
    try {
      const before = store.decorations.length;
      const inv0 = store.extras.inventory.items.find((i) => i.item_key === 'strawberry')?.usable_qty ?? 0;
      const res = await store.buyShopItem({ itemKey: 'strawberry', qty: 2, share: true });
      expect(res.ok).toBe(true);
      expect(res.message).toBe('已买入 2盒「草莓」¥36 → 冰箱（公用）');
      expect(store.decorations.length).toBe(before);
      expect(store.extras.inventory.items.find((i) => i.item_key === 'strawberry')?.usable_qty).toBe(inv0 + 2);
      const bad = await store.buyShopItem({ itemKey: 'strawberry', qty: 11 });
      expect(bad.ok).toBe(false);
      expect(bad.message).toContain('一次最多 10 份');
      const restock = await store.restockItem('rice', 3);
      expect(restock.ok).toBe(true);
    } finally {
      store.stopRuntime();
    }
  });

  it('exposes six shelves with 197-style counts and old-backend fallback', () => {
    const store = useWorldStore();
    store.shop = { catalog: [{ item_key: 'mini_cactus', name: '多肉', shelf: 'decor_personal', price: 28 }] };
    expect(store.shopShelves).toBeNull();
    expect(store.shopItems).toHaveLength(1);
    store.shop = null;
    expect(store.shopItems).toEqual([]);
  });
});

function inv(partial: Record<string, unknown>): InventoryItemV2 {
  return normalizeInventoryItem({ item_key: 'x', display_name: '某物', category: 'snack_boost', unit: '份', ...partial });
}

describe('v2.6 L4: inventory panel filters', () => {
  const items = [
    inv({ item_key: 'rice', display_name: '大米', category: 'staple_fresh', usable_qty: 6, safety_stock: 4, status: 'ok' }),
    inv({ item_key: 'noodles', display_name: '挂面', category: 'staple_fresh', usable_qty: 1, safety_stock: 3, status: 'critical' }),
    inv({ item_key: 'strawberry', display_name: '草莓', category: 'snack_boost', usable_qty: 0, safety_stock: 0, status: 'abundant' }),
    inv({ item_key: 'yogurt_plain', display_name: '原味酸奶', category: 'staple_fresh', usable_qty: 0, safety_stock: 0, status: 'abundant' }),
    inv({ item_key: 'old_milk', display_name: '旧牛奶', category: 'staple_fresh', usable_qty: 0, rotten_qty: 2, safety_stock: 0, status: 'abundant' }),
    inv({ item_key: 'tissues', display_name: '抽纸', category: 'household_supply', usable_qty: 0, safety_stock: 3, status: 'empty' }),
    inv({ item_key: 'blind', display_name: '盲盒', category: 'durable_box', usable_qty: 2, safety_stock: 0, status: 'abundant' }),
  ];

  it('zero-stock rows with safety_stock 0 and status abundant are not anomalies', () => {
    expect(isInventoryHighlight(items[2])).toBe(false);
    expect(isInventoryHighlight(items[3])).toBe(false);
    expect(items[2].level).toBe('abundant');
  });

  it('only-in-stock/abnormal keeps stocked, rotten, off-abundant and safety-line rows', () => {
    const shown = filterInventory(items, { query: '', category: 'all', onlyActive: true }).map((i) => i.item_key);
    expect(shown).toEqual(['rice', 'noodles', 'old_milk', 'tissues', 'blind']);
    expect(filterInventory(items, { query: '', category: 'all', onlyActive: false })).toHaveLength(items.length);
  });

  it('old backend without status: a locally derived "empty" with no safety line is not flagged', () => {
    const legacy = inv({ item_key: 'rare', usable_qty: 0, safety_stock: 0 });
    expect(isInventoryHighlight(legacy)).toBe(false);
  });

  it('searches name / key and filters the four categories', () => {
    expect(filterInventory(items, { query: '酸奶', category: 'all', onlyActive: false }).map((i) => i.item_key)).toEqual(['yogurt_plain']);
    expect(filterInventory(items, { query: 'RICE', category: 'all', onlyActive: false })).toHaveLength(1);
    expect(filterInventory(items, { query: '', category: 'staple_fresh', onlyActive: true }).map((i) => i.item_key)).toEqual(['rice', 'noodles', 'old_milk']);
    expect(filterInventory(items, { query: '', category: 'durable_box', onlyActive: true })).toHaveLength(1);
  });

  it('restock only for items on the grocery shelves', () => {
    const shop = groceryIndex(normalizeShopItems(MOCK_V26_CATALOG));
    expect(restockEntry('rice', shop)?.grocery).toBe(true);
    expect(restockEntry('cat_paw_mug', shop)).toBeNull();
    expect(restockEntry('unknown', shop)).toBeNull();
  });
});

describe('v2.6 L5: event copy', () => {
  const ctx: DescribeContext = {
    residentName: (id) => id,
    venueName: (id) => id,
    decorName: (d) => String(d?.name || d?.item_key || '摆件'),
    residentRoom: () => undefined,
  };

  it('supermarket shop_purchase reads as a grocery run, not a decoration', () => {
    const d = describeDecorEvent('shop_purchase', { grocery: true, qty: 2, unit: '盒', name: '草莓', price: 36, zone: 'fridge', decorId: null }, ctx);
    expect(d?.content).toContain('从超市买回2盒「草莓」');
    expect(d?.content).toContain('放进了冰箱');
    const hall = describeDecorEvent('shop_purchase', { grocery: true, qty: 1, name: '西瓜', divertedToHallway: true }, ctx);
    expect(hall?.content).toContain('暂放玄关');
    expect(describeDecorEvent('shop_purchase', { name: '多肉', price: 28, buyer_id: 'claude-a' }, ctx)?.content).toContain('小卖部');
  });

  it('inventory_delta action shop_purchase counts as an increase', () => {
    const change = deriveItemChange({
      id: 1,
      room_id: 'kitchen',
      actor_id: 'system',
      event_type: 'object',
      content: '买入草莓',
      metadata_json: { kind: 'shop_purchase', grocery: true, inventory_badge: { item_key: 'strawberry', item_name: '草莓', delta: 2, after_qty: 2, unit: '盒', surplus: 2 } },
      created_at: Date.now(),
    } as never);
    expect(change?.changeChip).toContain('+2');
  });
});
