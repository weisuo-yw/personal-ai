<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Activity, BookOpen, Cpu, KeyRound, RefreshCw, ShieldCheck } from 'lucide-vue-next';
import SeasonOpsPanel from '@/components/SeasonOpsPanel.vue';
import { useWorldStore } from '@/stores/world';

const store = useWorldStore();
const loading = ref(false);

const nameOf = (id: string) => store.residents.find((r) => r.resident_id === id)?.name || id;

const METRIC_LABELS: Record<string, string> = {
  total_msgs: '总发言数',
  avg_template_rate: '平均模板化率',
  repeat_events: '重复事件',
  dislike_events: '讨嫌事件',
  beg_events: '乞讨事件',
  style_distance: '风格区分度',
  crafts_submitted: '手作提交',
  crafts_approved: '手作获批',
  crafts_pending: '手作待审',
  wishes_submitted: '愿望提交',
  wishes_approved: '愿望通过',
  wishes_crowdfund: '愿望转众筹',
};

const SWITCH_LABELS: Record<string, string> = {
  weather_enabled: 'P0 实时天气',
  wardrobe_outfit_auto_enabled: 'P0 天气自动穿搭',
  local_llm_enabled: 'P2 本地 35B LLM',
  local_embed_enabled: 'P2 CPU 向量索引',
  local_semantic_guard_enabled: 'P2 语义二道门',
  v2_creation_enabled: 'P1 手作与心愿',
  v2_town_enabled: 'P3 小镇与 NPC',
  season_review_auto_enabled: '周日复核报告',
};

const switchEntries = computed(() => {
  const sw = store.localLlmStatus?.switches || {};
  return Object.entries(sw).map(([key, on]) => ({
    key,
    label: SWITCH_LABELS[key] || key,
    on,
  }));
});

function formatMetricVal(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'number') return Number.isInteger(val) ? String(val) : val.toFixed(3);
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

async function refresh() {
  loading.value = true;
  try {
    await Promise.all([store.fetchMindReport(), store.fetchCrafts(), store.fetchLocalLlmStatus()]);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void refresh();
});
</script>

