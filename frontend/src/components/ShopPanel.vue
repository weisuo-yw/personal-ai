<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Search, ShoppingBag } from 'lucide-vue-next';
import type { RoomId } from '@/api/types';
import {
  allowedPayers,
  buildBuyBody,
  buyNeedsResident,
  filterShopItems,
  groceryHintParts,
  shelfTotal,
} from '@/api/v26-normalize';
import { countdownText, shopSaleBadge } from '@/api/v27-normalize';
import type { ShopPayer } from '@/api/v26-normalize';
import type { ShopItemView } from '@/api/v26-types';
import { DECOR_ITEMS } from '@/scene/decor/catalog';
import { useWorldStore } from '@/stores/world';
import { ROOM_NAME_MAP } from '@/utils/event-format';

/**
 * v2.6 房东后台商店：6 货架 Chips（角标 = shelves[].count）+ 搜索 + 商品网格 + 购买表单。
 * 旧后端没有 `shelves` 时退化为「搜索 + 原单列表」，不显示 Chips。
 */
const store = useWorldStore();

const shelf = ref('all');
const query = ref('');
const selectedKey = ref<string | null>(null);
const qty = ref(1);
/** 超市归属：true = 放公用；false = 贴名字私藏 */
const share = ref(true);
const payer = ref<ShopPayer>('landlord');
const residentId = ref('');
const roomId = ref('');
const slotKey = ref('');
const busy = ref(false);
const note = ref<{ ok: boolean; text: string } | null>(null);

const items = computed(() => store.shopItems);
const shelves = computed(() => store.shopShelves);
const maxQty = computed(() => store.groceryMax);
const filtered = computed(() => filterShopItems(items.value, shelves.value ? shelf.value : 'all', query.value));
const total = computed(() => shelfTotal(items.value, shelves.value));
const selected = computed<ShopItemView | null>(() => items.value.find((i) => i.item_key === selectedKey.value) ?? null);

const residentOptions = computed(() => store.residents.map((r) => ({ id: r.resident_id as string, name: r.name || r.resident_id })));
const nameOf = (id: string) => residentOptions.value.find((r) => r.id === id)?.name || id;

// residentId stays empty until the landlord picks one: an auto-picked first resident would silently turn a
// landlord sponsorship into a gift (forResidentId) for them.
onMounted(() => {
  void store.fetchShopCatalog();
});
// v2.7: 视觉识别结果里点了某件物品 → 清空筛选并选中它
watch(
  () => store.shopFocusKey,
  (key) => {
    if (!key) return;
    shelf.value = 'all';
    query.value = '';
    selectedKey.value = key;
    store.shopFocusKey = null;
  },
  { immediate: true },
);
// A catalog refresh can drop the selected item (older backend / shelf renamed): clear it, never crash
watch(items, (list) => {
  if (selectedKey.value && !list.some((i) => i.item_key === selectedKey.value)) selectedKey.value = null;
});
watch(selectedKey, () => {
  qty.value = 1;
  // 换了商品：当前付款方式这件东西不支持就退回房东赞助（例如公区摆件不能用居民钱包）
  if (selected.value && !allowedPayers(selected.value).includes(payer.value)) payer.value = 'landlord';
  roomId.value = '';
  slotKey.value = '';
  note.value = null;
});
// Backend defaults: resident wallet -> private stock, shared fund / landlord sponsor -> shared stock
watch(payer, (p) => {
  share.value = p !== 'wallet';
});
watch(roomId, () => {
  slotKey.value = '';
});

// v2.7 导演限时折扣：角标 + 倒计时；到期后重新拉一次商品，让字段按后端消失
const now = ref(Date.now());
let nowTimer = 0;
onMounted(() => {
  nowTimer = window.setInterval(() => (now.value = Date.now()), 1000);
});
onUnmounted(() => window.clearInterval(nowTimer));
const badgeOfSale = (i: ShopItemView) => shopSaleBadge(i, now.value);
const flashLeft = (i: ShopItemView) => countdownText((i.flash_sale?.expires_at ?? 0) - now.value);
const flashExpired = computed(() => items.value.some((i) => i.flash_sale && i.flash_sale.expires_at <= now.value));
watch(flashExpired, (v) => {
  if (v) void store.fetchShopCatalog();
});

