<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import {
  BellRing,
  Cloud,
  CloudFog,
  CloudRain,
  CloudSnow,
  Eye,
  EyeOff,
  FileCheck2,
  LayoutGrid,
  MapPinned,
  Monitor,
  Newspaper,
  Refrigerator,
  Settings,
  ShoppingBasket,
  Sliders,
  Sprout,
  Sun,
  Trophy,
  Wallet,
} from 'lucide-vue-next';
import MusicChip from '@/components/MusicChip.vue';
import QuotaUnlimitedBanner from '@/components/QuotaUnlimitedBanner.vue';
import { useWorldStore, type OverviewTab } from '@/stores/world';
import type { ResidentId } from '@/api/types';
import { pickActiveCrowdfund } from '@/api/v2-normalize';
import { formatSigned } from '@/utils/surplus';

const store = useWorldStore();
const bjTimeText = ref('');
let timer = 0;

function updateClock() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60_000;
  const bj =
    store.simulatedHour !== null
      ? (() => {
          const h = Math.floor(store.simulatedHour);
          const m = Math.floor((store.simulatedHour - h) * 60);
          return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} (模拟)`;
        })()
      : (() => {
          const d = new Date(utc + 8 * 3600_000);
          return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        })();
  bjTimeText.value = bj;
}

onMounted(() => {
  updateClock();
  timer = window.setInterval(updateClock, 2000);
});
onUnmounted(() => clearInterval(timer));

const statusDotColor = computed(() => {
  if (store.connectionMode === 'mock') return '#0ea5e9';
  if (store.wsStatus === 'connected') {
    if (store.latencyMs === null || store.latencyMs <= 80) return '#22c55e';
    if (store.latencyMs <= 200) return '#f59e0b';
    return '#ef4444';
  }
  if (store.wsStatus === 'connecting' || store.wsStatus === 'syncing') return '#f59e0b';
  return '#ef4444';
});

const statusLabel = computed(() => {
  if (store.connectionMode === 'mock') return 'Mock 模拟';
  if (store.wsStatus === 'connected') {
    return store.latencyMs !== null ? `${store.latencyMs}ms` : '已连接';
  }
  if (store.wsStatus === 'syncing') {
    return store.latencyMs !== null ? `对齐中 · ${store.latencyMs}ms` : '对齐中';
  }
  return '离线';
});

// ---- V2 capsules ----
const grocerySurplus = computed(() => store.extras.inventory.budget.disposable_surplus);
const fridge = computed(() => store.extras.inventory.fridge);
const fridgeFull = computed(() => fridge.value.used_slots >= fridge.value.capacity);
/** Yesterday's settled grade; falls back to today's preview before the first settlement */
const gradeInfo = computed(() => {
  const hist = store.extras.dailyScores.history;
  if (hist.length) return { grade: hist[hist.length - 1].house_grade, label: '昨日', preview: false };
  const t = store.extras.dailyScores.today;
  return t ? { grade: t.house_grade, label: '今日', preview: true } : null;
});
const crowdfund = computed(() => pickActiveCrowdfund(store.extras.upgrades));
/** v2.7：正式生效的导演事件优先，其次是最新日报标题；只给房东看 */
const digestCapsule = computed(() => {
  if (store.isViewer) return null;
  const clip = (t: string) => (t.length > 14 ? `${t.slice(0, 13)}…` : t);
  const dir = store.activeDirectorEvent;
  if (dir) {
    const label = dir.kind === 'flash_sale' ? '限时折扣' : '小镇旁白';
    const text = dir.kind === 'flash_sale' && dir.item_name ? `${dir.item_name} -${dir.discount_pct ?? 0}%` : dir.text;
    return { text: clip(text), title: `${label}：${dir.text}`, live: true };
  }
  const d = store.latestDigest;
  if (d) return { text: clip(d.headline), title: `小镇日报（${d.date}）：${d.headline}`, live: false };
  return null;
});
const isDesk = computed(() => store.appMode === 'desk');

function openTab(tab: OverviewTab) {
  store.overviewTab = tab;
  store.openDrawer('overview');
}

const povOptions: Array<{ value: 'god' | ResidentId; label: string }> = [
  { value: 'god', label: '上帝全景' },
  { value: 'claude-a', label: '克劳德A' },
  { value: 'claude-b', label: '克劳德B' },
  { value: 'gemini-c', label: '双子C' },
  { value: 'deepseek-d', label: '深寻D' },
];

function toggleOverview() {
  const next = !store.showOverviewDrawer;
  if (typeof store.openDrawer === 'function') {
    store.openDrawer(next ? 'overview' : null);
  } else {
    store.showOverviewDrawer = next;
    if (next) {
      store.showDraftDrawer = false;
      store.selectedResidentId = null;
      store.selectedRoomId = null;
    }
  }
}

function toggleDrafts() {
  const next = !store.showDraftDrawer;
  if (typeof store.openDrawer === 'function') {
    store.openDrawer(next ? 'draft' : null);
  } else {
    store.showDraftDrawer = next;
    if (next) {
      store.showOverviewDrawer = false;
      store.selectedResidentId = null;
      store.selectedRoomId = null;
    }
  }
}
</script>

<template>
  <header class="hud-top">
    <QuotaUnlimitedBanner />
    <!-- Left Status Capsule -->
    <div class="glass-pill capsule-left">
      <span class="status-item" :title="store.lastError || '连接状态'">
        <span class="badge-dot" :style="{ background: statusDotColor }"></span>
        <span>{{ statusLabel }}</span>
      </span>

      <span class="divider"></span>

      <span
        class="status-item"
        :title="
          store.worldWeather
            ? `${store.worldWeather.city || '本地'} · ${store.worldWeather.temp_c ?? '--'}°C · ${store.worldWeather.condition}`
            : '当前时间与天气'
        "
      >
        <Sun v-if="store.weather === 'sunny'" :size="15" />
        <Cloud v-else-if="store.weather === 'cloudy'" :size="15" />
        <CloudSnow v-else-if="store.weather === 'snowy'" :size="15" />
        <CloudFog v-else-if="store.weather === 'foggy'" :size="15" />
        <CloudRain v-else :size="15" />
        <span>{{ bjTimeText }}</span>
        <span v-if="typeof store.worldWeather?.temp_c === 'number'" class="hide-sm temp-tag">
          {{ Math.round(store.worldWeather.temp_c) }}°C
        </span>
      </span>

      <span class="divider"></span>

      <span
        class="status-item"
        :class="{ online: store.hostPresence?.status === 'online' }"
        :title="store.hostPresence?.activeAppLabel || store.hostPresence?.activeApp || '宿主机状态'"
      >
        <Monitor :size="14" />
        <span class="hide-xs">
          {{
            store.hostPresence?.status === 'online'
              ? `主机 · ${store.hostPresence.activeAppLabel || store.hostPresence.activeApp || '在线'}`
              : '主机离线'
          }}
        </span>
      </span>

      <template v-if="!isDesk">
        <span class="divider hide-xs"></span>

        <span class="status-item hide-xs" title="合租公用资金">
          <Wallet :size="14" />
          <span>¥{{ store.economy.shared_fund.toFixed(1) }}</span>
        </span>
      </template>
    </div>

    <!-- V2 capsules: grocery surplus / fridge slots / grade / crowdfunding -->
    <div v-if="!isDesk" class="capsule-row">
      <button
        class="glass-pill v2-cap"
        :class="grocerySurplus < 0 ? 'neg' : 'pos'"
        :title="`买菜盈余 = 公用基金 ¥${store.extras.inventory.budget.shared_fund.toFixed(1)} − 周日预留 ¥${store.extras.inventory.budget.weekly_utility_reserve}`"
        @click="openTab('inventory')"
      >
        <ShoppingBasket :size="13" />
        <span class="cap-label">买菜</span>
        <strong class="num">{{ formatSigned(grocerySurplus) }}</strong>
      </button>
      <button class="glass-pill v2-cap" :class="{ warn: fridgeFull }" title="冰箱已用格数" @click="openTab('inventory')">
        <Refrigerator :size="13" />
        <strong class="num">{{ fridge.used_slots }}/{{ fridge.capacity }}</strong>
      </button>
      <button v-if="gradeInfo" class="glass-pill v2-cap hide-sm" :title="`${gradeInfo.label}全屋评级`" @click="openTab('score')">
        <Trophy :size="13" />
        <span class="cap-label">{{ gradeInfo.label }}</span>
        <strong class="grade" :class="`g-${gradeInfo.grade}`">{{ gradeInfo.grade }}</strong>
      </button>
      <button v-if="crowdfund" class="glass-pill v2-cap cf hide-sm" :title="`众筹：${crowdfund.name}`" @click="openTab('economy')">
        <Sprout :size="13" />
        <span class="cf-name">{{ crowdfund.name }}</span>
        <span class="cf-track"><span :style="{ width: `${crowdfund.progress_pct}%` }"></span></span>
        <strong class="num">{{ crowdfund.progress_pct }}%</strong>
      </button>
      <button
        v-if="digestCapsule"
        class="glass-pill v2-cap hide-sm"
        :class="{ pos: digestCapsule.live }"
        :title="digestCapsule.title"
        data-testid="digest-hud-capsule"
        @click="openTab('digest')"
      >
        <Newspaper :size="13" />
        <span class="cap-label">{{ digestCapsule.text }}</span>
      </button>
      <MusicChip />
    </div>

    <!-- Desk mode: slim bar, just the draft badge -->
    <div v-if="isDesk" class="toolbar-right">
      <MusicChip compact />
      <button
        v-if="!store.isViewer"
        class="btn glass-pill-btn"
        :class="{ 'draft-alert': store.unreadDraftCount > 0 }"
        @click="store.openDrawer(store.showDraftDrawer ? null : 'draft')"
      >
        <BellRing v-if="store.unreadDraftCount > 0" :size="15" />
        <FileCheck2 v-else :size="15" />
        <span v-if="store.unreadDraftCount > 0" class="count-pill">{{ store.unreadDraftCount }}</span>
      </button>
      <button v-if="!store.isViewer" class="btn btn-icon" title="连接与性能设置" @click="store.showTokenModal = true">
        <Settings :size="16" />
      </button>
    </div>

    <!-- Right Quick Toolbar -->
    <div v-else class="toolbar-right">
      <button
        type="button"
        class="btn glass-pill-btn"
        :class="{ 'btn-primary': store.activeViewLevel === 'L0_HUB' }"
        title="切换小镇全景 (L0) / 公寓视图 (ESC)"
        @click="store.activeViewLevel === 'L0_HUB' ? store.enterVenue('apartment') : store.enterTownHub()"
      >
        <MapPinned :size="15" />
        <span>{{ store.activeViewLevel === 'L0_HUB' ? '回公寓' : '小镇' }}</span>
      </button>

      <button
        type="button"
        class="btn glass-pill-btn"
        :class="{ 'btn-primary': store.showOverviewDrawer }"
        title="查看全屋总览与对话流水 (快捷键 O)"
        @click="toggleOverview"
      >
        <LayoutGrid :size="15" />
        <span>总览</span>
      </button>

      <button
        v-if="!store.isViewer"
        type="button"
        class="btn glass-pill-btn"
        :class="{ 'draft-alert': store.unreadDraftCount > 0 }"
        @click="toggleDrafts"
      >
        <BellRing v-if="store.unreadDraftCount > 0" :size="15" />
        <FileCheck2 v-else :size="15" />
        <span>审批中心</span>
        <span v-if="store.unreadDraftCount > 0" class="count-pill">{{ store.unreadDraftCount }}</span>
      </button>

      <select v-model="store.povMode" class="pov-select glass-pill" aria-label="视角切换">
        <option v-for="opt in povOptions" :key="opt.value" :value="opt.value">
          视角：{{ opt.label }}
        </option>
      </select>

      <button
        v-if="store.connectionMode === 'mock' && !store.isViewer"
        type="button"
        class="btn btn-icon"
        title="Mock 剧场导演面板"
        @click="store.showDirectorPanel = !store.showDirectorPanel"
      >
        <Sliders :size="16" />
      </button>

      <button
        type="button"
        class="btn btn-icon"
        title="桌搭纯净模式 (快捷键 H)"
        @click="store.pureMode = !store.pureMode"
      >
        <EyeOff v-if="store.pureMode" :size="16" />
        <Eye v-else :size="16" />
      </button>

      <button v-if="!store.isViewer" type="button" class="btn btn-icon" title="连接与性能设置" @click="store.showTokenModal = true">
        <Settings :size="16" />
      </button>
    </div>
  </header>
</template>

<style scoped>
.hud-top {
  position: absolute;
  top: 12px;
  left: 14px;
  right: 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  pointer-events: none;
  z-index: 35;
  flex-wrap: wrap;
}

.capsule-left,
.toolbar-right {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.capsule-left {
  padding: 7px 14px;
  font-size: 13px;
  font-weight: 600;
}

.status-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.status-item.online {
  color: var(--accent-teal);
}

.capsule-row {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  margin-right: auto;
}

.v2-cap {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 11px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-main);
  cursor: pointer;
  white-space: nowrap;
}

.v2-cap .num {
  font-variant-numeric: tabular-nums;
}

.v2-cap .cap-label {
  color: var(--text-muted);
}

.v2-cap.pos .num {
  color: #047857;
}

.v2-cap.neg {
  border-color: #fecaca;
}

.v2-cap.neg .num {
  color: #b91c1c;
}

.v2-cap.warn {
  color: #b45309;
}

.grade {
  font-weight: 900;
}

.g-S {
  color: #a16207;
}
.g-A {
  color: #047857;
}
.g-B {
  color: #0f766e;
}
.g-C {
  color: #b45309;
}
.g-D {
  color: #b91c1c;
}

.cf-name {
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cf-track {
  width: 44px;
  height: 5px;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}

.cf-track > span {
  display: block;
  height: 100%;
  background: #0f766e;
}

.divider {
  width: 1px;
  height: 14px;
  background: var(--border-subtle);
}

.pov-select {
  height: 36px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
  cursor: pointer;
  outline: none;
}

.draft-alert {
  background: #fef3c7;
  border-color: #f59e0b;
  color: #92400e;
}

.count-pill {
  background: #dc2626;
  color: #fff;
  border-radius: 999px;
  padding: 1px 6px;
  font-size: 11px;
}

@media (max-width: 1180px) {
  .hide-sm {
    display: none;
  }
}

@media (max-width: 768px) {
  .hide-xs {
    display: none;
  }
  /* 窄屏：工具条允许折行，按钮文字不再被挤成竖排 */
  .toolbar-right {
    flex-wrap: wrap;
  }
  .toolbar-right .btn {
    white-space: nowrap;
  }
  .pov-select {
    height: 44px;
  }
}
</style>
