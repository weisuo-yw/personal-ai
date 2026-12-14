<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { BookLock, HeartHandshake, MessageCircle, Power, Shirt, Wallet, X } from 'lucide-vue-next';
import type { AccessorySlot, DiaryEntry, ResidentId } from '@/api/types';
import { mapExpressionToFace } from '@/api/normalize';
import Live2DPortraitSlot from '@/components/Live2DPortraitSlot.vue';
import WalletLedgerList from '@/components/WalletLedgerList.vue';
import LandlordChatPanel from '@/components/LandlordChatPanel.vue';
import { accessoriesForSlot } from '@/scene/avatar/accessories';
import { resolveExpression } from '@/scene/avatar/expression';
import { renderLookThumb } from '@/scene/avatar/look-painter';
import { isQuietNow, isStressed, isThoughtActive } from '@/scene/avatar/inner-life';
import { useWardrobeStore } from '@/stores/wardrobe';
import { useWorldStore } from '@/stores/world';
import { portraitUrlFor } from '@/utils/asset-url';
import { formatRoomEvent, RESIDENT_META, ROOM_NAME_MAP } from '@/utils/event-format';
import {
  displayActivity,
  goalProgress,
  HAPPINESS_PART_LABELS,
  HAPPINESS_PART_ORDER,
  happinessDrags,
  happinessLabel,
  shiftMinutesLeft,
} from '@/api/v28-work';
import {
  agoLabel,
  dopamineColor,
  dopamineKindLabel,
  dopamineLabel,
  feelingHints,
  moodBaseline,
  moodColor,
  moodDrift,
  moodLabel,
} from '@/api/emotion';

const store = useWorldStore();
const wardrobe = useWardrobeStore();
const activeTab = ref<'vitals' | 'chat' | 'diaries' | 'relations' | 'wardrobe' | 'wallet'>('vitals');
const diaries = ref<DiaryEntry[]>([]);
const loadingDiaries = ref(false);

const resident = computed(() =>
  store.residents.find((r) => r.resident_id === store.selectedResidentId) || null,
);

watch(
  () => [store.selectedResidentId, activeTab.value] as const,
  async ([id, tab]) => {
    if (!id || tab !== 'diaries') return;
    loadingDiaries.value = true;
    try {
      diaries.value = await store.fetchDiaries(id);
    } finally {
      loadingDiaries.value = false;
    }
  },
  { immediate: true },
);

// Wardrobe: what she wears (backend appearance wins) + what the local wardrobe may pick
const worn = computed(() => (resident.value ? wardrobe.effective(resident.value, store.shop) : null));
const choosable = computed(() => (resident.value ? wardrobe.choosable(resident.value.resident_id, store.shop) : { outfits: [], accessories: [] }));
const localPick = computed(() => (resident.value ? wardrobe.localFor(resident.value.resident_id) : null));
/** Wardrobe chip thumbnails: idle frame 0 recoloured with each look (rendered in the browser, cached) */
const lookThumbs = ref<Record<string, string>>({});
watch(
  () => [resident.value?.resident_id, activeTab.value] as const,
  ([id, tab]) => {
    if (!id || tab !== 'wardrobe') return;
    for (const lookId of [null, ...wardrobe.outfitsFor(id).map((o) => o.id)]) {
      const key = `${id}|${lookId ?? ''}`;
      if (lookThumbs.value[key]) continue;
      void renderLookThumb(id, lookId).then((url) => {
        if (url) lookThumbs.value = { ...lookThumbs.value, [key]: url };
      });
    }
  },
  { immediate: true },
);
const thumbFor = (lookId: string | null) => (resident.value ? lookThumbs.value[`${resident.value.resident_id}|${lookId ?? ''}`] : undefined);
const SLOT_LABELS: Array<{ slot: AccessorySlot; label: string }> = [
  { slot: 'head_top', label: '头顶' },
  { slot: 'hair_side', label: '发侧' },
  { slot: 'back_halo', label: '光环' },
];
const slotItems = (slot: AccessorySlot) => accessoriesForSlot(slot).filter((a) => choosable.value.accessories.includes(a.id));
const pickOutfit = (id: string | null) => resident.value && wardrobe.setOutfit(resident.value.resident_id, id);
const pickAccessory = (slot: AccessorySlot, id: string | null) => resident.value && wardrobe.setAccessory(resident.value.resident_id, slot, id);

