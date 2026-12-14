<script setup lang="ts">
import { computed, ref } from 'vue';
import { DoorOpen, Refrigerator, Search, ShoppingBasket, X } from 'lucide-vue-next';
import type { InventoryItemV2 } from '@/api/v2-types';
import { filterInventory, groceryIndex, INVENTORY_CATEGORIES } from '@/api/v26-normalize';
import { useWorldStore } from '@/stores/world';
import { formatBeijingTime, RESIDENT_META } from '@/utils/event-format';
import { formatSigned } from '@/utils/surplus';
import { formatCountdown } from '@/utils/time';

const store = useWorldStore();
const inv = computed(() => store.extras.inventory);

const ZONES: Array<{ value: string; label: string }> = [
  { value: 'all', label: '全部分区' },
  { value: 'fridge', label: '冰箱' },
  { value: 'pantry', label: '储物柜' },
  { value: 'living_room', label: '客厅' },
  { value: 'private', label: '私藏' },
  { value: 'hallway', label: '玄关' },
];
const zone = ref('all');
const owner = ref('all');
const showDoorLog = ref(false);

const owners = computed(() => {
  const set = new Set<string>();
  for (const i of inv.value.items) i.owners.forEach((o) => set.add(o));
  return Array.from(set);
});

const nameOf = (id: string) =>
  id === 'shared' ? '公用' : store.residents.find((r) => r.resident_id === id)?.name || RESIDENT_META[id as keyof typeof RESIDENT_META]?.name || id;

// v2.6: 115 kinds -> search + 4 category chips + "only in stock / abnormal" (default on)
const query = ref('');
const category = ref('all');
const onlyActive = ref(true);

const filtered = computed(() =>
  filterInventory(inv.value.items, { query: query.value, category: category.value, onlyActive: onlyActive.value })
    .filter((i) => zone.value === 'all' || i.zone === zone.value || i.zones.includes(zone.value))
    .filter((i) => owner.value === 'all' || i.owners.includes(owner.value))
    .sort((a, b) => a.surplus - b.surplus),
);

// One-tap restock only for items the shop's grocery shelves sell (landlord sponsor, shared stock, no money)
const groceryByKey = computed(() => groceryIndex(store.shopItems));
const restocking = ref<Record<string, boolean>>({});
const restockNote = ref<{ ok: boolean; text: string } | null>(null);
async function restock(item: InventoryItemV2, n: 1 | 3) {
  if (restocking.value[item.item_key]) return;
  restocking.value = { ...restocking.value, [item.item_key]: true };
  try {
    const res = await store.restockItem(item.item_key, n);
    restockNote.value = { ok: res.ok, text: res.message };
  } finally {
    const next = { ...restocking.value };
    delete next[item.item_key];
    restocking.value = next;
  }
}

/** Bar scale: max(2 × safety line, usable) so the safety tick sits mid-bar */
function barScale(i: InventoryItemV2): number {
  return Math.max(i.safety_stock * 2, i.usable_qty, 1);
}

function levelColor(i: InventoryItemV2): string {
  if (i.level === 'empty' || i.level === 'critical' || i.rotten_qty > 0) return '#dc2626';
  if (i.level === 'warn' || i.expiring_qty > 0) return '#d97706';
  return '#10b981';
}

function expiryText(i: InventoryItemV2): string | null {
  if (i.rotten_qty > 0) return `变质 ${i.rotten_qty}${i.unit}`;
  if (!i.earliest_expires_at) return null;
  const left = i.earliest_expires_at - Date.now();
  return left <= 0 ? '已过期' : `保质 ${formatCountdown(left)}`;
}

const surplus = computed(() => inv.value.budget.disposable_surplus);
const fridgePct = computed(() =>
  Math.min(100, Math.round((inv.value.fridge.used_slots / Math.max(1, inv.value.fridge.capacity)) * 100)),
);
</script>