function priceText(i: ShopItemView): string {
  return `¥${i.today_price}`;
}

const homeQty = computed(() => {
  const k = selected.value?.item_key;
  if (!k) return null;
  const hit = store.extras.inventory.items.find((x) => x.item_key === k);
  return hit ? hit.usable_qty : null;
});
const hintParts = computed(() => (selected.value?.grocery ? groceryHintParts(selected.value, homeQty.value) : []));

const templateLabel = computed(() => {
  const k = selected.value?.template_key;
  return k ? DECOR_ITEMS[k]?.label || k : '';
});

const qtyInvalid = computed(() => !Number.isInteger(qty.value) || qty.value < 1 || qty.value > maxQty.value);
const lineTotal = computed(() => {
  const s = selected.value;
  if (!s) return 0;
  const n = s.grocery ? (Number.isFinite(qty.value) ? qty.value : 1) : 1;
  return Math.round(s.today_price * n * 100) / 100;
});

/** Free slots of the item's slot type (only when the catalog says where the thing may go) */
const roomOptions = computed(() => {
  const s = selected.value;
  const slots = store.shop?.slots;
  if (!s || s.grocery || !slots || !s.slot_type || s.slot_type === 'none') return [];
  const ownBedroom = s.allowed_rooms.includes('own_bedroom');
  const wantBedroom = residentId.value && payer.value !== 'shared_fund' ? `bedroom_${residentId.value.replace(/-/g, '_')}` : '';
  const out: Array<{ id: string; name: string }> = [];
  for (const [room, map] of Object.entries(slots)) {
    const free = Object.values(map || {}).some((x) => x && !x.occupied && x.type === s.slot_type);
    if (!free) continue;
    const isBedroom = room.startsWith('bedroom_');
    const allowed = !s.allowed_rooms.length || s.allowed_rooms.includes(room) || (ownBedroom && isBedroom && (!wantBedroom || room === wantBedroom));
    if (allowed) out.push({ id: room, name: ROOM_NAME_MAP[room as RoomId] || room });
  }
  return out;
});
const slotOptions = computed(() => {
  const s = selected.value;
  const map = roomId.value ? store.shop?.slots?.[roomId.value] : null;
  if (!s || !map) return [];
  return Object.entries(map)
    .filter(([, v]) => v && !v.occupied && v.type === s.slot_type)
    .map(([k]) => k);
});

const payerOptions = computed(() => (selected.value ? allowedPayers(selected.value) : []));
const PAYER_LABEL: Record<ShopPayer, string> = { landlord: '房东赞助（不扣钱）', shared_fund: '动用公用基金', wallet: '居民钱包' };
/** 公区摆件归属固定为公用：不显示「送给」 */
const isSharedDecor = computed(() => selected.value?.shelf === 'decor_shared');
// Landlord-sponsored personal items must name a recipient (backend: landlord_needs_recipient); groceries only when kept private
const needsResident = computed(() => (selected.value ? buyNeedsResident(selected.value, payer.value, share.value) : false));
const canBuy = computed(() => {
  const s = selected.value;
  if (!s || busy.value || store.isViewer) return false;
  if (s.grocery && qtyInvalid.value) return false;
  if (needsResident.value && !residentId.value) return false;
  return true;
});

async function onBuy() {
  const s = selected.value;
  if (!s || !canBuy.value) return;
  busy.value = true;
  note.value = null;
  try {
    const body = buildBuyBody({
      item: s,
      qty: qty.value,
      share: share.value,
      payer: payer.value,
      residentId: residentId.value || undefined,
      roomId: roomId.value || undefined,
      slotKey: slotKey.value || undefined,
      maxQty: maxQty.value,
    });
    const res = await store.buyShopItem(body);
    note.value = { ok: res.ok, text: res.message };
    if (res.ok) void store.fetchShopCatalog();
  } finally {
    busy.value = false;
  }
}

function badgeOf(i: ShopItemView): string | null {
  if (i.grocery && i.stock_qty !== null) return `余 ${i.stock_qty}${i.unit}`;
  return null;
}
</script>

