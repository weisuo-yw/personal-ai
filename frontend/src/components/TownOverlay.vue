<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { BookOpen, Coffee, Compass, Home, MapPin, Music, Send, Signpost, Store, X } from 'lucide-vue-next';
import { mapExpressionToFace } from '@/api/normalize';
import type { ResidentId } from '@/api/types';
import Live2DPortraitSlot from '@/components/Live2DPortraitSlot.vue';
import type { NpcProjection, TownHoverInfo } from '@/scene/engine';
import { SLOT_VENUE_LABELS } from '@/scene/town/town-spec';
import { useWorldStore } from '@/stores/world';
import { portraitUrlFor } from '@/utils/asset-url';

const props = defineProps<{
  hover: TownHoverInfo | null;
  npcProjections: NpcProjection[];
}>();

const store = useWorldStore();

const BUILTIN_LABELS: Record<string, string> = {
  apartment: '合租公寓',
  front_yard: '前院小公园',
  cafe_corner: '街角咖啡馆',
  community_library: '社区图书馆 & 报刊亭',
  convenience_store: '24 小时便利店',
  signpost: '木路牌 & 探索空地',
  // Default slot buildings (and the v2.8 work sites on them): click-to-focus like the venues above
  ...SLOT_VENUE_LABELS,
};

const slotVenueOptions = Object.entries(SLOT_VENUE_LABELS).map(([id, label]) => ({ id, label }));

const dynamicVenues = computed(() =>
  store.venues.filter((v) => v.scene_template && v.scene_template !== 'builtin' && v.status !== 'pending'),
);

const hoverSummary = computed(() => {
  if (!props.hover) return null;
  const id = props.hover.venueId;
  const v = store.venues.find((x) => x.venue_id === id);
  const name = v?.name || BUILTIN_LABELS[id] || id;
  const count =
    id === 'apartment'
      ? store.residents.filter((r) => !r.outing && (!r.venue_id || r.venue_id === 'apartment')).length
      : v?.occupants?.length ?? store.residents.filter((r) => r.venue_id === id || r.outing?.venueId === id).length;
  let extra = '';
  if (id === 'cafe_corner') {
    const track = store.music?.rooms.cafe_corner?.track?.title;
    extra = track ? `正在播放 ${track}` : '千问咖啡师营业中';
  } else if (id === 'community_library') {
    const notes = store.learning?.recent_notes?.length ?? 0;
    extra = notes > 0 ? `今日热榜笔记 ${notes} 条` : '点击查看今日热榜';
  } else if (id === 'convenience_store') {
    extra = '关东煮 · 冷饮冰柜 · 24h 营业中';
  } else if (id === 'signpost') {
    extra = `已解锁 ${dynamicVenues.value.length} 处动态地点`;
  } else if (SLOT_VENUE_LABELS[id]) {
    extra = '点击聚焦观察';
  } else if (id === 'front_yard') {
    extra = `${store.worldWeather.city || '本地'} · ${store.worldWeather.temp_c ?? '--'}°C`;
  }
  return { name, count, extra };
});

const latestNpcLine = computed(() => {
  const first = store.npcDialogues[0];
  if (!first) return null;
  if (Date.now() - first.ts > 12_000) return null;
  return first;
});

const cafeDialogues = computed(() => store.npcDialogues.filter((d) => d.venue_id === 'cafe_corner'));
const cafeNpcFace = computed(() => {
  const latestNpc = cafeDialogues.value.find((d) => d.speaker === 'npc') || cafeDialogues.value[0];
  return mapExpressionToFace(latestNpc?.expression, 'happy');
});
const cafeTrack = computed(() => store.music?.rooms.cafe_corner?.track || null);
const libraryNotes = computed(() => store.learning?.recent_notes || []);
const storeOccupants = computed(() =>
  store.residents.filter((r) => r.venue_id === 'convenience_store' || r.outing?.venueId === 'convenience_store'),
);