<template>
  <div class="ui-stack">
    <div class="budget-banner" :class="surplus < 0 ? 'neg' : 'pos'">
      <div>
        <div class="bb-label"><ShoppingBasket :size="14" /> 买菜盈余</div>
        <div class="bb-value ui-num">{{ formatSigned(surplus) }} 元</div>
      </div>
      <div class="bb-sub">
        公用基金 ¥{{ inv.budget.shared_fund.toFixed(1) }} − 周日预留 ¥{{ inv.budget.weekly_utility_reserve }}
        <span v-if="inv.derived" class="ui-tag info">推导值</span>
      </div>
    </div>

    <div class="ui-card fridge-card">
      <div class="ui-row">
        <Refrigerator :size="15" />
        <strong>冰箱格数</strong>
        <span class="ui-num">{{ inv.fridge.used_slots }}/{{ inv.fridge.capacity }}</span>
        <span class="ui-tag">{{ inv.fridge.tier >= 2 ? '双开门' : '基础款' }}</span>
        <button class="ui-chip-btn door-btn" @click="showDoorLog = !showDoorLog">
          <DoorOpen :size="12" /> 开门日志 {{ inv.door_logs.length }}
        </button>
      </div>
      <div class="ui-track fridge-track">
        <div class="ui-fill" :style="{ width: `${fridgePct}%`, background: fridgePct >= 100 ? '#d97706' : '#0f766e' }"></div>
      </div>
      <div v-if="inv.sticky_note.show" class="sticky-preview">冰箱门便签：{{ inv.sticky_note.text.replace(/\n/g, ' · ') }}</div>
    </div>

    <transition name="slide">
      <div v-if="showDoorLog" class="door-drawer ui-card">
        <div class="ui-row door-head">
          <DoorOpen :size="14" /><strong>冰箱开门日志</strong>
          <button class="ui-chip-btn close" @click="showDoorLog = false"><X :size="12" /></button>
        </div>
        <div v-if="!inv.door_logs.length" class="ui-muted">
          {{ inv.fridge.has_door_log ? '暂无开门记录' : '基础冰箱没有开门抓包功能（众筹双开门冰箱后解锁）' }}
        </div>
        <div v-for="log in inv.door_logs" :key="log.id" class="door-row">
          <span class="ui-num door-time">{{ formatBeijingTime(log.created_at).text }}</span>
          <strong>{{ nameOf(log.actor_id) }}</strong>
          <span class="ui-muted">{{ log.note || log.action }}</span>
        </div>
      </div>
    </transition>

    <div class="ui-row search-row">
      <Search :size="14" class="ico" />
      <input v-model="query" class="ui-input grow" type="search" placeholder="搜索物品（名称或 item_key）" aria-label="搜索物品" />
    </div>
    <div class="cat-chips">
      <button class="ui-chip-btn" :class="{ active: category === 'all' }" @click="category = 'all'">全部品类</button>
      <button
        v-for="c in INVENTORY_CATEGORIES"
        :key="c.id"
        class="ui-chip-btn"
        :class="{ active: category === c.id }"
        @click="category = c.id"
      >
        {{ c.label }}
      </button>
    </div>
    <label class="only-toggle">
      <input v-model="onlyActive" type="checkbox" /> 仅看在库/异常
      <span class="ui-muted">显示 {{ filtered.length }} / {{ inv.items.length }}</span>
    </label>
    <div v-if="restockNote" class="restock-note" :class="restockNote.ok ? 'ok' : 'err'" role="status">{{ restockNote.text }}</div>

    <div class="filter-bar">
      <select v-model="zone" class="ui-select" aria-label="按分区筛选">
        <option v-for="z in ZONES" :key="z.value" :value="z.value">{{ z.label }}</option>
      </select>
      <select v-model="owner" class="ui-select" aria-label="按归属人筛选">
        <option value="all">全部归属</option>
        <option v-for="o in owners" :key="o" :value="o">{{ nameOf(o) }}</option>
      </select>
      <span class="ui-muted">按盈余从紧到松排序</span>
    </div>

    <div v-if="!filtered.length" class="ui-muted">
      该筛选下暂无库存。<template v-if="onlyActive && inv.items.length">关掉「仅看在库/异常」可查看全部 {{ inv.items.length }} 种。</template>
    </div>
    <div v-for="item in filtered" :key="item.item_key" class="item-card" :class="{ short: item.surplus < 0 }">
      <div class="item-head">
        <span class="item-name">{{ item.display_name }}</span>
        <span v-if="item.is_staple" class="ui-tag gold">主食</span>
        <span v-for="o in item.owners" :key="o" class="ui-tag" :class="o === 'shared' ? '' : 'info'">{{ nameOf(o) }}</span>
        <span class="item-qty ui-num">{{ item.usable_qty }}{{ item.unit }}</span>
      </div>
      <div class="ui-track item-track">
        <div class="ui-fill" :style="{ width: `${Math.min(100, (item.usable_qty / barScale(item)) * 100)}%`, background: levelColor(item) }"></div>
        <div
          v-if="item.safety_stock > 0"
          class="safety-tick"
          :style="{ left: `${(item.safety_stock / barScale(item)) * 100}%` }"
          :title="`安全线 ${item.safety_stock}${item.unit}`"
        ></div>
      </div>
      <div class="item-foot">
        <span class="ui-tag" :class="item.surplus < 0 ? 'bad' : 'good'">
          {{ item.surplus < 0 ? '缺口' : '盈余' }} {{ formatSigned(item.surplus) }}
        </span>
        <span v-if="item.days_left !== null" class="ui-muted ui-num">可撑 {{ item.days_left }} 天</span>
        <span v-if="expiryText(item)" class="ui-tag" :class="item.rotten_qty > 0 ? 'bad' : 'warn'">{{ expiryText(item) }}</span>
        <span v-if="item.last_activity" class="last-taker ui-muted">
          最近：{{ nameOf(item.last_activity.actor_id) }}
          {{ item.last_activity.delta_qty > 0 ? '+' : '' }}{{ item.last_activity.delta_qty }}
          <span v-if="item.last_activity.is_steal" class="ui-tag bad">偷吃</span>
        </span>
      </div>
      <div v-if="groceryByKey.has(item.item_key) && !store.isViewer" class="restock-row">
        <span class="ui-muted">商店补货</span>
        <button class="ui-chip-btn" :disabled="restocking[item.item_key]" @click="restock(item, 1)">+1</button>
        <button class="ui-chip-btn" :disabled="restocking[item.item_key]" @click="restock(item, 3)">+3</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.budget-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid;
}
.budget-banner.pos {
  background: #ecfdf5;
  border-color: #a7f3d0;
  color: #065f46;
}
.budget-banner.neg {
  background: #fef2f2;
  border-color: #fecaca;
  color: #991b1b;
}
.bb-label {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 700;
}
.bb-value {
  font-size: 20px;
  font-weight: 800;
}
.bb-sub {
  font-size: 11.5px;
  text-align: right;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}