const portraitUrl = computed(() => (resident.value ? portraitUrlFor(resident.value.resident_id) : ''));
/** claude-b's portrait is claude-a's art + CSS hue */
const portraitHueB = computed(() => resident.value?.resident_id === 'claude-b');

// Live speech bubble: the resident's latest line, "fresh" for 12s after it was said
const nowMs = ref(Date.now());
const tick = window.setInterval(() => {
  nowMs.value = Date.now();
}, 2000);
onUnmounted(() => clearInterval(tick));

const latestSpeech = computed(() => {
  const id = resident.value?.resident_id;
  if (!id) return null;
  const ev = store.recentEvents.find((e) => e.actor_id === id && /speak/.test(e.event_type));
  if (!ev) return null;
  const f = formatRoomEvent(ev);
  let expression: string | null = null;
  if (ev.metadata_json) {
    try {
      const m = typeof ev.metadata_json === 'string' ? JSON.parse(ev.metadata_json) : ev.metadata_json;
      if (m && typeof m === 'object' && typeof (m as Record<string, unknown>).expression === 'string') {
        expression = String((m as Record<string, unknown>).expression);
      }
    } catch {
      // ignore malformed metadata
    }
  }
  return { text: f.content, ts: f.timestampMs, expression };
});
const speechFresh = computed(() => (latestSpeech.value ? nowMs.value - latestSpeech.value.ts < 12_000 : false));
const face = computed(() => {
  const base = resident.value ? resolveExpression(resident.value, null) : 'neutral';
  if (speechFresh.value && latestSpeech.value?.expression) {
    return mapExpressionToFace(latestSpeech.value.expression, base);
  }
  return base;
});
const accentOf = (id: ResidentId) => RESIDENT_META[id]?.accent || '#0f766e';

// Inner drive (all optional: an older backend simply hides this section)
const traitTags = computed(() => (resident.value?.temperament?.trait_tags || []).filter((t) => typeof t === 'string' && t.trim()));
const intentions = computed(() => (Array.isArray(resident.value?.open_intentions) ? resident.value!.open_intentions! : []));
const stressValue = computed(() => (typeof resident.value?.stress === 'number' ? Math.round(resident.value.stress) : null));
const stressed = computed(() => isStressed(resident.value?.stress));
const quietNow = computed(() => (resident.value ? isQuietNow(resident.value.quiet_until, resident.value.activity, nowMs.value) : false));
const quietLeftMin = computed(() => {
  const until = Number(resident.value?.quiet_until);
  return quietNow.value && Number.isFinite(until) ? Math.max(1, Math.round((until - nowMs.value) / 60_000)) : 0;
});
const thoughtText = computed(() => {
  const r = resident.value;
  return r && isThoughtActive(r.inner_thought, r.activity, nowMs.value) ? r.inner_thought!.text : '';
});
// Music taste / learning levels (only when the backend sends snapshot.music / snapshot.learning)
const tasteRow = computed(() => store.music?.taste.find((t) => t.resident_id === resident.value?.resident_id) || null);
const learnRow = computed(() => store.learning?.residents.find((l) => l.resident_id === resident.value?.resident_id) || null);
const hasInnerLife = computed(
  () => traitTags.value.length > 0 || intentions.value.length > 0 || stressValue.value !== null || quietNow.value || !!thoughtText.value,
);
/** tension arrives as 0-100 (or 0-1): shown as a percentage bar */
const tensionPct = (t: number | undefined) => (typeof t === 'number' && Number.isFinite(t) ? Math.round(Math.max(0, Math.min(100, t <= 1 ? t * 100 : t))) : null);

const nameOf = (id: string) => store.residents.find((r) => r.resident_id === id)?.name || id;

// v2.8 work & happiness (all optional: an older backend simply hides this section)
const happiness = computed(() => (typeof resident.value?.happiness === 'number' ? Math.round(resident.value.happiness) : null));
const happinessParts = computed(() =>
  HAPPINESS_PART_ORDER.filter((k) => typeof resident.value?.happiness_parts?.[k] === 'number').map((k) => ({
    key: k,
    label: HAPPINESS_PART_LABELS[k],
    val: Math.round(resident.value!.happiness_parts![k] as number),
  })),
);
const happinessDragLabels = computed(() => happinessDrags(resident.value?.happiness_parts).map((k) => HAPPINESS_PART_LABELS[k]));
const lifeGoal = computed(() => resident.value?.life_goal ?? null);
const lifeGoalPct = computed(() => {
  const p = goalProgress(lifeGoal.value, resident.value?.pocket_money ?? 0);
  return p === null ? null : Math.round(p * 100);
});
const shift = computed(() => resident.value?.work ?? null);
const shiftLeftMin = computed(() => shiftMinutesLeft(shift.value, nowMs.value));
const venueNameOf = (id: string) => store.venues.find((v) => v.venue_id === id)?.name || id;
/** Header location: the town venue she is at, else her room */
const placeLabel = computed(() => {
  const r = resident.value;
  if (!r) return '';
  if (r.venue_id && r.venue_id !== 'apartment') return venueNameOf(r.venue_id);
  return ROOM_NAME_MAP[r.room_id] || r.room_id;
});
const hasWorkLife = computed(() => happiness.value !== null || !!lifeGoal.value || !!shift.value);

