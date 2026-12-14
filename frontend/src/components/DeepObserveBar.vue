<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Activity, BookLock, ChevronDown, ChevronUp, HeartHandshake } from 'lucide-vue-next';
import type { DiaryEntry, ResidentId } from '@/api/types';
import { useWorldStore } from '@/stores/world';
import { formatBeijingTime, RESIDENT_META } from '@/utils/event-format';
import { computeEcoHealth, computeQuotaLights, HEALTH_BAND } from '@/utils/observe';

/** Collapsible deep-observe bar: diary, 4×4 affinity matrix, compute traffic lights, ecosystem health. */
const store = useWorldStore();
const IDS: ResidentId[] = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'];

const diaryResident = ref<ResidentId>('claude-a');
watch(
  () => store.selectedResidentId,
  (id) => {
    if (id) diaryResident.value = id;
  },
  { immediate: true },
);
const diaries = ref<DiaryEntry[]>([]);
const loadingDiary = ref(false);
watch(
  () => [diaryResident.value, store.showDeepObserve] as const,
  async ([id, open]) => {
    if (!open) return;
    loadingDiary.value = true;
    try {
      diaries.value = await store.fetchDiaries(id);
    } catch {
      diaries.value = [];
    } finally {
      loadingDiary.value = false;
    }
  },
  { immediate: true },
);

const metric = ref<'closeness' | 'trust' | 'frenemy'>('closeness');
const METRICS = [
  { key: 'closeness' as const, label: '亲密' },
  { key: 'trust' as const, label: '信任' },
  { key: 'frenemy' as const, label: '损友' },
];
const shortName = (id: ResidentId) => RESIDENT_META[id]?.name.replace('克劳德', 'C-').replace('双子', '双').replace('深寻', '深') || id;
const hasRelations = computed(() => store.residents.some((r) => r.relationships?.length));

function cell(from: ResidentId, to: ResidentId): number | null {
  if (from === to) return null;
  const rel = store.residents.find((r) => r.resident_id === from)?.relationships?.find((x) => x.target_id === to);
  return rel ? rel[metric.value] : null;
}

function cellTitle(from: ResidentId, to: ResidentId): string | undefined {
  const rel = store.residents.find((r) => r.resident_id === from)?.relationships?.find((x) => x.target_id === to);
  if (!rel) return undefined;
  const tags = rel.tags?.length ? ` · ${rel.tags.join('、')}` : '';
  return `亲密 ${rel.closeness} / 信任 ${rel.trust} / 损友 ${rel.frenemy}${rel.anger ? ` / 怒气 ${rel.anger}` : ''}${tags}`;
}

function cellStyle(v: number | null): Record<string, string> {
  if (v === null) return {};
  const alpha = 0.12 + (Math.max(0, Math.min(100, v)) / 100) * 0.7;
  const rgb = metric.value === 'frenemy' ? '217, 119, 6' : metric.value === 'trust' ? '29, 78, 216' : '15, 118, 110';
  return { background: `rgba(${rgb}, ${alpha.toFixed(2)})`, color: v > 55 ? '#ffffff' : '#1f2937' };
}

const lights = computed(() => computeQuotaLights(store.residents, store.quotaUnlimitedNow));
const health = computed(() => computeEcoHealth(store.extras.flags.social_tension, store.residents, store.spaces));
const band = computed(() => store.extras.flags.social_tension.target_range || HEALTH_BAND);
</script>

