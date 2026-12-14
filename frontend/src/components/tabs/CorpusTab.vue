<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { Clapperboard, ExternalLink, EyeOff, MessagesSquare, Play, RefreshCw } from 'lucide-vue-next';
import { formatCooldown } from '@/api/v24-feeds';
import { BAR_SOURCE_LABEL, corpusPhase, formatBeijing, formatRemaining, TERM_USAGE_META } from '@/api/v25-normalize';
import type { CorpusPlatform, CorpusTermUsage } from '@/api/v25-types';
import { useWorldStore } from '@/stores/world';

/**
 * Overview tab "语料库" (landlord-only): what the background collector read, the words it learned and the
 * per-resident speaking-style cards. Original posts / comments are never returned by the API nor shown here.
 */
const store = useWorldStore();

type Sub = 'overview' | 'digests' | 'terms' | 'style';
const SUBS: Array<{ key: Sub; label: string }> = [
  { key: 'overview', label: '采集概览' },
  { key: 'digests', label: '内容板' },
  { key: 'terms', label: '词库' },
  { key: 'style', label: '语风' },
];
const sub = ref<Sub>('overview');

const now = ref(Date.now());
const loading = ref(false);
const loadMsg = ref('');
let tick = 0;
let poll = 0;
let lateRefresh = 0;

async function load(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  try {
    loadMsg.value = (await store.fetchCorpus()).message;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
  tick = window.setInterval(() => {
    now.value = Date.now();
  }, 1000);
  // board refresh once a minute while this tab is open (never faster: the backend work is slow and shared)
  poll = window.setInterval(() => {
    if (!document.hidden && store.corpusAvailability !== 'missing') void load();
  }, 60_000);
});
onUnmounted(() => {
  window.clearInterval(tick);
  window.clearInterval(poll);
  window.clearTimeout(lateRefresh);
});

const board = computed(() => store.corpusBoard);
const style = computed(() => store.corpusStyle);
const missing = computed(() => store.corpusAvailability === 'missing');
const phase = computed(() => (board.value ? corpusPhase(board.value, now.value) : { active: style.value?.use_active ?? false, leftMs: 0 }));
const leftText = computed(() => (phase.value.leftMs >= 86_400_000 ? formatRemaining(phase.value.leftMs) : formatCooldown(phase.value.leftMs)));

const statCards = computed(() => {
  const s = board.value?.stats;
  return [
    { label: '已理解', value: s?.understood ?? 0 },
    { label: '待理解', value: s?.raw ?? 0 },
    { label: '已跳过', value: s?.skipped ?? 0 },
    { label: '失败', value: s?.failed ?? 0 },
  ];
});

const time = (ms: number) => (ms > 0 ? formatBeijing(ms) : '—');
const platformLabel = (p: CorpusPlatform) => (p === 'douyin' ? '抖音' : '贴吧');
const nameOf = (id: string) => store.residents.find((r) => r.resident_id === id)?.name || id;
const splitKey = (key: string) => {
  const [p, ...rest] = key.split('|');
  return { platform: p === 'douyin' ? '抖音' : p === 'tieba' ? '贴吧' : p, community: rest.join('|') || '—' };
};
const pct = (v: number) => `${Math.round(v * 100)}%`;

// ---- manual run: 15 s debounce + loading ----
const DEBOUNCE_MS = 15_000;
const runBusy = ref(false);
const lastRunAt = ref(0);
const runLines = ref<string[]>([]);
const runOk = ref(true);
const cooldownLeft = computed(() => Math.max(0, Math.ceil((lastRunAt.value + DEBOUNCE_MS - now.value) / 1000)));
const canRun = computed(() => !runBusy.value && cooldownLeft.value === 0 && !missing.value && board.value?.enabled !== false);

async function runOnce(): Promise<void> {
  if (!canRun.value) return;
  runBusy.value = true;
  lastRunAt.value = Date.now();
  now.value = Date.now();
  try {
    const res = await store.runCorpusCycle();
    runOk.value = res.ok || !!res.background;
    runLines.value = res.lines;
    lastRunAt.value = Date.now(); // the debounce counts from when the cycle finished
    if (res.ok) await load();
    else if (res.background) {
      // 后台还在跑：30 秒后再拉一次看板（之后每分钟的轮询会继续跟上）
      window.clearTimeout(lateRefresh);
      lateRefresh = window.setTimeout(() => void load(), 30_000);
    }
  } finally {
    runBusy.value = false;
  }
}

