<script setup lang="ts">
// 居民抽屉「钱包」页：她自己的钱包流水（每一笔进出、原因、变完剩多少），余额一变就自动刷新。
import { computed, onUnmounted, ref, watch } from 'vue';
import { RefreshCw } from 'lucide-vue-next';
import { formatWalletDelta, formatWalletTime, mergeWalletEntries, type WalletLedgerEntry, type WalletLedgerResidentSummary } from '@/api/wallet-ledger';
import { useWorldStore } from '@/stores/world';

const props = defineProps<{
  residentId: string;
  /** 抽屉里看到的当前余额；变了就重新拉第一页 */
  balance: number;
}>();

const PAGE = 30;
const store = useWorldStore();
const entries = ref<WalletLedgerEntry[]>([]);
const summary = ref<WalletLedgerResidentSummary | null>(null);
const hasMore = ref(false);
const nextBefore = ref<number | null>(null);
const loading = ref(false);
const loadingMore = ref(false);
const error = ref<string | null>(null);
const unsupported = ref(false);
let reqSeq = 0;

async function loadFirst(): Promise<void> {
  const seq = ++reqSeq;
  const id = props.residentId;
  loading.value = entries.value.length === 0;
  error.value = null;
  try {
    const r = await store.fetchWalletLedger({ residentId: id, limit: PAGE });
    if (seq !== reqSeq || id !== props.residentId) return; // 已切到别人或有更新的请求
    unsupported.value = !!r.unsupported;
    if (r.error) error.value = r.error;
    if (!r.page) return;
    entries.value = r.page.entries;
    summary.value = r.page.residents.find((x) => x.resident_id === id) || null;
    hasMore.value = r.page.has_more;
    nextBefore.value = r.page.next_before;
  } finally {
    if (seq === reqSeq) loading.value = false;
  }
}

async function loadMore(): Promise<void> {
  if (!hasMore.value || nextBefore.value === null || loadingMore.value) return;
  const id = props.residentId;
  const seq = reqSeq;
  loadingMore.value = true;
  try {
    const r = await store.fetchWalletLedger({ residentId: id, limit: PAGE, before: nextBefore.value });
    if (seq !== reqSeq || id !== props.residentId) return;
    if (r.error) error.value = r.error;
    if (!r.page) return;
    entries.value = mergeWalletEntries(entries.value, r.page.entries);
    hasMore.value = r.page.has_more;
    nextBefore.value = r.page.next_before;
  } finally {
    loadingMore.value = false;
  }
}

// 换人：清空重拉
watch(
  () => props.residentId,
  () => {
    entries.value = [];
    summary.value = null;
    hasMore.value = false;
    nextBefore.value = null;
    unsupported.value = false;
    void loadFirst();
  },
  { immediate: true },
);

// 余额变了（买东西/打工/转账……）：稍等一下让后端记完账再拉，连续变动只拉一次
let balanceTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => props.balance,
  (next, prev) => {
    if (prev === undefined || Math.abs(next - prev) < 0.05) return;
    if (balanceTimer) clearTimeout(balanceTimer);
    balanceTimer = setTimeout(() => {
      balanceTimer = null;
      void loadFirst();
    }, 800);
  },
);
onUnmounted(() => {
  if (balanceTimer) clearTimeout(balanceTimer);
});

const opening = computed(() => entries.value.find((e) => e.opening) || null);
const rows = computed(() => entries.value.filter((e) => !e.opening));
const fmtMoney = (n: number) => `¥${n.toFixed(1)}`;
</script>