<template>
  <div class="creation-tab stack">
    <div class="sec-head">
      <span class="sec-title"><Activity :size="14" /> 体检报告 · 创作与愿望看板</span>
      <button class="chip-btn" :disabled="loading" @click="refresh">
        <RefreshCw :size="12" :class="{ spin: loading }" /> 刷新
      </button>
    </div>

    <div v-if="store.mindReportAuthError" class="auth-gate">
      <div class="auth-msg">访问 `/api/mind-report` 需要有效笔记本鉴权 Token（HTTP 401）。</div>
      <button v-if="!store.isViewer" class="btn btn-primary" @click="store.showTokenModal = true">
        <KeyRound :size="13" /> 配置访问 Token
      </button>
    </div>

    <template v-else-if="store.mindReport">
      <div v-if="store.mindReport.summary" class="summary-card">
        {{ store.mindReport.summary }}
      </div>

      <div v-if="store.mindReport.creation_metrics" class="metric-block">
        <div class="sub-title">创作指标 (creation_metrics)</div>
        <div class="metric-grid">
          <div v-for="(val, key) in store.mindReport.creation_metrics" :key="key" class="metric-card">
            <div class="m-label">{{ METRIC_LABELS[String(key)] || key }}</div>
            <div class="m-val">{{ formatMetricVal(val) }}</div>
          </div>
        </div>
      </div>

      <div v-if="store.mindReport.wish_metrics" class="metric-block">
        <div class="sub-title">愿望指标 (wish_metrics)</div>
        <div class="metric-grid">
          <div v-for="(val, key) in store.mindReport.wish_metrics" :key="key" class="metric-card">
            <div class="m-label">{{ METRIC_LABELS[String(key)] || key }}</div>
            <div class="m-val">{{ formatMetricVal(val) }}</div>
          </div>
        </div>
      </div>

      <div v-if="store.mindReport.residents?.length" class="metric-block">
        <div class="sub-title">
          居民体检
          <template v-if="store.mindReport.days"> · 近 {{ store.mindReport.days }} 天</template>
          <template v-if="store.mindReport.season_key"> · {{ store.mindReport.season_key }}</template>
        </div>
        <div class="metric-grid">
          <div v-for="r in store.mindReport.residents" :key="r.resident_id" class="metric-card">
            <div class="m-label">{{ r.display_name || nameOf(r.resident_id) }}</div>
            <div class="m-val">{{ r.msgs }} 条发言</div>
            <div class="m-label">
              模板化 {{ Math.round(r.template_rate * 100) }}% · 重复 {{ r.repeat_events }} · 讨嫌 {{ r.dislike_events }} · 乞讨 {{ r.beg_events }}
            </div>
            <div v-if="r.bets_total" class="m-label">下注 {{ r.bets_resolved }}/{{ r.bets_total }} 已结算 · 命中率 {{ Math.round(r.bets_hit_rate * 100) }}%</div>
          </div>
        </div>
      </div>
    </template>
    <div v-else class="muted">暂无体检报告数据（连接后端或切换到 Mock 模式即可查看）。</div>

    <!-- v2.3 Local LLM + Embedding + Shadow-Week Switchboard Monitor -->
    <div v-if="store.localLlmStatus" class="llm-block">
      <div class="sec-head" style="margin-top: 8px">
        <span class="sec-title"><Cpu :size="14" /> 本地推理与 v2.3 灰度开关</span>
      </div>
      <div class="metric-grid">
        <div class="metric-card">
          <div class="m-label">本地 35B LLM</div>
          <div class="m-val" :class="store.localLlmStatus.llm.healthy ? 'ok-text' : 'warn-text'">
            {{ !store.localLlmStatus.llm.enabled ? '已关闭' : store.localLlmStatus.llm.healthy ? '在线就绪' : '离线/待拉起' }}
          </div>
          <div class="m-label">队列积压 {{ store.localLlmStatus.llm.queue_depth ?? 0 }}</div>
        </div>
        <div class="metric-card">
          <div class="m-label">CPU Embedding</div>
          <div class="m-val" :class="store.localLlmStatus.embedding.healthy ? 'ok-text' : 'warn-text'">
            {{ !store.localLlmStatus.embedding.enabled ? '已关闭' : store.localLlmStatus.embedding.healthy ? '在线就绪' : '离线/待拉起' }}
          </div>
          <div class="m-label">重审队列 {{ store.localLlmStatus.recheck_queue_pending }}</div>
        </div>
      </div>
      <div class="privacy-strip">
        <ShieldCheck :size="13" />
        <span>探针隐私硬拦截累计剥离：<strong>{{ store.localLlmStatus.host_presence_stripped_count }}</strong> 次</span>
      </div>
      <div v-if="switchEntries.length" class="switch-list">
        <span
          v-for="sw in switchEntries"
          :key="sw.key"
          class="sw-pill"
          :class="{ on: sw.on }"
          :title="sw.key"
        >
          {{ sw.label }}: {{ sw.on ? '开' : '关' }}
        </span>
      </div>
    </div>

    <SeasonOpsPanel v-if="!store.isViewer" />

    <div class="sec-head" style="margin-top: 12px">
      <span class="sec-title"><BookOpen :size="14" /> 手艺本（已批准手作 {{ store.approvedCrafts.length }}）</span>
    </div>

    <div v-if="!store.approvedCrafts.length" class="muted">手艺本还是空的，居民提交手作并获批后会收录在这里。</div>
    <div v-else class="craft-grid">
      <div v-for="c in store.approvedCrafts" :key="c.craft_id" class="craft-card">
        <div class="craft-top">
          <span class="swatch" :style="{ background: c.custom_color }"></span>
          <div class="craft-name">{{ c.display_name }}</div>
          <span class="craft-author">{{ nameOf(c.resident_id) }}</span>
        </div>
        <div class="craft-meta">模板：{{ c.template_key }} · 色号：{{ c.custom_color }}</div>
        <div v-if="c.message" class="craft-msg">「{{ c.message }}」</div>
        <div v-if="c.feedback" class="craft-fb">房东评语：{{ c.feedback }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.sec-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 700;
}
.sub-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-muted);
  margin-bottom: 6px;
}
.summary-card {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(15, 118, 110, 0.08);
  border: 1px solid rgba(15, 118, 110, 0.2);
  font-size: 12.5px;
  line-height: 1.5;
}
.metric-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.metric-card {
  padding: 9px 10px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid var(--border-subtle);
}
.m-label {
  font-size: 11px;
  color: var(--text-muted);
  word-break: break-all;
}
.m-val {
  font-size: 15px;
  font-weight: 700;
  margin-top: 2px;
}
.auth-gate {
  padding: 12px;
  border-radius: 10px;
  background: rgba(239, 68, 68, 0.08);
  border: 1px solid rgba(239, 68, 68, 0.25);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.auth-msg {
  font-size: 12.5px;
  color: #b91c1c;
}
.craft-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.craft-card {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.craft-top {
  display: flex;
  align-items: center;
  gap: 8px;
}
.swatch {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid rgba(0, 0, 0, 0.2);
  flex-shrink: 0;
}
.craft-name {
  font-size: 13px;
  font-weight: 700;
}
.craft-author {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-muted);
}
.craft-meta {
  font-size: 11.5px;
  color: var(--text-muted);
}
.craft-msg {
  font-size: 12.5px;
  color: #334155;
}
.craft-fb {
  font-size: 11.5px;
  color: #0f766e;
}
.muted {
  font-size: 12.5px;
  color: var(--text-muted);
}
.llm-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ok-text {
  color: #047857;
}
.warn-text {
  color: #b45309;
}
.privacy-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 9px;
  background: rgba(15, 118, 110, 0.08);
  color: #0f766e;
  font-size: 12px;
}
.switch-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.sw-pill {
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: rgba(148, 163, 184, 0.18);
  color: #475569;
}
.sw-pill.on {
  background: rgba(16, 185, 129, 0.16);
  color: #047857;
}
.spin {
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
