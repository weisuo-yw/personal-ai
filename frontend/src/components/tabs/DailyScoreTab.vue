<script setup lang="ts">
import { computed } from 'vue';
import { Crown, ShieldCheck, Turtle } from 'lucide-vue-next';
import type { DailyScoreDims, HouseGrade } from '@/api/v2-types';
import { useWorldStore } from '@/stores/world';
import { portraitUrlFor } from '@/utils/asset-url';

const store = useWorldStore();
const ds = computed(() => store.extras.dailyScores);
const today = computed(() => ds.value.today);

const GRADE_COLOR: Record<HouseGrade, string> = {
  S: '#a16207',
  A: '#047857',
  B: '#0f766e',
  C: '#b45309',
  D: '#b91c1c',
};

const DIM_LABELS: Array<{ key: keyof DailyScoreDims; label: string; max: number }> = [
  { key: 'self_care', label: '自理', max: 20 },
  { key: 'chore', label: '家务', max: 20 },
  { key: 'social', label: '社交', max: 20 },
  { key: 'contract', label: '契约', max: 20 },
  { key: 'empathy', label: '共情', max: 20 },
];

const residentsSorted = computed(() => [...(today.value?.residents || [])].sort((a, b) => b.score - a.score));
const nameOf = (id: string, fallback: string) => store.residents.find((r) => r.resident_id === id)?.name || fallback;

/** 7-day line: last 6 settled days + today's preview */
const series = computed(() => {
  const pts = ds.value.history.slice(-6).map((h) => ({ day: h.day.slice(5), score: h.house_score, grade: h.house_grade, preview: false }));
  if (today.value) pts.push({ day: '今天', score: today.value.house_score, grade: today.value.house_grade, preview: true });
  return pts;
});

const W = 400;
const H = 120;
const PAD = { l: 26, r: 10, t: 12, b: 22 };
const chart = computed(() => {
  const pts = series.value;
  if (!pts.length) return null;
  const n = pts.length;
  const x = (i: number) => PAD.l + (n === 1 ? (W - PAD.l - PAD.r) / 2 : (i / (n - 1)) * (W - PAD.l - PAD.r));
  const y = (v: number) => PAD.t + (1 - Math.max(0, Math.min(100, v)) / 100) * (H - PAD.t - PAD.b);
  const coords = pts.map((p, i) => ({ ...p, cx: x(i), cy: y(p.score) }));
  return {
    coords,
    path: coords.map((c, i) => `${i ? 'L' : 'M'}${c.cx.toFixed(1)},${c.cy.toFixed(1)}`).join(' '),
    gridY: [0, 40, 55, 70, 85, 100].map((v) => ({ v, y: y(v) })),
  };
});
</script>