<template>
  <div class="shop ui-stack">
    <div class="ui-row search-row">
      <Search :size="14" class="ico" />
      <input v-model="query" class="ui-input grow" type="search" placeholder="搜索商品（名称或 item_key）" aria-label="搜索商品" />
    </div>

    <div v-if="shelves" class="chips" role="tablist" aria-label="货架">
      <button class="ui-chip-btn" :class="{ active: shelf === 'all' }" @click="shelf = 'all'">
        全部 <span class="cnt">{{ total }}</span>
      </button>
      <button v-for="s in shelves" :key="s.id" class="ui-chip-btn" :class="{ active: shelf === s.id }" @click="shelf = s.id">
        {{ s.label }} <span class="cnt">{{ s.count }}</span>
      </button>
    </div>

    <div class="ui-muted">显示 {{ filtered.length }} / {{ items.length }} 件</div>
    <div v-if="!items.length" class="ui-muted">商店目录暂时是空的（后端未连接或还没有商品）。</div>
    <div v-else-if="!filtered.length" class="ui-muted">没有符合条件的商品。</div>

    <div class="grid" role="listbox" aria-label="商品">
      <button
        v-for="i in filtered"
        :key="i.item_key"
        class="cell"
        :class="{ sel: i.item_key === selectedKey }"
        role="option"
        :aria-selected="i.item_key === selectedKey"
        @click="selectedKey = i.item_key"
      >
        <span class="c-top">
          <span v-if="i.custom_color" class="swatch" :style="{ background: i.custom_color }"></span>
          <span class="c-name">{{ i.name }}</span>
        </span>
        <span class="c-bot">
          <span class="ui-num price">{{ priceText(i) }}</span>
          <span v-if="badgeOfSale(i)?.kind === 'flash'" class="ui-tag bad flash" data-testid="flash-sale-badge">限时 -{{ i.flash_sale!.discount_pct }}% · {{ flashLeft(i) }}</span>
          <span v-else-if="badgeOfSale(i)?.kind === 'deal'" class="ui-tag warn">8折</span>
          <span v-if="badgeOf(i)" class="stock">{{ badgeOf(i) }}</span>
        </span>
      </button>
    </div>

    <div v-if="selected" class="ui-card form">
      <div class="ui-row head">
        <ShoppingBag :size="14" />
        <strong>{{ selected.name }}</strong>
        <span class="ui-tag">{{ selected.item_key }}</span>
        <span v-if="badgeOfSale(selected)?.kind === 'flash'" class="ui-tag bad">限时 -{{ selected.flash_sale!.discount_pct }}% 原价 ¥{{ selected.price }} · 剩 {{ flashLeft(selected) }}</span>
        <span v-else-if="badgeOfSale(selected)?.kind === 'deal'" class="ui-tag warn">8折 原价 ¥{{ selected.price }}</span>
      </div>

      <template v-if="selected.grocery">
        <div class="hint">{{ hintParts.join(' · ') }}</div>
        <div class="ui-row wrap">
          <label class="fld">
            数量
            <input v-model.number="qty" class="ui-input qty" type="number" min="1" :max="maxQty" step="1" />
          </label>
          <span v-if="qtyInvalid" class="ui-tag bad">一次最多 {{ maxQty }} 份</span>
        </div>
        <div class="ui-row wrap">
          <label class="radio"><input v-model="share" type="radio" :value="true" :disabled="payer === 'shared_fund'" /> 放公用</label>
          <label class="radio"><input v-model="share" type="radio" :value="false" :disabled="payer === 'shared_fund'" /> 贴名字私藏</label>
        </div>
      </template>
      <template v-else>
        <div v-if="selected.template_key" class="ui-row tpl">
          <span class="ui-muted">3D 模板</span>
          <span v-if="selected.custom_color" class="swatch big" :style="{ background: selected.custom_color }"></span>
          <strong>{{ templateLabel }}</strong>
          <span v-if="selected.custom_color" class="ui-muted">{{ selected.custom_color }}</span>
        </div>
        <div v-else class="ui-muted">{{ selected.slot_type && selected.slot_type !== 'none' ? '沿用原有模型渲染' : '消耗品 / 礼盒：不进房间，购买后直接入背包或立即生效' }}</div>
      </template>

      <div class="ui-row wrap">
        <label class="fld">
          付款
          <select v-model="payer" class="ui-select">
            <option v-for="p in payerOptions" :key="p" :value="p">{{ PAYER_LABEL[p] }}</option>
          </select>
        </label>
        <label v-if="needsResident || (!selected.grocery && !isSharedDecor && payer !== 'wallet')" class="fld">
          {{ payer === 'wallet' ? '买家' : selected.grocery ? '归属居民' : '送给' }}
          <select v-model="residentId" class="ui-select">
            <option value="">{{ needsResident ? '请选择居民' : '（不指定）' }}</option>
            <option v-for="r in residentOptions" :key="r.id" :value="r.id">{{ r.name }}</option>
          </select>
        </label>
      </div>

      <div v-if="!selected.grocery && roomOptions.length" class="ui-row wrap">
        <label class="fld">
          房间
          <select v-model="roomId" class="ui-select">
            <option value="">先放背包</option>
            <option v-for="r in roomOptions" :key="r.id" :value="r.id">{{ r.name }}</option>
          </select>
        </label>
        <label v-if="roomId" class="fld">
          槽位
          <select v-model="slotKey" class="ui-select">
            <option value="">自动选择</option>
            <option v-for="k in slotOptions" :key="k" :value="k">{{ k }}</option>
          </select>
        </label>
      </div>

      <button class="btn btn-primary buy" :disabled="!canBuy" @click="onBuy">
        {{ busy ? '购买中…' : `购买 ¥${lineTotal}${selected.grocery ? ` （${qty} × ¥${selected.today_price}）` : ''}` }}
      </button>
      <div v-if="note" class="note" :class="note.ok ? 'ok' : 'err'" role="status">{{ note.text }}</div>
      <div v-if="needsResident && !residentId" class="ui-muted">请先选一位居民</div>
      <div v-if="isSharedDecor" class="ui-muted">公区摆件：归公寓公用，不送给个人</div>
      <div v-if="selected.grocery && !share && payer === 'landlord'" class="ui-muted">私藏：{{ nameOf(residentId) }}</div>
    </div>
  </div>