const cafeResident = ref<ResidentId>('claude-a');
const cafeTopic = ref('');
const cafeBusy = ref(false);
const cafeFeedback = ref('');

watch(
  () => store.selectedVenueDrawer,
  (drawer) => {
    if (drawer === 'cafe') {
      cafeFeedback.value = '';
      void store.fetchVenueNpcDialogues('cafe_corner', 30);
    }
  },
  { immediate: true },
);

async function triggerCafeChat() {
  cafeBusy.value = true;
  cafeFeedback.value = '';
  try {
    const res = await store.triggerVenueNpcDialogue('cafe_corner', cafeResident.value, cafeTopic.value);
    cafeFeedback.value = res.message;
    if (res.ok) cafeTopic.value = '';
  } finally {
    cafeBusy.value = false;
  }
}

function onSelectVenue(e: Event) {
  const id = (e.target as HTMLSelectElement).value;
  if (id === 'L0_HUB') store.enterTownHub();
  else store.enterVenue(id);
}
</script>

<template>
  <!-- Top-left minimal breadcrumb + quick jump + cross-town resident tracker -->
  <div class="town-breadcrumb glass-pill">
    <button
      class="crumb-btn"
      :class="{ active: store.activeViewLevel === 'L0_HUB' }"
      title="返回 L0 小镇全景 (ESC)"
      @click="store.enterTownHub()"
    >
      <Compass :size="14" /> 小镇全景
    </button>
    <span class="sep">/</span>
    <select class="venue-select" :value="store.activeViewLevel === 'L0_HUB' ? 'L0_HUB' : store.activeVenueId" @change="onSelectVenue">
      <option value="L0_HUB">全景俯瞰 (L0)</option>
      <option value="apartment">合租公寓</option>
      <option value="front_yard">前院小公园</option>
      <option value="cafe_corner">街角咖啡馆</option>
      <option value="community_library">社区图书馆</option>
      <option value="convenience_store">24 小时便利店</option>
      <option v-for="sv in slotVenueOptions" :key="sv.id" :value="sv.id">{{ sv.label }}</option>
      <option v-for="dv in dynamicVenues" :key="dv.venue_id" :value="dv.venue_id">
        探索：{{ dv.name }}
      </option>
    </select>
    <button
      v-if="store.activeViewLevel === 'L1_VENUE' && (store.activeVenueId === 'cafe_corner' || store.activeVenueId === 'community_library' || store.activeVenueId === 'convenience_store')"
      type="button"
      class="crumb-btn active"
      title="打开当前场馆详情面板"
      @click="
        store.selectedVenueDrawer =
          store.activeVenueId === 'cafe_corner'
            ? 'cafe'
            : store.activeVenueId === 'community_library'
              ? 'library'
              : 'store'
      "
    >
      场馆详情
    </button>
    <span class="sep">·</span>
    <div class="avatar-trackers">
      <button
        v-for="r in store.residents"
        :key="r.resident_id"
        class="avatar-dot"
        :title="`跨场景追踪 ${r.name}（当前：${r.venue_id || r.outing?.venueId || r.room_id}）`"
        @click="store.focusResidentAcrossTown(r.resident_id)"
      >
        <img :src="portraitUrlFor(r.resident_id)" :alt="r.name" />
      </button>
    </div>
  </div>

  <!-- L0 Hover status bubble -->
  <div
    v-if="hover && hoverSummary && store.activeViewLevel === 'L0_HUB'"
    class="hover-tip glass-card"
    :style="{ left: `${hover.screenX}px`, top: `${hover.screenY}px` }"
  >
    <div class="tip-title">{{ hoverSummary.name }}</div>
    <div class="tip-meta">
      <span>{{ hoverSummary.count }} 人在内</span>
      <span v-if="hoverSummary.extra">· {{ hoverSummary.extra }}</span>
    </div>
  </div>

  <!-- NPC real-time 2.5D dialogue bubble (e.g., Qwen cafe barista) -->
  <template v-if="latestNpcLine && latestNpcLine.speaker === 'npc'">
    <div
      v-for="p in npcProjections.filter((x) => x.visible && x.npcId === latestNpcLine!.npc_id)"
      :key="p.npcId"
      class="npc-bubble glass-card"
      :style="{ left: `${p.screenX}px`, top: `${p.screenY}px` }"
    >
      <div class="npc-name">{{ p.name }}</div>
      <div class="npc-text">{{ latestNpcLine.text }}</div>
    </div>
  </template>

  <!-- Global lightweight toast -->
  <transition name="fade">
    <div v-if="store.toastMessage" class="town-toast glass-pill">{{ store.toastMessage }}</div>
  </transition>

  <!-- Cafe Bar Counter & Qwen Barista Drawer -->
  <aside v-if="store.selectedVenueDrawer === 'cafe'" class="side-drawer glass-card">
    <div class="drawer-header">
      <div class="head-row">
        <Coffee :size="16" />
        <div>
          <div class="title">街角咖啡馆 · 吧台与电台</div>
          <div class="sub">千问大小姐（Qwen）驻店营业中</div>
        </div>
      </div>
      <button class="btn btn-icon" @click="store.selectedVenueDrawer = null"><X :size="16" /></button>
    </div>
    <div class="drawer-body stack">
      <Live2DPortraitSlot
        resident-id="barista_01"
        name="千问咖啡师"
        accent="#4f67c7"
        :face="cafeNpcFace"
        :mood="20"
        :speech="cafeDialogues[0]?.text || '欢迎光临街角咖啡馆，今天想喝点什么？'"
        :speech-fresh="true"
      />
      <div class="info-card">
        <div class="sec"><Music :size="13" /> 黑胶电台当前曲目</div>
        <div v-if="cafeTrack" class="track-name">{{ cafeTrack.title }} · {{ cafeTrack.artist }}</div>
        <div v-else class="muted">当前黑胶机待机中（连接后端 music.mjs 自动播放真实音频流）</div>
      </div>
      <div v-if="!store.isViewer" class="info-card cafe-trigger">
        <div class="sec">吧台即时互动（POST /api/venues/cafe_corner/npc-dialogue）</div>
        <div class="cafe-form">
          <select v-model="cafeResident" class="cafe-input" aria-label="选择对话居民">
            <option v-for="r in store.residents" :key="r.resident_id" :value="r.resident_id">{{ r.name }}</option>
          </select>
          <input
            v-model="cafeTopic"
            class="cafe-input"
            type="text"
            placeholder="可选话题（如：手冲豆子 / 今天心情）"
            @keydown.enter="triggerCafeChat"
          />
          <button class="btn btn-primary cafe-send" :disabled="cafeBusy" @click="triggerCafeChat">
            <Send :size="13" /> {{ cafeBusy ? '对话中' : '聊一轮' }}
          </button>
        </div>
        <div v-if="cafeFeedback" class="cafe-fb">{{ cafeFeedback }}</div>
      </div>
      <div class="sec">吧台 NPC 对话记录（{{ cafeDialogues.length }}）</div>
      <div v-if="!cafeDialogues.length" class="muted">暂无最新咖啡馆对话记录。</div>
      <div v-for="d in cafeDialogues" :key="d.id" class="dialog-row">
        <strong>{{ d.speaker_name || d.speaker }}</strong>
        <span v-if="d.expression" class="expr-tag">{{ d.expression }}</span>
        <strong>：</strong>{{ d.text }}
      </div>
    </div>
  </aside>

  <!-- Community Library Hot-List Blackboard Drawer -->
  <aside v-if="store.selectedVenueDrawer === 'library'" class="side-drawer glass-card">
    <div class="drawer-header">
      <div class="head-row">
        <BookOpen :size="16" />
        <div>
          <div class="title">社区图书馆 · 今日热榜黑板</div>
          <div class="sub">RSS / 真实热榜摘要与居民学习笔记</div>
        </div>
      </div>
      <button class="btn btn-icon" @click="store.selectedVenueDrawer = null"><X :size="16" /></button>
    </div>
    <div class="drawer-body stack">
      <div v-if="!libraryNotes.length" class="muted">暂无最新抓取的热榜与学习笔记。</div>
      <div v-for="n in libraryNotes" :key="n.note_id" class="info-card">
        <div class="track-name">{{ n.title || n.topic }}</div>
        <div class="muted">{{ n.platform }} · 质量 {{ n.quality }} · +{{ n.xp }} XP</div>
        <div class="note-body">{{ n.body }}</div>
      </div>
    </div>
  </aside>

  <!-- 24h Convenience Store Drawer -->
  <aside v-if="store.selectedVenueDrawer === 'store'" class="side-drawer glass-card">
    <div class="drawer-header">
      <div class="head-row">
        <Store :size="16" />
        <div>
          <div class="title">24 小时便利店 · 关东煮与冷饮</div>
          <div class="sub">冷饮冰柜 · 关东煮/包子保温柜 · 零食货架 · 室外贩卖机</div>
        </div>
      </div>
      <button class="btn btn-icon" @click="store.selectedVenueDrawer = null"><X :size="16" /></button>
    </div>
    <div class="drawer-body stack">
      <div class="info-card">
        <div class="sec">店内状态</div>
        <div class="track-name">24 小时常开 · 全屋买菜盈余 ¥{{ store.extras.inventory.budget.disposable_surplus.toFixed(1) }}</div>
        <div class="muted">
          当前在店居民：{{ storeOccupants.length ? storeOccupants.map((r) => r.name).join('、') : '暂无（可随时散步进店买夜宵）' }}
        </div>
      </div>
      <div class="info-card">
        <div class="sec">常驻供应区域</div>
        <div class="muted">• 东门收银台：关东煮 / 热包子保温柜（ODEN &amp; BUN）</div>
        <div class="muted">• 西墙冷饮柜：5 联玻璃门饮料冰柜 &amp; 冰激凌</div>
        <div class="muted">• 中央双排货架 &amp; 窗边高脚快餐吧台 · 室外自动贩卖机</div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <button class="btn btn-primary" @click="store.overviewTab = 'inventory'; store.openDrawer('overview'); store.selectedVenueDrawer = null">
          查看冰箱与采购
        </button>
        <button class="btn" @click="store.showBlindboxModal = true; store.selectedVenueDrawer = null">
          空投零食盲盒
        </button>
      </div>
    </div>
  </aside>

  <!-- Signpost Dynamic Exploration Venues Picker -->
  <aside v-if="store.selectedVenueDrawer === 'signpost'" class="side-drawer glass-card">
    <div class="drawer-header">
      <div class="head-row">
        <Signpost :size="16" />
        <div>
          <div class="title">木路牌 · 已解锁探索地点</div>
          <div class="sub">零新增模型模板池（点击进入专属盒庭）</div>
        </div>
      </div>
      <button class="btn btn-icon" @click="store.selectedVenueDrawer = null"><X :size="16" /></button>
    </div>
    <div class="drawer-body stack">
      <div v-if="!dynamicVenues.length" class="muted">尚未解锁动态新地点，可在审批中心批准居民新发现的去处。</div>
      <button
        v-for="v in dynamicVenues"
        :key="v.venue_id"
        class="venue-card"
        @click="store.enterVenue(v.venue_id)"
      >
        <div class="v-top">
          <MapPin :size="14" />
          <strong>{{ v.name }}</strong>
          <span class="tpl-tag">{{ v.scene_template }}</span>
        </div>
        <div v-if="v.description" class="muted">{{ v.description }}</div>
        <div v-if="v.theme_palette && Object.keys(v.theme_palette).length" class="swatches">
          <span
            v-for="(hex, k) in v.theme_palette"
            :key="k"
            class="sw"
            :style="{ background: hex }"
            :title="`${k}: ${hex}`"
          ></span>
        </div>
      </button>
      <button class="btn" @click="store.enterVenue('apartment')"><Home :size="14" /> 返回合租公寓</button>
    </div>
  </aside>