<template>
  <div class="wallet" data-testid="wallet-ledger">
    <div class="wallet-head">
      <div class="wallet-balance">
        <span class="wallet-label">余额</span>
        <strong>{{ fmtMoney(summary?.wallet ?? balance) }}</strong>
      </div>
      <div v-if="summary" class="wallet-today">
        <template v-if="summary.today_in || summary.today_out">
          今天
          <span v-if="summary.today_in" class="in">{{ formatWalletDelta(summary.today_in) }}</span>
          <span v-if="summary.today_out" class="out">{{ formatWalletDelta(summary.today_out) }}</span>
        </template>
        <template v-else>今天还没有进出</template>
        <span class="count">· 共 {{ summary.entry_count }} 笔</span>
      </div>
      <button class="btn btn-icon refresh" :disabled="loading" title="刷新" aria-label="刷新钱包流水" @click="loadFirst">
        <RefreshCw :size="14" :class="{ spin: loading }" />
      </button>
    </div>

    <div v-if="unsupported" class="muted">后端还没有钱包流水接口，需要更新并重启后端。</div>
    <div v-else-if="error && !entries.length" class="muted">{{ error }}</div>
    <div v-else-if="loading && !entries.length" class="muted">正在翻账本...</div>
    <template v-else>
      <div v-if="!rows.length" class="muted">还没有花过或进过钱。</div>
      <ul v-else class="wallet-list">
        <li v-for="e in rows" :key="e.id" class="wallet-row" :data-testid="`wallet-row-${e.id}`">
          <div class="row-main">
            <div class="row-top">
              <span class="row-reason">{{ e.reason }}</span>
              <span class="row-time">{{ formatWalletTime(e.created_at) }}</span>
            </div>
            <div v-if="e.detail" class="row-detail">{{ e.detail }}</div>
          </div>
          <div class="row-money">
            <span class="row-delta" :class="e.delta > 0 ? 'in' : 'out'">{{ formatWalletDelta(e.delta) }}</span>
            <span class="row-after">余 {{ fmtMoney(e.balance_after) }}</span>
          </div>
        </li>
      </ul>
      <button v-if="hasMore" class="btn more" :disabled="loadingMore" @click="loadMore">
        {{ loadingMore ? '加载中...' : '更早的记录' }}
      </button>
      <div v-if="error && entries.length" class="muted small">{{ error }}</div>
      <div v-if="opening && !hasMore" class="wallet-opening">
        {{ formatWalletTime(opening.created_at) }} 开始记账，当时余额 {{ fmtMoney(opening.balance_after) }}；更早的花销没有记录。
      </div>
    </template>
  </div>
</template>

<style scoped>
.wallet {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wallet-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid var(--border-subtle);
}

.wallet-balance {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.wallet-label {
  font-size: 11px;
  color: var(--text-muted);
}

.wallet-balance strong {
  font-size: 18px;
}

.wallet-today {
  flex: 1;
  font-size: 12px;
  color: var(--text-muted);
}

.wallet-today .in,
.wallet-today .out {
  margin-left: 4px;
  font-weight: 600;
}

.in {
  color: #059669;
}

.out {
  color: #dc2626;
}

.count {
  margin-left: 4px;
}

.refresh {
  flex: none;
}

.spin {
  animation: wallet-spin 0.9s linear infinite;
}

@keyframes wallet-spin {
  to {
    transform: rotate(360deg);
  }
}

.wallet-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid var(--border-subtle);
}

.wallet-row {
  display: flex;
  gap: 10px;
  padding: 8px 12px;
  font-size: 13px;
  line-height: 1.45;
}

.wallet-row + .wallet-row {
  border-top: 1px solid var(--border-subtle);
}

.row-main {
  flex: 1;
  min-width: 0;
}

.row-top {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.row-reason {
  font-weight: 600;
}

.row-time {
  font-size: 11px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.row-detail {
  font-size: 12px;
  color: var(--text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.row-money {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex: none;
  font-variant-numeric: tabular-nums;
}

.row-delta {
  font-weight: 700;
}

.row-after {
  font-size: 11px;
  color: var(--text-muted);
}

.more {
  align-self: center;
}

.muted {
  color: var(--text-muted);
  font-size: 13px;
}

.small {
  font-size: 12px;
}

.wallet-opening {
  font-size: 11.5px;
  color: var(--text-muted);
  text-align: center;
}
</style>