// ---- terms ----
const termFilter = ref<'all' | CorpusTermUsage>('all');
const TERM_FILTERS: Array<{ key: 'all' | CorpusTermUsage; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'can_use', label: TERM_USAGE_META.can_use.label },
  { key: 'candidate', label: TERM_USAGE_META.candidate.label },
  { key: 'understand_only', label: TERM_USAGE_META.understand_only.label },
];
const terms = computed(() =>
  [...(board.value?.terms ?? [])]
    .filter((t) => termFilter.value === 'all' || t.usage === termFilter.value)
    .sort((a, b) => b.source_count - a.source_count || b.occurrences - a.occurrences),
);
</script>

<template>
  <div class="corpus ui-stack" data-testid="corpus-tab">
    <div class="ui-sec-title">
      语料库
      <button type="button" class="ui-chip-btn ui-sec-extra" :disabled="loading" @click="load">
        <RefreshCw :size="11" :class="{ spin: loading }" /> 刷新
      </button>
    </div>

    <div class="privacy"><EyeOff :size="12" /> 仅房东可见。来自贴吧 / 抖音的原帖与评论不会显示，这里只有后端整理后的摘要、词条与语风统计。</div>

    <div v-if="missing" class="ui-card ui-muted" data-testid="corpus-missing">后端尚未启用语料库（需要重启到 v2.5）。重启后点「刷新」即可。</div>
    <div v-else-if="!board && loadMsg" class="ui-card ui-muted">{{ loadMsg }}</div>
    <div v-else-if="!board" class="ui-muted">{{ loading ? '读取中…' : '暂无语料数据。' }}</div>

    <template v-if="board && !missing">
      <div v-if="loadMsg" class="ui-muted small">{{ loadMsg }}（显示的是上一次的数据）</div>
      <div v-if="!board.enabled" class="phase off">后端的语料采集总开关未开启（CORPUS_COLLECT_ENABLED），当前不会采集。</div>
      <div v-else-if="!phase.active" class="phase shadow" data-testid="corpus-phase">
        <strong>影子周：只采集，不对外使用</strong>
        <span>{{ formatBeijing(board.use_after) }} 起自动生效<template v-if="phase.leftMs > 0"> · 倒计时 {{ leftText }}</template></span>
      </div>
      <div v-else class="phase live" data-testid="corpus-phase"><strong>已用于 QQ 回复</strong><span>居民发言提示里会带语料参考与语感</span></div>

      <nav class="subtabs" role="tablist">
        <button
          v-for="s in SUBS"
          :key="s.key"
          type="button"
          role="tab"
          class="ui-chip-btn"
          :class="{ active: sub === s.key }"
          :aria-selected="sub === s.key"
          @click="sub = s.key"
        >
          {{ s.label }}
        </button>
      </nav>

      <!-- 1. overview -->
      <template v-if="sub === 'overview'">
        <div class="stat-grid">
          <div v-for="c in statCards" :key="c.label" class="ui-card stat">
            <div class="ui-muted small">{{ c.label }}</div>
            <div class="n ui-num">{{ c.value }}</div>
          </div>
        </div>
        <div class="ui-card spend ui-row">
          <span>今日理解花费</span>
          <strong class="ui-num">${{ board.spend_today_usd.toFixed(3) }}</strong>
          <span class="ui-muted small ui-sec-extra">独立预算，默认上限 $0.08</span>
        </div>

        <div class="ui-sec-title">当前选中的吧</div>
        <div v-if="!board.bars.length" class="ui-muted">还没有选出可采集的吧。</div>
        <div v-for="b in board.bars" :key="b.name" class="ui-card bar">
          <div class="ui-row wrap">
            <strong>{{ b.name }}</strong>
            <span v-for="f in b.from" :key="f" class="ui-tag info">{{ BAR_SOURCE_LABEL[f] ?? f }}</span>
            <span class="ui-tag ui-sec-extra" :class="b.valid === true ? 'good' : b.valid === false ? 'bad' : ''">
              {{ b.valid === true ? '可采集' : b.valid === false ? '抓不到足够帖子' : '未验证' }}
            </span>
          </div>
          <div class="ui-muted small">上次采集 {{ time(b.last_collect_at) }} · 已见 {{ b.seen }} 帖</div>
        </div>

        <div class="run">
          <button type="button" class="run-btn" :disabled="!canRun" data-testid="corpus-run" @click="runOnce">
            <Play :size="12" />
            <template v-if="runBusy">采集中…</template>
            <template v-else-if="cooldownLeft > 0">请稍候 {{ cooldownLeft }} 秒</template>
            <template v-else>立即采集一次</template>
          </button>
          <div class="ui-muted small">一次会占用共用浏览器约 6~50 秒，居民的贴吧 / 抖音浏览会排队。</div>
          <ul v-if="runLines.length" class="run-lines" :class="{ bad: !runOk }" data-testid="corpus-run-result">
            <li v-for="(l, i) in runLines" :key="i">{{ l }}</li>
          </ul>
        </div>
      </template>

      <!-- 2. digests -->
      <template v-else-if="sub === 'digests'">
        <div v-if="!board.digests.length" class="ui-muted">还没有已理解的内容。</div>
        <article v-for="d in board.digests" :key="d.id" class="ui-card digest">
          <div class="ui-row wrap">
            <component :is="d.platform === 'douyin' ? Clapperboard : MessagesSquare" :size="13" />
            <span class="ui-tag">{{ platformLabel(d.platform) }}</span>
            <span v-if="d.community" class="ui-muted small">{{ d.community }}</span>
            <span class="ui-muted small ui-sec-extra">{{ time(d.at) }}</span>
          </div>
          <a v-if="d.url" class="d-title" :href="d.url" target="_blank" rel="noopener noreferrer">{{ d.title || '（无标题）' }} <ExternalLink :size="11" /></a>
          <div v-else class="d-title">{{ d.title || '（无标题）' }}</div>
          <div v-if="d.topic" class="small"><span class="ui-muted">主题</span> {{ d.topic }}</div>
          <p v-if="d.summary" class="d-sum">{{ d.summary }}</p>
          <div v-if="d.key_points.length" class="chips">
            <span v-for="(k, i) in d.key_points" :key="i" class="ui-tag info">{{ k }}</span>
          </div>
          <div v-if="d.mood || d.background" class="ui-muted small">
            <template v-if="d.mood">情绪：{{ d.mood }}</template>
            <template v-if="d.mood && d.background"> · </template>
            <template v-if="d.background">背景：{{ d.background }}</template>
          </div>
        </article>
      </template>

      <!-- 3. terms -->
      <template v-else-if="sub === 'terms'">
        <div class="ui-row wrap">
          <button v-for="f in TERM_FILTERS" :key="f.key" type="button" class="ui-chip-btn" :class="{ active: termFilter === f.key }" @click="termFilter = f.key">
            {{ f.label }}
          </button>
          <span class="ui-muted small ui-sec-extra">按来源数排序 · 共 {{ terms.length }} 条</span>
        </div>
        <div v-if="!terms.length" class="ui-muted">没有符合的词条。</div>
        <div v-for="t in terms" :key="t.term" class="ui-card term" :class="{ dim: t.usage === 'understand_only' }">
          <div class="ui-row wrap">
            <strong class="term-name">{{ t.term }}</strong>
            <span class="ui-tag" :class="{ good: t.usage === 'can_use', warn: t.usage === 'candidate', bad: t.usage === 'understand_only' }" :title="TERM_USAGE_META[t.usage].hint">
              {{ TERM_USAGE_META[t.usage].label }}
            </span>
            <span v-if="t.vibe" class="ui-muted small">{{ t.vibe }}</span>
            <span class="ui-muted small ui-sec-extra ui-num">{{ t.source_count }} 个来源 · {{ t.occurrences }} 次</span>
          </div>
          <div v-if="t.meaning" class="small">{{ t.meaning }}</div>
          <div v-if="t.usage === 'understand_only'" class="mute-note">仅用于听懂，不会说出口</div>
          <div class="ui-muted small">
            {{ t.platforms.map(platformLabel).join(' / ') || '—' }} · 最近 {{ time(t.last_seen) }}
          </div>
        </div>
      </template>

      <!-- 4. style -->
      <template v-else>
        <div class="ui-sec-title">共享语风板</div>
        <div v-if="!board.styles.length" class="ui-muted">等待采集。</div>
        <div v-for="s in board.styles" :key="s.key" class="ui-card">
          <div class="ui-row wrap">
            <span class="ui-tag">{{ splitKey(s.key).platform }}</span>
            <strong>{{ splitKey(s.key).community }}</strong>
            <span class="ui-muted small ui-sec-extra">{{ s.samples }} 个样本</span>
          </div>
          <div class="small">平均句长 <strong class="ui-num">{{ s.avg_len.toFixed(1) }}</strong> 字 · 短句占比 <strong class="ui-num">{{ pct(s.short_ratio) }}</strong></div>
          <div v-if="s.particles.length" class="chips"><span v-for="p in s.particles" :key="p" class="ui-tag">{{ p }}</span></div>
          <div v-if="s.registers.length" class="ui-muted small">语气：{{ s.registers.join('、') }}</div>
          <ul v-if="s.phrases.length" class="phrases">
            <li v-for="(ph, i) in s.phrases" :key="i"><span class="ui-muted">{{ ph.scene }}</span> {{ ph.pattern }}<span v-if="ph.n" class="ui-muted"> ×{{ ph.n }}</span></li>
          </ul>
        </div>

        <div class="ui-sec-title">
          居民语风卡
          <span class="ui-tag ui-sec-extra" :class="phase.active ? 'good' : 'warn'">{{ phase.active ? '已生效' : '预览，尚未生效' }}</span>
        </div>
        <div v-if="!style?.residents.length" class="ui-muted">后端还没有返回居民语风卡。</div>
        <div v-for="r in style?.residents ?? []" :key="r.resident_id" class="ui-card">
          <div class="ui-row wrap">
            <strong>{{ nameOf(r.resident_id) }}</strong>
            <span v-if="!r.features" class="ui-muted small ui-sec-extra">等待采集</span>
          </div>
          <template v-if="r.features">
            <div class="small">
              句长 <strong class="ui-num">{{ r.features.len[0] }}–{{ r.features.len[1] }}</strong> 字 · 短句占比
              <strong class="ui-num">{{ pct(r.features.short_ratio) }}</strong>
            </div>
            <div v-if="r.features.particles.length" class="chips"><span v-for="p in r.features.particles" :key="p" class="ui-tag">{{ p }}</span></div>
            <ul v-if="r.features.phrases.length" class="phrases">
              <li v-for="(ph, i) in r.features.phrases" :key="i"><span class="ui-muted">今日句式 · {{ ph.scene }}</span> {{ ph.pattern }}</li>
            </ul>
            <div v-if="r.features.note" class="ui-muted small">{{ r.features.note }}</div>
          </template>
          <ul v-if="r.lines.length" class="lines">
            <li v-for="(l, i) in r.lines" :key="i">{{ l }}</li>
          </ul>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.corpus {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.small {
  font-size: 12px;
}
.privacy {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 9px;
  border-radius: 9px;
  background: rgba(15, 118, 110, 0.08);
  color: #0f766e;
  font-size: 11.5px;
  line-height: 1.4;
}
.phase {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 11px;
  border-radius: 10px;
  font-size: 12.5px;
}
.phase.shadow {
  background: #fef3c7;
  border: 1px solid #f59e0b;
  color: #92400e;
}
.phase.live {
  background: #dcfce7;
  border: 1px solid #16a34a;
  color: #166534;
}
.phase.off {
  background: #f1f5f9;
  border: 1px solid #94a3b8;
  color: #475569;
}
.subtabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.stat-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.stat {
  padding: 7px 9px;
}
.stat .n {
  font-size: 18px;
  font-weight: 700;
}
.bar,
.digest,
.term {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.d-title {
  font-weight: 700;
  font-size: 13px;
  color: inherit;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
a.d-title:hover {
  text-decoration: underline;
}
.d-sum {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.term.dim {
  opacity: 0.6;
  background: rgba(148, 163, 184, 0.12);
}
.mute-note {
  font-size: 11.5px;
  font-weight: 600;
  color: #9f1239;
}
.term-name {
  font-size: 14px;
}
.phrases,
.lines,
.run-lines {
  margin: 0;
  padding-left: 16px;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.lines {
  color: #475569;
}
.run {
  display: flex;
  flex-direction: column;
  gap: 5px;
  align-items: flex-start;
}
.run-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 14px;
  border-radius: 9px;
  border: 1px solid var(--accent-teal);
  background: var(--accent-teal);
  color: #fff;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
}
.run-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.run-lines {
  color: #0f766e;
  font-weight: 600;
}
.run-lines.bad {
  color: #b91c1c;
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