</template>

<style scoped>
.town-breadcrumb {
  position: fixed;
  /* 顶栏第二行工具条（回公寓/总览/审批中心，top 57 + 高 36）之下，避免 L0 面包屑与之重叠 */
  top: 100px;
  left: 14px;
  z-index: 26;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  font-size: 12px;
}
@media (max-width: 768px) {
  .town-breadcrumb {
    top: 200px;
    max-width: calc(100vw - 28px);
    flex-wrap: wrap;
  }
}
.crumb-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  color: inherit;
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 999px;
}
.crumb-btn.active {
  background: rgba(15, 118, 110, 0.16);
  color: #0f766e;
}
.sep {
  opacity: 0.45;
}
.venue-select {
  border: none;
  background: transparent;
  font-size: 12px;
  font-weight: 700;
  color: inherit;
  cursor: pointer;
  outline: none;
}
.avatar-trackers {
  display: inline-flex;
  gap: 4px;
}
.avatar-dot {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1.5px solid rgba(15, 118, 110, 0.45);
  padding: 0;
  overflow: hidden;
  cursor: pointer;
  background: #fff;
}
.avatar-dot img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
}
.hover-tip {
  position: fixed;
  transform: translate(-50%, -120%);
  pointer-events: none;
  padding: 6px 11px;
  z-index: 30;
  white-space: nowrap;
}
.tip-title {
  font-size: 12.5px;
  font-weight: 700;
}
.tip-meta {
  font-size: 11px;
  color: var(--text-muted);
}
.npc-bubble {
  position: fixed;
  transform: translate(-50%, -115%);
  max-width: 240px;
  padding: 8px 11px;
  pointer-events: none;
  z-index: 29;
  border-left: 3px solid #4f67c7;
}
.npc-name {
  font-size: 11px;
  font-weight: 700;
  color: #4f67c7;
}
.npc-text {
  font-size: 12px;
  line-height: 1.4;
}
.town-toast {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 50;
  padding: 8px 16px;
  font-size: 13px;
  font-weight: 600;
}
.head-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.title {
  font-size: 15px;
  font-weight: 700;
}
.sub,
.muted {
  font-size: 12px;
  color: var(--text-muted);
}
.stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.info-card {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.86);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sec {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 700;
}
.track-name {
  font-size: 13px;
  font-weight: 700;
}
.note-body,
.dialog-row {
  font-size: 12.5px;
  line-height: 1.45;
  padding: 7px 9px;
  border-radius: 8px;
  background: #f8fafc;
}
.venue-card {
  text-align: left;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.9);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.v-top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.tpl-tag {
  margin-left: auto;
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: #e0f2fe;
  color: #0369a1;
  font-weight: 600;
}
.swatches {
  display: flex;
  gap: 5px;
}
.sw {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid rgba(0, 0, 0, 0.18);
}
.cafe-trigger {
  gap: 8px;
}
.cafe-form {
  display: grid;
  grid-template-columns: 96px 1fr auto;
  gap: 6px;
  align-items: center;
}
.cafe-input {
  height: 30px;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: #fff;
  font-size: 12px;
  min-width: 0;
}
.cafe-send {
  height: 30px;
  padding: 0 10px;
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.cafe-fb {
  font-size: 11.5px;
  color: #0f766e;
  font-weight: 600;
}
.expr-tag {
  display: inline-block;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(79, 103, 199, 0.12);
  color: #4f67c7;
  font-size: 10.5px;
  font-weight: 600;
}
</style>