<template>
  <div class="ui-stack">
    <div v-if="!today" class="ui-muted">今日评分尚未生成。</div>
    <template v-else>
      <div class="house-card">
        <div class="grade-badge" :style="{ color: GRADE_COLOR[today.house_grade], borderColor: GRADE_COLOR[today.house_grade] }">
          {{ today.house_grade }}
        </div>
        <div class="house-meta">
          <div class="house-score ui-num">{{ today.house_score.toFixed(1) }}<span>/100</span></div>
          <div class="house-label">
            {{ today.grade_label }}
            <span v-if="today.preview" class="ui-tag info">今日预估</span>
            <span v-if="ds.derived" class="ui-tag">前端推导</span>
          </div>
          <div v-if="today.weakest_dims.length" class="ui-muted">短板：{{ today.weakest_dims.join('、') }}</div>
        </div>
      </div>

      <div class="ui-card">
        <div class="ui-sec-title">总分构成</div>
        <div v-for="c in today.components" :key="c.key" class="comp-row">
          <span class="comp-label">{{ c.label }}</span>
          <div class="ui-track"><div class="ui-fill" :style="{ width: `${Math.min(100, c.value)}%`, background: '#0f766e' }"></div></div>
          <span class="ui-num comp-val">{{ c.value.toFixed(1) }}</span>
        </div>
      </div>

      <div class="ui-card">
        <div class="ui-sec-title">近 7 天全屋得分</div>
        <svg v-if="chart" :viewBox="`0 0 ${W} ${H}`" class="trend" role="img" aria-label="近7天全屋得分折线">
          <g v-for="g in chart.gridY" :key="g.v">
            <line :x1="PAD.l" :x2="W - PAD.r" :y1="g.y" :y2="g.y" class="grid" :class="{ band: g.v === 55 || g.v === 70 }" />
            <text :x="PAD.l - 4" :y="g.y + 3" class="axis" text-anchor="end">{{ g.v }}</text>
          </g>
          <path :d="chart.path" class="line" />
          <g v-for="(c, i) in chart.coords" :key="i">
            <circle :cx="c.cx" :cy="c.cy" :r="c.preview ? 4.5 : 3.5" :class="['dot', { preview: c.preview }]" :style="{ fill: c.preview ? '#ffffff' : GRADE_COLOR[c.grade], stroke: GRADE_COLOR[c.grade] }" />
            <text :x="c.cx" :y="H - 6" class="axis" text-anchor="middle">{{ c.day }}</text>
            <text :x="c.cx" :y="c.cy - 7" class="pt-label" text-anchor="middle">{{ c.grade }}</text>
          </g>
        </svg>
      </div>

      <div class="ui-sec-title">每人 5 维得分</div>
      <div
        v-for="r in residentsSorted"
        :key="r.resident_id"
        class="res-score"
        :class="{ mvp: r.resident_id === today.mvp_resident_id, bottom: r.resident_id === today.bottom_resident_id && r.resident_id !== today.mvp_resident_id }"
      >
        <div class="rs-head">
          <img :src="portraitUrlFor(r.resident_id)" class="rs-avatar" :class="{ 'hue-b': r.resident_id === 'claude-b' }" alt="" />
          <strong>{{ nameOf(r.resident_id, r.display_name) }}</strong>
          <span v-if="r.resident_id === today.mvp_resident_id" class="ui-tag gold"><Crown :size="11" /> 最佳室友</span>
          <span v-else-if="r.resident_id === today.bottom_resident_id" class="ui-tag bad"><Turtle :size="11" /> 摸鱼王</span>
          <span v-if="r.throttle_exempt" class="ui-tag info" title="算力软刹车 / 限流期间不计低活跃扣分"><ShieldCheck :size="11" /> 算力限流免责</span>
          <span class="rs-score ui-num">{{ r.score.toFixed(1) }}</span>
        </div>
        <div class="dims">
          <div v-for="d in DIM_LABELS" :key="d.key" class="dim">
            <div class="dim-bar"><div :style="{ height: `${Math.min(100, (r.dims[d.key] / d.max) * 100)}%` }"></div></div>
            <span class="dim-label">{{ d.label }}</span>
            <span class="dim-val ui-num">{{ r.dims[d.key] }}</span>
          </div>
        </div>
        <div v-if="r.penalties.length" class="penalties">
          <span v-for="(p, i) in r.penalties" :key="i" class="ui-tag bad">{{ p.label }} {{ p.points }}</span>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.house-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 14px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.9);
  border: 1px solid var(--border-subtle);
}
.grade-badge {
  width: 58px;
  height: 58px;
  border-radius: 16px;
  border: 3px solid;
  display: grid;
  place-items: center;
  font-size: 30px;
  font-weight: 900;
  background: #ffffff;
}
.house-score {
  font-size: 26px;
  font-weight: 800;
}
.house-score span {
  font-size: 13px;
  color: var(--text-muted);
  font-weight: 600;
}
.house-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 700;
}
.comp-row {
  display: grid;
  grid-template-columns: 60px 1fr 38px;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  font-size: 12px;
}
.comp-val {
  text-align: right;
  font-weight: 700;
}
.trend {
  width: 100%;
  height: auto;
  margin-top: 4px;
}
.trend .grid {
  stroke: #e2e8f0;
  stroke-width: 1;
}
.trend .grid.band {
  stroke: #cbd5e1;
  stroke-dasharray: 3 3;
}
.trend .axis {
  font-size: 9px;
  fill: #94a3b8;
}
.trend .line {
  fill: none;
  stroke: #0f766e;
  stroke-width: 2;
  stroke-linejoin: round;
}
.trend .dot {
  stroke-width: 2;
}
.trend .pt-label {
  font-size: 9px;
  font-weight: 700;
  fill: #475569;
}
.res-score {
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.9);
  border: 2px solid var(--border-subtle);
}
.res-score.mvp {
  border-color: #d4a017;
  background: #fffdf3;
}
.res-score.bottom {
  border-color: #f87171;
}
.rs-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13px;
}
.rs-avatar {
  width: 26px;
  height: 26px;
  border-radius: 8px;
  object-fit: cover;
  object-position: top center;
  border: 1px solid var(--border-subtle);
}
.rs-avatar.hue-b {
  filter: saturate(0.85) brightness(0.97);
}
.rs-score {
  margin-left: auto;
  font-size: 16px;
  font-weight: 800;
}
.dims {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 6px;
  margin-top: 8px;
}
.dim {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.dim-bar {
  width: 14px;
  height: 36px;
  border-radius: 7px;
  background: #e2e8f0;
  display: flex;
  align-items: flex-end;
  overflow: hidden;
}
.dim-bar > div {
  width: 100%;
  background: #0f766e;
  border-radius: 7px;
}
.dim-label {
  font-size: 10.5px;
  color: var(--text-muted);
}
.dim-val {
  font-size: 11px;
  font-weight: 700;
}
.penalties {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 8px;
}
</style>