<template>
  <div class="deep-bar" :class="{ open: store.showDeepObserve }">
    <button class="toggle glass-pill" @click="store.showDeepObserve = !store.showDeepObserve">
      <Activity :size="14" /> 深度观察
      <span class="mini-lights">
        <span v-for="l in lights" :key="l.key" class="dot" :class="l.light" :title="l.label"></span>
      </span>
      <ChevronDown v-if="store.showDeepObserve" :size="14" />
      <ChevronUp v-else :size="14" />
    </button>

    <div v-if="store.showDeepObserve" class="panel glass-card">
      <section class="col diary">
        <div class="ui-sec-title">
          <BookLock :size="13" /> 日记
          <select v-model="diaryResident" class="ui-select ui-sec-extra" aria-label="选择居民">
            <option v-for="id in IDS" :key="id" :value="id">{{ RESIDENT_META[id].name }}</option>
          </select>
        </div>
        <div class="scroll">
          <div v-if="loadingDiary" class="ui-muted">翻看日记本…</div>
          <div v-else-if="!diaries.length" class="ui-muted">今天还没写日记。</div>
          <div v-for="d in diaries.slice(0, 4)" :key="d.id" class="diary-item">
            <div class="ui-muted">{{ formatBeijingTime(d.created_at).text.slice(0, 5) }} · 重要度 {{ d.importance }}</div>
            <div>{{ d.content }}</div>
          </div>
        </div>
      </section>

      <section class="col matrix-col">
        <div class="ui-sec-title">
          <HeartHandshake :size="13" /> 好感矩阵
          <span class="ui-sec-extra seg">
            <button v-for="m in METRICS" :key="m.key" class="ui-chip-btn" :class="{ active: metric === m.key }" @click="metric = m.key">
              {{ m.label }}
            </button>
          </span>
        </div>
        <table class="matrix" aria-label="居民好感矩阵（行 → 列）">
          <thead>
            <tr>
              <th></th>
              <th v-for="to in IDS" :key="to">{{ shortName(to) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="from in IDS" :key="from">
              <th>{{ shortName(from) }}</th>
              <td
                v-for="to in IDS"
                :key="to"
                :style="cellStyle(cell(from, to))"
                :class="{ self: from === to }"
                :title="from === to ? undefined : cellTitle(from, to)"
              >
                {{ from === to ? '·' : (cell(from, to) ?? '—') }}
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="!hasRelations" class="ui-muted small">后端暂未提供关系数据</div>
      </section>

      <section class="col">
        <div class="ui-sec-title">算力红绿灯</div>
        <div v-for="l in lights" :key="l.key" class="light-row">
          <span class="lamp" :class="l.light"></span>
          <div>
            <strong>{{ l.label }}</strong>
            <div v-for="(ln, i) in l.lines" :key="i" class="ui-muted small">{{ ln }}</div>
          </div>
        </div>
        <div v-if="!lights.length" class="ui-muted">暂无配额数据</div>
      </section>

      <section class="col">
        <div class="ui-sec-title">生态健康 <span class="ui-sec-extra ui-muted">张力带 {{ band[0] }}–{{ band[1] }}</span></div>
        <div v-for="h in health" :key="h.key" class="health-row" :title="h.hint">
          <div class="h-head">
            <span>{{ h.label }}</span>
            <strong class="ui-num" :class="h.zone">{{ h.value }}</strong>
          </div>
          <div class="h-track">
            <div class="h-band" :style="{ left: `${band[0]}%`, width: `${band[1] - band[0]}%` }"></div>
            <div class="h-marker" :class="h.zone" :style="{ left: `${Math.max(0, Math.min(100, h.value))}%` }"></div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
/* Spans the space left of the bottom-right dock so the two never overlap */
.deep-bar {
  position: absolute;
  left: 14px;
  right: 300px;
  bottom: 14px;
  z-index: 24;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  pointer-events: none;
}
.panel {
  max-width: 1000px;
}
.toggle,
.panel {
  pointer-events: auto;
}
.toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--text-main);
  cursor: pointer;
}
.mini-lights {
  display: inline-flex;
  gap: 3px;
}
.dot,
.lamp {
  display: inline-block;
  border-radius: 50%;
  background: #cbd5e1;
}
.dot {
  width: 7px;
  height: 7px;
}
.lamp {
  width: 12px;
  height: 12px;
  margin-top: 3px;
  flex-shrink: 0;
  box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.5);
}
.green {
  background: #22c55e;
}
.amber {
  background: #f59e0b;
}
.red {
  background: #ef4444;
}
.grey {
  background: #cbd5e1;
}
.panel {
  width: 100%;
  display: grid;
  grid-template-columns: 1.2fr 1.25fr 1fr 1fr;
  gap: 14px;
  padding: 12px 14px;
  max-height: 250px;
}
.col {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.scroll {
  overflow-y: auto;
  max-height: 190px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.diary-item {
  font-size: 12px;
  line-height: 1.45;
  padding-bottom: 6px;
  border-bottom: 1px dashed var(--border-subtle);
}
.seg {
  display: inline-flex;
  gap: 3px;
}
.seg .ui-chip-btn {
  padding: 2px 7px;
}
.matrix {
  border-collapse: separate;
  border-spacing: 3px;
  font-size: 11px;
  width: 100%;
}
.matrix th {
  font-weight: 600;
  color: var(--text-muted);
  white-space: nowrap;
}
.matrix td {
  text-align: center;
  border-radius: 6px;
  height: 26px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  background: #f1f5f9;
}
.matrix td.self {
  background: transparent;
  color: #cbd5e1;
}
.small {
  font-size: 11px;
}
.light-row {
  display: flex;
  gap: 8px;
  font-size: 12px;
}
.health-row {
  font-size: 11.5px;
}
.h-head {
  display: flex;
  justify-content: space-between;
}
.h-head .low {
  color: #1d4ed8;
}
.h-head .high {
  color: #b91c1c;
}
.h-head .healthy {
  color: #047857;
}
.h-track {
  position: relative;
  height: 8px;
  border-radius: 999px;
  background: #e2e8f0;
  margin-top: 3px;
}
.h-band {
  position: absolute;
  top: 0;
  bottom: 0;
  background: #bbf7d0;
  border-left: 1px solid #22c55e;
  border-right: 1px solid #22c55e;
}
.h-marker {
  position: absolute;
  top: -3px;
  width: 4px;
  height: 14px;
  margin-left: -2px;
  border-radius: 2px;
  background: #047857;
}
.h-marker.low {
  background: #1d4ed8;
}
.h-marker.high {
  background: #b91c1c;
}
@media (max-width: 1100px) {
  .deep-bar {
    right: 14px;
    bottom: 96px;
  }
  .panel {
    grid-template-columns: 1fr 1fr;
    max-height: 46vh;
    overflow-y: auto;
  }
}
</style>