// 情绪：心情（-50~50，回落到幸福感决定的基线）+ 多巴胺劲头（0-100，40 分钟回落到自己的基线）
const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}`;
const moodNow = computed(() => Math.max(-50, Math.min(50, Number(resident.value?.mood ?? 0))));
const moodBase = computed(() => moodBaseline(resident.value?.happiness));
const moodTrend = computed(() => moodDrift(moodNow.value, moodBase.value));
const moodTrendText = computed(() => {
  if (moodBase.value === null || !moodTrend.value) return '';
  if (moodTrend.value === 'steady') return '稳在常态附近';
  return `正往 ${signed(moodBase.value)} ${moodTrend.value === 'up' ? '回升' : '回落'}`;
});
/** 心情条：0 在正中，填充从中线画到当前值 */
const moodFillStyle = computed(() => {
  const pos = (moodNow.value + 50) / 100;
  const left = Math.min(0.5, pos);
  return { left: `${left * 100}%`, width: `${Math.abs(pos - 0.5) * 100}%`, background: moodColor(moodNow.value) };
});
const pctOfMood = (m: number) => `${((Math.max(-50, Math.min(50, m)) + 50) / 100) * 100}%`;
const dopamine = computed(() => (typeof resident.value?.dopamine === 'number' ? resident.value.dopamine : null));
const dopamineBase = computed(() => (typeof resident.value?.dopamine_baseline === 'number' ? resident.value.dopamine_baseline : null));
const dopamineText = computed(() =>
  dopamine.value === null ? '' : resident.value?.dopamine_label || dopamineLabel(dopamine.value, dopamineBase.value ?? undefined),
);
const anticipation = computed(() => resident.value?.anticipation || []);
const dopamineLast = computed(() => {
  const l = resident.value?.dopamine_last;
  if (!l || Math.abs(l.delta) < 0.05) return null;
  return { text: dopamineKindLabel(l.kind), delta: l.delta, ago: agoLabel(l.at, nowMs.value), up: l.delta > 0 };
});
const feelings = computed(() => (resident.value ? feelingHints(resident.value) : []));
/** 0-100 -> hue from warm red (sad) to green (happy) */
const happinessColor = (v: number) => `hsl(${Math.round(Math.max(0, Math.min(100, v)) * 1.3)}, 62%, 46%)`;
</script>

<template>
  <aside v-if="resident" class="side-drawer glass-card">
    <div class="drawer-header">
      <div class="res-head">
        <img
          :src="portraitUrl"
          :alt="resident.name"
          class="portrait-thumb"
          :class="{ 'hue-b': portraitHueB }"
        />
        <div>
          <div class="res-name">{{ resident.name }}</div>
          <div class="res-sub">{{ placeLabel }} · {{ displayActivity(resident.activity) }}</div>
        </div>
      </div>

      <div class="head-actions">
        <button
          v-if="!store.isViewer"
          class="btn btn-icon"
          :class="resident.enabled ? 'btn-primary' : 'btn-danger'"
          :title="resident.enabled ? '点击暂停居民' : '点击唤醒居民'"
          @click="store.toggleResidentEnabled(resident.resident_id, !resident.enabled)"
        >
          <Power :size="15" />
        </button>
        <button class="btn btn-icon" @click="store.selectedResidentId = null">
          <X :size="16" />
        </button>
      </div>
    </div>

    <div class="tabs">
      <button class="tab-btn" :class="{ active: activeTab === 'vitals' }" @click="activeTab = 'vitals'">
        状态与账本
      </button>
      <button
        v-if="!store.isViewer"
        class="tab-btn"
        :class="{ active: activeTab === 'chat' }"
        data-testid="chat-tab"
        @click="activeTab = 'chat'"
      >
        <MessageCircle :size="13" /> 私聊
      </button>
      <button class="tab-btn" :class="{ active: activeTab === 'diaries' }" @click="activeTab = 'diaries'">
        <BookLock :size="13" /> 偷看日记
      </button>
      <button class="tab-btn" :class="{ active: activeTab === 'relations' }" @click="activeTab = 'relations'">
        <HeartHandshake :size="13" /> 主观关系
      </button>
      <button class="tab-btn" :class="{ active: activeTab === 'wardrobe' }" data-testid="wardrobe-tab" @click="activeTab = 'wardrobe'">
        <Shirt :size="13" /> 衣柜
      </button>
      <button class="tab-btn" :class="{ active: activeTab === 'wallet' }" data-testid="wallet-tab" @click="activeTab = 'wallet'">
        <Wallet :size="13" /> 钱包
      </button>
    </div>

    <div class="drawer-body">
      <Live2DPortraitSlot
        class="portrait-block"
        :resident-id="resident.resident_id"
        :name="resident.name"
        :accent="accentOf(resident.resident_id)"
        :face="face"
        :mood="resident.mood"
        :speech="latestSpeech?.text || null"
        :speech-fresh="speechFresh"
      />
      <div v-if="activeTab === 'vitals'" class="stack">
        <div class="stat-row" v-for="bar in [
          { label: '精力', val: resident.energy, color: '#10b981' },
          { label: '饱腹', val: resident.hunger, color: '#f59e0b' },
          { label: '社交', val: resident.social, color: '#3b82f6' },
          { label: '无聊', val: resident.boredom, color: '#8b5cf6' },
        ]" :key="bar.label">
          <span class="stat-label">{{ bar.label }}</span>
          <div class="bar-track">
            <div class="bar-fill" :style="{ width: `${bar.val}%`, background: bar.color }"></div>
          </div>
          <span class="stat-num">{{ Math.round(bar.val) }}</span>
        </div>

        <div class="inner-card emo-card" data-testid="emotion">
          <div class="happy-head">
            <span class="inner-title">心情</span>
            <span class="happy-num" :style="{ color: moodColor(moodNow) }" data-testid="mood-value">{{ signed(moodNow) }}</span>
            <span class="happy-label">{{ moodLabel(moodNow) }}</span>
            <span
              v-if="moodTrendText"
              class="emo-trend"
              :class="moodTrend"
              title="心情是快变量：好事坏事会推高拉低，然后按 4 小时半衰期回到由幸福感决定的常态"
            >{{ moodTrend === 'up' ? '↗' : moodTrend === 'down' ? '↘' : '→' }} {{ moodTrendText }}</span>
          </div>
          <div class="emo-track mood-track" :title="`心情 ${signed(moodNow)}（-50 ~ +50）`">
            <span class="mood-mid"></span>
            <span class="emo-fill" :style="moodFillStyle"></span>
            <span v-if="moodBase !== null" class="emo-tick" :style="{ left: pctOfMood(moodBase) }" :title="`常态 ${signed(moodBase)}`"></span>
          </div>

          <template v-if="dopamine !== null">
            <div class="happy-head emo-gap" data-testid="dopamine">
              <span class="inner-title">劲头</span>
              <span class="happy-num" :style="{ color: dopamineColor(dopamine) }" data-testid="dopamine-value">{{ Math.round(dopamine) }}</span>
              <span class="dopa-chip" :style="{ color: dopamineColor(dopamine), borderColor: dopamineColor(dopamine) }">{{ dopamineText }}</span>
              <span class="emo-aside" title="多巴胺：有好事会冲高，然后按 40 分钟半衰期回到基线；基线随幸福感、压力、无聊和盼头浮动">多巴胺</span>
            </div>
            <div class="emo-track" :title="`多巴胺 ${Math.round(dopamine)} / 100`">
              <span class="emo-fill" :style="{ left: '0%', width: `${dopamine}%`, background: dopamineColor(dopamine) }"></span>
              <span v-if="dopamineBase !== null" class="emo-tick" :style="{ left: `${dopamineBase}%` }" :title="`基线 ${Math.round(dopamineBase)}`"></span>
            </div>
            <div class="emo-sub">
              <span v-if="dopamineBase !== null">基线 {{ Math.round(dopamineBase) }}</span>
              <span v-if="dopamineLast" class="dopa-last" :class="{ up: dopamineLast.up }" data-testid="dopamine-last">
                {{ dopamineLast.ago }}：{{ dopamineLast.text }} {{ dopamineLast.up ? '+' : '' }}{{ dopamineLast.delta.toFixed(1) }}
              </span>
            </div>
            <div v-if="anticipation.length" class="inner-sec" data-testid="anticipation">
              <div class="inner-label">盼头</div>
              <div v-for="a in anticipation" :key="a" class="ant-line">{{ a }}</div>
            </div>
          </template>

          <div v-for="f in feelings" :key="f" class="feel-line">{{ f }}</div>
        </div>

        <div v-if="hasWorkLife" class="inner-card happy-card" data-testid="work-happiness">
          <div v-if="happiness !== null" class="happy-head">
            <span class="inner-title">幸福感</span>
            <span class="happy-num" :style="{ color: happinessColor(happiness) }">{{ happiness }}</span>
            <span class="happy-label">{{ happinessLabel(happiness) }}</span>
          </div>
          <div v-if="happiness !== null" class="bar-track happy-track">
            <div class="bar-fill" :style="{ width: `${happiness}%`, background: happinessColor(happiness) }"></div>
          </div>
          <div v-if="happinessDragLabels.length" class="drag-line">拖后腿：{{ happinessDragLabels.map((l) => `不够${l}`).join('、') }}</div>
          <div v-if="happinessParts.length" class="part-grid" data-testid="happiness-parts">
            <div v-for="part in happinessParts" :key="part.key" class="part-row">
              <span class="part-label">{{ part.label }}</span>
              <span class="part-track"><span class="part-fill" :class="{ low: part.val < 50 }" :style="{ width: `${part.val}%` }"></span></span>
            </div>
          </div>
          <div v-if="shift" class="shift-line" data-testid="work-shift">
            正在上班：{{ shift.job_name }}
            <template v-if="shiftLeftMin !== null">· {{ shiftLeftMin > 0 ? `约 ${shiftLeftMin} 分钟后下班` : '马上下班' }}</template>
          </div>
          <div v-if="lifeGoal" class="inner-sec" data-testid="life-goal">
            <div class="inner-label">{{ lifeGoal.status === 'achieved' ? '刚实现的心愿' : '心愿' }}</div>
            <div class="goal-row">
              <span class="goal-title">{{ lifeGoal.title }}</span>
              <span v-if="lifeGoal.status === 'achieved'" class="goal-done">已实现</span>
              <span v-else class="goal-amt">¥{{ resident.pocket_money.toFixed(0) }} / ¥{{ lifeGoal.target }}</span>
            </div>
            <div v-if="lifeGoal.note" class="goal-note">{{ lifeGoal.note }}</div>
            <div v-if="lifeGoal.status === 'active' && lifeGoalPct !== null" class="intent-tension goal-track">
              <span class="intent-fill" :style="{ width: `${lifeGoalPct}%`, background: '#10b981' }"></span>
            </div>
          </div>
        </div>

        <div v-if="hasInnerLife" class="inner-card" :class="{ stressed }" data-testid="inner-life">
          <div class="inner-head">
            <span class="inner-title">内心状态</span>
            <span v-if="quietNow" class="quiet-chip">🔕 安静期 · 约 {{ quietLeftMin }} 分钟</span>
          </div>
          <div v-if="stressValue !== null" class="stress-row">
            <span class="stat-label">压力</span>
            <div class="bar-track">
              <div class="bar-fill" :style="{ width: `${stressValue}%`, background: stressed ? '#f97316' : '#94a3b8' }"></div>
            </div>
            <span class="stat-num">{{ stressValue }}</span>
          </div>
          <div v-if="stressed" class="stress-hint">有点焦躁，最好别去招惹她</div>
          <div v-if="thoughtText" class="thought-line">💭 {{ thoughtText }}</div>
          <div v-if="traitTags.length" class="inner-sec">
            <div class="inner-label">气质</div>
            <div class="tag-list">
              <span v-for="tag in traitTags" :key="tag" class="trait-tag">{{ tag }}</span>
            </div>
          </div>
          <div v-if="intentions.length" class="inner-sec">
            <div class="inner-label">惦记着</div>
            <div v-for="it in intentions" :key="it.id" class="intent-row">
              <span class="intent-topic">{{ it.topic }}</span>
              <span v-if="tensionPct(it.tension) !== null" class="intent-tension" :title="`牵挂程度 ${tensionPct(it.tension)}`">
                <span class="intent-fill" :style="{ width: `${tensionPct(it.tension)}%` }"></span>
              </span>
            </div>
          </div>
        </div>

        <div class="info-box">
          <div v-if="tasteRow || learnRow" data-testid="culture-levels">
            <template v-if="tasteRow">音乐品味 <strong>Lv.{{ tasteRow.level }}</strong></template>
            <template v-if="tasteRow && learnRow"> · </template>
            <template v-if="learnRow">学习 <strong>Lv.{{ learnRow.level }}</strong>（今日 {{ learnRow.notes_today }} 篇笔记）</template>
          </div>
          <div>零花钱余额：<strong>¥{{ resident.pocket_money.toFixed(1) }}</strong></div>
          <div v-if="resident.quota?.provider === 'claude_bridge'">
            Claude 5h 窗口占用：
            <strong>
              {{ resident.quota.window_5h_pct ?? 0 }}%
              <template v-if="resident.quota.limit">
                ({{ resident.quota.count ?? 0 }}/{{ resident.quota.limit }})
              </template>
            </strong>
            <span v-if="resident.quota.soft_braked" class="warn-tag">软刹车中</span>
          </div>
          <div v-else-if="resident.quota">
            今日算力支出：
            <strong>
              ${{ (resident.quota.daily_spent_usd ?? 0).toFixed(4) }} /
              ${{ (resident.quota.daily_limit_usd ?? 0).toFixed(2) }}
            </strong>
            <span v-if="store.quotaUnlimitedNow" class="warn-tag" title="房东已暂停额度限制，花费可能超过原日预算">限制已暂停</span>
            <div v-if="resident.quota.official_balance_text">
              官方账户余额：<strong>{{ resident.quota.official_balance_text }}</strong>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="activeTab === 'diaries'" class="stack">
        <div v-if="loadingDiaries" class="muted">正在翻看床头日记本...</div>
        <div v-else-if="!diaries.length" class="muted">今天还没有写下私有日记。</div>
        <div v-for="d in diaries" :key="d.id" class="diary-card">
          <div class="diary-meta">
            <span class="pill">{{ d.memory_type }}</span>
            <span>重要度 {{ d.importance }}/10</span>
          </div>
          <p class="diary-text">{{ d.content }}</p>
        </div>
      </div>

      <LandlordChatPanel
        v-else-if="activeTab === 'chat'"
        :resident-id="resident.resident_id"
        :name="resident.name"
        :enabled="resident.enabled"
      />

      <WalletLedgerList
        v-else-if="activeTab === 'wallet'"
        class="stack"
        :resident-id="resident.resident_id"
        :balance="resident.pocket_money"
      />

      <div v-else-if="activeTab === 'wardrobe'" class="stack" data-testid="wardrobe">
        <div v-if="worn?.source === 'server'" class="sync-note">
          现在的穿着由生态缸同步；你在这里的选择会先存着，后端不再指定时生效。
        </div>
        <div class="ward-sec">
          <div class="inner-label">服装</div>
          <div class="chip-grid">
            <button
              class="ward-chip outfit-chip"
              :class="{ active: !localPick?.outfit_id }"
              data-testid="outfit-default"
              @click="pickOutfit(null)"
            >
              <img v-if="thumbFor(null)" :src="thumbFor(null)" alt="" class="outfit-thumb" />
              默认服装
            </button>
            <button
              v-for="o in choosable.outfits"
              :key="o.id"
              class="ward-chip outfit-chip"
              :class="{ active: localPick?.outfit_id === o.id }"
              :data-testid="`outfit-${o.id}`"
              @click="pickOutfit(o.id)"
            >
              <img v-if="thumbFor(o.id)" :src="thumbFor(o.id)" alt="" class="outfit-thumb" />
              <span v-else class="outfit-swatch" :style="{ background: o.swatch }" />
              {{ o.name }}
            </button>
          </div>
          <div v-if="!choosable.outfits.length" class="muted small">还没有可换的造型（商店里还没买到）。</div>
        </div>
        <div v-for="row in SLOT_LABELS" :key="row.slot" class="ward-sec">
          <div class="inner-label">{{ row.label }}</div>
          <div class="chip-grid">
            <button
              class="ward-chip"
              :class="{ active: !localPick?.accessories?.[row.slot] }"
              @click="pickAccessory(row.slot, null)"
            >
              无
            </button>
            <button
              v-for="a in slotItems(row.slot)"
              :key="a.id"
              class="ward-chip"
              :class="{ active: localPick?.accessories?.[row.slot] === a.id }"
              :data-testid="`acc-${a.id}`"
              @click="pickAccessory(row.slot, a.id)"
            >
              <span class="chip-emoji">{{ a.emoji }}</span>{{ a.name }}
            </button>
          </div>
        </div>
        <div class="muted small">造型直接改在原版立绘上（换色、花纹、去掉围裙），轮廓不变。躺下、撑伞时头饰会自动收起。</div>
      </div>

      <div v-else class="stack">
        <div v-for="rel in resident.relationships || []" :key="rel.target_id" class="rel-card">
          <div class="rel-title">{{ nameOf(rel.target_id) }}</div>
          <div class="rel-grid">
            <span>亲密 {{ rel.closeness }}</span>
            <span>信任 {{ rel.trust }}</span>
            <span>损友 {{ rel.frenemy }}</span>
            <span :class="{ anger: rel.anger > 15 }">怒气 {{ rel.anger }}</span>
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.portrait-block {
  margin-bottom: 12px;
}

.res-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.portrait-thumb {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  object-fit: cover;
  object-position: top center;
  background: #f1f5f9;
  border: 1px solid var(--border-subtle);
}

.portrait-thumb.hue-b {
  filter: saturate(0.85) brightness(0.97);
}

.res-name {
  font-size: 15px;
  font-weight: 700;
}

.res-sub {
  font-size: 12px;
  color: var(--text-muted);
}

.head-actions {
  display: flex;
  gap: 6px;
}

.tabs {
  display: flex;
  border-bottom: 1px solid var(--border-subtle);
  /* 五个标签挤不下时横向滑动，不折行 */
  overflow-x: auto;
  scrollbar-width: none;
}

.tabs::-webkit-scrollbar {
  display: none;
}

.tab-btn {
  flex: 1 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 10px 6px;
  white-space: nowrap;
  background: transparent;
  border: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-muted);
  cursor: pointer;
}

.tab-btn.active {
  color: var(--accent-teal);
  border-bottom: 2px solid var(--accent-teal);
}

.stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.stat-row {
  display: grid;
  grid-template-columns: 42px 1fr 32px;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}

.bar-track {
  height: 8px;
  background: #e2e8f0;
  border-radius: 999px;
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  border-radius: 999px;
}

.stat-num {
  text-align: right;
  font-weight: 600;
}

.info-box,
.diary-card,
.rel-card {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid var(--border-subtle);
  font-size: 13px;
  line-height: 1.5;
}

.diary-meta {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.diary-text {
  margin: 0;
}

.pill {
  background: #e2e8f0;
  padding: 1px 6px;
  border-radius: 6px;
}

.rel-title {
  font-weight: 700;
  margin-bottom: 4px;
}

.rel-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 4px;
  font-size: 12px;
  color: var(--text-muted);
}

.rel-grid .anger {
  color: var(--accent-coral);
  font-weight: 700;
}

.inner-card {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(248, 250, 252, 0.82);
  border: 1px solid var(--border-subtle);
  font-size: 13px;
  line-height: 1.5;
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: background 0.4s, border-color 0.4s, box-shadow 0.4s;
}

/* stress >= 60: warm orange, slightly restless */
.inner-card.stressed {
  background: linear-gradient(135deg, rgba(255, 237, 213, 0.92), rgba(254, 215, 170, 0.6));
  border-color: rgba(249, 115, 22, 0.45);
  box-shadow: 0 0 0 3px rgba(251, 146, 60, 0.14);
}

.inner-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.inner-title {
  font-weight: 700;
}

.quiet-chip {
  font-size: 11px;
  color: #475569;
  background: rgba(148, 163, 184, 0.22);
  padding: 1px 8px;
  border-radius: 999px;
}

.stress-row {
  display: grid;
  grid-template-columns: 42px 1fr 32px;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}

.stress-hint {
  font-size: 11.5px;
  color: #c2410c;
}

.thought-line {
  font-size: 12px;
  color: #475569;
  padding: 5px 8px;
  border: 1.5px dashed rgba(100, 116, 139, 0.45);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.6);
}

.inner-label {
  font-size: 11px;
  color: var(--text-muted);
  margin-bottom: 3px;
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.trait-tag {
  font-size: 11.5px;
  padding: 1px 8px;
  border-radius: 999px;
  background: #e0f2f1;
  color: #0f766e;
}

.intent-row {
  display: grid;
  grid-template-columns: 1fr 56px;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  padding: 2px 0;
}

.intent-tension {
  height: 5px;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}

.intent-fill {
  display: block;
  height: 100%;
  background: #f59e0b;
  border-radius: 999px;
}

/* 情绪卡：心情（以 0 为中线）+ 多巴胺劲头 */
.emo-track {
  position: relative;
  height: 8px;
  border-radius: 999px;
  background: #e2e8f0;
}

.emo-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  transition: left 0.6s ease, width 0.6s ease, background 0.6s ease;
}

.mood-mid {
  position: absolute;
  left: 50%;
  top: -2px;
  bottom: -2px;
  width: 1px;
  background: #94a3b8;
}

/* 基线刻度：心情会回到的常态 / 多巴胺基线 */
.emo-tick {
  position: absolute;
  top: -3px;
  bottom: -3px;
  width: 3px;
  margin-left: -1.5px;
  border-radius: 2px;
  background: #334155;
  box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.9);
  transition: left 0.6s ease;
}

.emo-gap {
  margin-top: 4px;
}

.emo-trend {
  margin-left: auto;
  font-size: 11px;
  color: #64748b;
  white-space: nowrap;
}

.emo-trend.up {
  color: #15803d;
}

.emo-trend.down {
  color: #b45309;
}

.dopa-chip {
  font-size: 11px;
  padding: 0 7px;
  border: 1px solid;
  border-radius: 999px;
  line-height: 18px;
}

.emo-aside {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
}

.emo-sub {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 11.5px;
  color: var(--text-muted);
}

.dopa-last {
  color: #64748b;
}

.dopa-last.up {
  color: #c2410c;
}

.ant-line {
  font-size: 12px;
  color: #475569;
  padding-left: 12px;
  position: relative;
}

.ant-line::before {
  content: '✦';
  position: absolute;
  left: 0;
  color: #f59e0b;
  font-size: 10px;
}

.feel-line {
  font-size: 11.5px;
  color: #7c3aed;
}

/* v2.8 happiness / work / goal card */
.happy-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.happy-num {
  font-size: 20px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.happy-label {
  font-size: 12px;
  color: var(--text-muted);
}

.happy-track {
  height: 6px;
}

.drag-line {
  font-size: 11.5px;
  color: #b45309;
}

.part-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 4px 12px;
}

.part-row {
  display: grid;
  grid-template-columns: 52px 1fr;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: #475569;
}

.part-track {
  height: 4px;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}

.part-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: #64748b;
}

.part-fill.low {
  background: #f59e0b;
}

.shift-line {
  font-size: 12px;
  color: #0f766e;
  padding: 4px 8px;
  border-radius: 8px;
  background: rgba(15, 118, 110, 0.08);
}

.goal-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
}

.goal-title {
  font-weight: 600;
}

.goal-amt {
  font-size: 11.5px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.goal-done {
  font-size: 11px;
  color: #047857;
  background: #d1fae5;
  padding: 0 7px;
  border-radius: 999px;
}

.goal-note {
  font-size: 11.5px;
  color: var(--text-muted);
}

.goal-track {
  display: block;
  margin-top: 4px;
}

.warn-tag {
  margin-left: 6px;
  color: var(--accent-coral);
  font-weight: 700;
}

.muted {
  color: var(--text-muted);
  font-size: 13px;
}

.muted.small {
  font-size: 11.5px;
}

.sync-note {
  font-size: 12px;
  color: #475569;
  padding: 7px 10px;
  border-radius: 10px;
  background: rgba(224, 242, 241, 0.7);
  border: 1px solid rgba(15, 118, 110, 0.18);
}

.ward-sec {
  display: flex;
  flex-direction: column;
}

.chip-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ward-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.78);
  font-size: 12.5px;
  color: #334155;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.ward-chip:hover {
  border-color: rgba(15, 118, 110, 0.4);
}

.ward-chip.active {
  background: #e0f2f1;
  border-color: var(--accent-teal);
  color: #0f766e;
  font-weight: 600;
}

.chip-emoji {
  font-size: 14px;
}

.outfit-chip {
  padding-left: 4px;
}

.outfit-thumb {
  width: 34px;
  height: 34px;
  margin: -6px 0;
  border-radius: 8px;
  background: rgba(15, 118, 110, 0.06);
  object-fit: contain;
}

.outfit-swatch {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  border: 1px solid rgba(15, 23, 42, 0.15);
}
</style>