.fridge-card .door-btn {
  margin-left: auto;
}
.fridge-track {
  margin-top: 8px;
}
.sticky-preview {
  margin-top: 8px;
  padding: 6px 9px;
  border-radius: 8px;
  background: #fff8db;
  border: 1px solid #fde68a;
  color: #854d0e;
  font-size: 11.5px;
}
.door-drawer {
  border-left: 4px solid #0f766e;
}
.door-head {
  margin-bottom: 6px;
}
.door-head .close {
  margin-left: auto;
  padding: 3px 6px;
}
.door-row {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-size: 12px;
  padding: 3px 0;
  border-top: 1px dashed var(--border-subtle);
}
.door-time {
  color: var(--text-muted);
  font-size: 11px;
}
.search-row {
  position: relative;
}
.search-row .ico {
  position: absolute;
  left: 9px;
  color: var(--text-muted);
  pointer-events: none;
}
.search-row .grow {
  flex: 1;
  padding-left: 28px;
}
.cat-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.only-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
}
.only-toggle .ui-muted {
  margin-left: auto;
}
.restock-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: -2px;
}
.restock-note {
  font-size: 12px;
  font-weight: 600;
  padding: 5px 8px;
  border-radius: 8px;
}
.restock-note.ok {
  background: #ecfdf5;
  color: #047857;
}
.restock-note.err {
  background: #fef2f2;
  color: #b91c1c;
}
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.item-card {
  padding: 9px 11px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.item-card.short {
  border-color: #fecaca;
}
.item-head {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.item-name {
  font-weight: 700;
  font-size: 13px;
}
.item-qty {
  margin-left: auto;
  font-weight: 700;
  font-size: 12.5px;
}
.safety-tick {
  position: absolute;
  top: -3px;
  width: 2px;
  height: 13px;
  background: #334155;
  border-radius: 1px;
}
.item-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.last-taker {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.slide-enter-active,
.slide-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.slide-enter-from,
.slide-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
</style>
