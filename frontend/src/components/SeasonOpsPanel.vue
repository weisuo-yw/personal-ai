<script setup lang="ts">
import { computed, ref } from 'vue';
import { RefreshCw, Trophy } from 'lucide-vue-next';
import { useWorldStore } from '@/stores/world';

/**
 * Landlord-only ops: the QQ recognition season board and a manual read-only weekly review.
 * Privacy: scores / ranks stay inside this panel (never copied into bubbles, 3D overhead text or the public feed).
 */
const store = useWorldStore();
const busy = ref(false);
const reviewBusy = ref(false);
const note = ref('');
const reportDate = ref('');
const force = ref(false);

const season = computed(() => store.qqSeason);
const rows = computed(() => [...(season.value?.residents ?? [])].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)));
const nameOf = (id: string, fb: string) => store.residents.find((r) => r.resident_id === id)?.name || fb || id;

async function loadSeason(): Promise<void> {
  busy.value = true;
  try {
    await store.fetchQqSeason();
  } finally {
    busy.value = false;
  }
}

const dateOk = computed(() => !reportDate.value || /^\d{4}-\d{2}-\d{2}$/.test(reportDate.value));

async function runReview(): Promise<void> {
  if (reviewBusy.value || !dateOk.value) return;
  reviewBusy.value = true;
  try {
    const res = await store.runSeasonReview({
      ...(reportDate.value ? { report_date: reportDate.value } : {}),
      ...(force.value ? { force: true } : {}),
    });
    note.value = res.result?.report_date ? `${res.message}（${res.result.report_date}）` : res.message;
  } finally {
    reviewBusy.value = false;
  }
}
</script>

<template>
  <section class="ops" data-testid="season-ops">
    <div class="head">
      <strong><Trophy :size="13" /> QQ 认可榜（房东专属）</strong>
      <button type="button" class="mini" :disabled="busy" @click="loadSeason">
        <RefreshCw :size="11" :class="{ spin: busy }" /> {{ season ? '刷新' : '加载' }}
      </button>
    </div>
    <div class="privacy">分数与排名仅在此面板显示，不会出现在居民气泡或 3D 场景中。</div>

    <div v-if="!season" class="muted">点击「加载」读取本周 QQ 认可榜。</div>
    <div v-else-if="!season.enabled" class="muted">后端未启用 QQ 周赛。</div>
    <template v-else>
      <div v-if="season.payout !== null" class="muted">本周奖励：{{ season.payout }}</div>
      <div v-if="!rows.length" class="muted">本周还没有榜单数据。</div>
      <ol v-else class="board">
        <li v-for="r in rows" :key="r.resident_id" :class="{ out: r.opted_out }">
          <span class="rk">{{ r.rank ?? '—' }}</span>
          <span class="nm">{{ nameOf(r.resident_id, r.name) }}</span>
          <span v-if="r.opted_out" class="opt">已退出周赛</span>
          <span v-else class="sc">{{ r.score ?? '—' }}</span>
        </li>
      </ol>
    </template>

    <div class="head review">
      <strong>手动周复盘（只读报告）</strong>
    </div>
    <div class="row">
      <input v-model="reportDate" type="text" placeholder="YYYY-MM-DD（留空 = 本周）" :class="{ bad: !dateOk }" maxlength="10" />
      <label class="chk"><input v-model="force" type="checkbox" /> 强制重新生成</label>
      <button type="button" class="go" :disabled="reviewBusy || !dateOk" @click="runReview">{{ reviewBusy ? '生成中…' : '生成' }}</button>
    </div>
    <div v-if="note" class="note">{{ note }}</div>
  </section>
</template>

<style scoped>
.ops {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 11px;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.9);
  margin-top: 10px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
}
.head strong {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.head.review {
  margin-top: 4px;
}
.privacy {
  font-size: 11px;
  color: #b45309;
}
.muted {
  font-size: 12px;
  color: var(--text-muted);
}
.mini {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  background: #fff;
  font-size: 11px;
  cursor: pointer;
}
.board {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.board li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 7px;
  border-radius: 8px;
  background: #f8fafc;
  font-size: 12.5px;
}
.board li.out {
  opacity: 0.6;
}
.rk {
  width: 18px;
  font-weight: 800;
  color: #0f766e;
  font-variant-numeric: tabular-nums;
}
.nm {
  font-weight: 600;
}
.sc,
.opt {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.row input[type='text'] {
  flex: 1;
  min-width: 120px;
  padding: 4px 7px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}
.row input.bad {
  border-color: #dc2626;
}
.chk {
  font-size: 11.5px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.go {
  padding: 4px 12px;
  border-radius: 8px;
  border: 1px solid var(--accent-teal);
  background: var(--accent-teal);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.go:disabled {
  opacity: 0.5;
  cursor: default;
}
.note {
  font-size: 12px;
  font-weight: 600;
  color: #0f766e;
}
</style>
