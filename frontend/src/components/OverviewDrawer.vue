<script setup lang="ts">
import { computed } from 'vue';
import { BookMarked, CalendarClock, Coins, Hammer, Languages, LayoutGrid, MessageSquareText, Music, Newspaper, Package, Smile, Trophy, X } from 'lucide-vue-next';
import CreationMindTab from '@/components/tabs/CreationMindTab.vue';
import CorpusTab from '@/components/tabs/CorpusTab.vue';
import CultureTab from '@/components/tabs/CultureTab.vue';
import CycleRulesTab from '@/components/tabs/CycleRulesTab.vue';
import DailyScoreTab from '@/components/tabs/DailyScoreTab.vue';
import EconomyCrowdfundTab from '@/components/tabs/EconomyCrowdfundTab.vue';
import InventorySurplusTab from '@/components/tabs/InventorySurplusTab.vue';
import LibraryTab from '@/components/tabs/LibraryTab.vue';
import MemeGalleryTab from '@/components/tabs/MemeGalleryTab.vue';
import SummaryTab from '@/components/tabs/SummaryTab.vue';
import TimelineTab from '@/components/tabs/TimelineTab.vue';
import TownDigestTab from '@/components/tabs/TownDigestTab.vue';
import { useWorldStore, type OverviewTab } from '@/stores/world';

const store = useWorldStore();

const TABS: Array<{ key: OverviewTab; label: string; icon: typeof LayoutGrid }> = [
  { key: 'summary', label: '总览', icon: LayoutGrid },
  { key: 'timeline', label: '全屋流水', icon: MessageSquareText },
  { key: 'inventory', label: '库存盈余', icon: Package },
  { key: 'score', label: '每日评分', icon: Trophy },
  { key: 'economy', label: '经济众筹', icon: Coins },
  { key: 'cycle', label: '周期公约', icon: CalendarClock },
  { key: 'culture', label: '音乐学习', icon: Music },
  { key: 'creation', label: '创作体检', icon: Hammer },
  { key: 'memes', label: '表情包', icon: Smile },
  { key: 'library', label: '图书馆', icon: BookMarked },
  { key: 'corpus', label: '语料库', icon: Languages },
  { key: 'digest', label: 'Gemini 旁路', icon: Newspaper },
];
/** Landlord-only tabs: corpus (real-user content digests) and the v2.7 Gemini sidecar panel */
const LANDLORD_ONLY: ReadonlySet<OverviewTab> = new Set<OverviewTab>(['corpus', 'digest']);
const visibleTabs = computed(() => TABS.filter((t) => !LANDLORD_ONLY.has(t.key) || !store.isViewer));

const subtitle = computed(() => {
  const inv = store.extras.inventory;
  const today = store.extras.dailyScores.today;
  return `冰箱 ${inv.fridge.used_slots}/${inv.fridge.capacity} · 今日 ${today ? `${today.house_grade} 级` : '评分中'}`;
});
</script>

<template>
  <aside v-if="store.showOverviewDrawer" class="side-drawer overview-drawer glass-card">
    <div class="drawer-header">
      <div class="head-title">
        <LayoutGrid :size="17" />
        <div>
          <div class="title">全屋生态总览</div>
          <div class="sub">{{ subtitle }}</div>
        </div>
      </div>
      <button class="btn btn-icon" @click="store.showOverviewDrawer = false">
        <X :size="16" />
      </button>
    </div>

    <nav class="tabs" role="tablist">
      <button
        v-for="t in visibleTabs"
        :key="t.key"
        class="tab-btn"
        role="tab"
        :aria-selected="store.overviewTab === t.key"
        :class="{ active: store.overviewTab === t.key }"
        @click="store.overviewTab = t.key"
      >
        <component :is="t.icon" :size="13" /> {{ t.label }}
      </button>
    </nav>

    <div class="drawer-body">
      <SummaryTab v-if="store.overviewTab === 'summary'" />
      <TimelineTab v-else-if="store.overviewTab === 'timeline'" />
      <InventorySurplusTab v-else-if="store.overviewTab === 'inventory'" />
      <DailyScoreTab v-else-if="store.overviewTab === 'score'" />
      <EconomyCrowdfundTab v-else-if="store.overviewTab === 'economy'" />
      <CycleRulesTab v-else-if="store.overviewTab === 'cycle'" />
      <CultureTab v-else-if="store.overviewTab === 'culture'" />
      <MemeGalleryTab v-else-if="store.overviewTab === 'memes'" />
      <LibraryTab v-else-if="store.overviewTab === 'library'" />
      <CorpusTab v-else-if="store.overviewTab === 'corpus' && !store.isViewer" />
      <TownDigestTab v-else-if="store.overviewTab === 'digest' && !store.isViewer" />
      <CreationMindTab v-else />
    </div>
  </aside>
</template>

<style scoped>
.overview-drawer {
  width: 500px;
}

.head-title {
  display: flex;
  align-items: center;
  gap: 10px;
}

.title {
  font-size: 15px;
  font-weight: 700;
}

.sub {
  font-size: 12px;
  color: var(--text-muted);
}

.tabs {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 2px;
  padding: 4px 8px 0;
  border-bottom: 1px solid var(--border-subtle);
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 7px 4px;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  border-radius: 8px 8px 0 0;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
  cursor: pointer;
  white-space: nowrap;
}

.tab-btn:hover {
  background: rgba(15, 118, 110, 0.06);
  color: var(--text-main);
}

.tab-btn.active {
  color: var(--accent-teal);
  border-bottom-color: var(--accent-teal);
  background: rgba(15, 118, 110, 0.08);
}

@media (max-width: 768px) {
  .overview-drawer {
    width: auto;
  }
}
</style>