</template>

<style scoped>
.search-row {
  position: relative;
}
.ico {
  position: absolute;
  left: 9px;
  color: var(--text-muted);
  pointer-events: none;
}
.grow {
  flex: 1;
  padding-left: 28px;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.cnt {
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}
.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  max-height: 300px;
  overflow-y: auto;
  padding-right: 2px;
}
.cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: 7px 9px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.9);
  cursor: pointer;
  content-visibility: auto;
  contain-intrinsic-size: 52px;
}
.cell.sel {
  border-color: var(--accent-teal);
  box-shadow: inset 0 0 0 1px var(--accent-teal);
}
.c-top,
.c-bot {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.c-name {
  font-size: 12.5px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.price {
  font-size: 12px;
  font-weight: 700;
}
.stock {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
}
.swatch {
  width: 11px;
  height: 11px;
  border-radius: 3px;
  border: 1px solid rgba(15, 23, 42, 0.18);
  flex: none;
}
.swatch.big {
  width: 16px;
  height: 16px;
}
.form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-left: 4px solid var(--accent-teal);
}
.head {
  flex-wrap: wrap;
}
.wrap {
  flex-wrap: wrap;
  gap: 10px;
}
.fld {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text-muted);
}
.qty {
  width: 64px;
}
.radio {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
}
.hint {
  font-size: 11.5px;
  color: #854d0e;
  background: #fff8db;
  border: 1px solid #fde68a;
  border-radius: 8px;
  padding: 5px 8px;
}
.buy {
  align-self: flex-start;
}
.note {
  font-size: 12px;
  font-weight: 600;
  padding: 5px 8px;
  border-radius: 8px;
}
.note.ok {
  background: #ecfdf5;
  color: #047857;
}
.note.err {
  background: #fef2f2;
  color: #b91c1c;
}
</style>
