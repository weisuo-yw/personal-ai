<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowDownLeft, ArrowLeftRight, CalendarClock, Gift, HandCoins, Lock, PiggyBank, Snowflake, Sprout } from 'lucide-vue-next';
import type { ResidentId } from '@/api/types';
import type { UpgradeItemV2 } from '@/api/v2-types';
import { useWorldStore } from '@/stores/world';
import { formatBeijingTime, RESIDENT_META } from '@/utils/event-format';
import { computeGrocerySurplus, formatSigned } from '@/utils/surplus';
import { formatCountdown } from '@/utils/time';

const store = useWorldStore();
const ledger = computed(() => store.extras.ledger);
const upgrades = computed(() => store.extras.upgrades);
const fund = computed(() => store.economy.shared_fund);
const reserve = computed(() => ledger.value.weekly_reserve);
const surplus = computed(() => computeGrocerySurplus(fund.value, reserve.value));
const frozen = computed(() => store.extras.flags.is_crowdfunding_frozen);

const countdown = computed(() => {
  void store.extras; // re-evaluates with the store clock tick
  return formatCountdown(ledger.value.next_settlement_at - Date.now());
});

const nameOf = (id?: string) => {
  if (!id) return '';
  if (id === 'shared_fund') return '公用基金';
  if (id === 'admin') return '主人';
  return store.residents.find((r) => r.resident_id === id)?.name || RESIDENT_META[id as keyof typeof RESIDENT_META]?.name || upgrades.value.find((u) => u.upgrade_id === id)?.name || id;
};

const tiers = computed(() =>
  [1, 2, 3, 4].map((tier) => ({ tier, items: upgrades.value.filter((u) => u.tier === tier) })).filter((t) => t.items.length),
);
const crowdfunds = computed(() =>
  upgrades.value
    .filter((u) => u.status !== 'unlocked' && u.target_cost > 0)
    .sort((a, b) => (a.status === b.status ? b.progress_pct - a.progress_pct : a.status === 'funding' ? -1 : 1)),
);

function contributorList(u: UpgradeItemV2): string {
  return Object.entries(u.contributors)
    .sort((a, b) => b[1] - a[1])
    .map(([id, amt]) => `${nameOf(id)} ¥${amt}`)
    .join(' · ');
}

// ---- write actions (Live: REST; Mock: rehearsal) ----
const IDS: ResidentId[] = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'];
const busy = ref(false);
const actionMsg = ref<{ ok: boolean; message: string } | null>(null);
const cfOpen = ref<string | null>(null);
const cfForm = ref<{ residentId: ResidentId; amount: number; useSharedFund: boolean }>({
  residentId: 'claude-a',
  amount: 20,
  useSharedFund: false,
});
const tipForm = ref<{ residentId: ResidentId; amount: number }>({ residentId: 'claude-a', amount: 10 });

async function run(action: () => Promise<{ ok: boolean; message: string }>) {
  busy.value = true;
  try {
    actionMsg.value = await action();
  } finally {
    busy.value = false;
  }
}

function contribute(u: UpgradeItemV2) {
  const f = cfForm.value;
  void run(() => store.contributeUpgrade(u.upgrade_id, f.residentId, Number(f.amount) || 0, f.useSharedFund));
}

function tip() {
  const f = tipForm.value;
  void run(() => store.landlordTip(f.residentId, Number(f.amount) || 0));
}

const INCOME_COLS: Array<{ key: string; label: string }> = [
  { key: 'qq', label: 'QQ' },
  { key: 'external', label: '外部' },
  { key: 'diary_hobby', label: '日记爱好' },
  { key: 'reward', label: '奖励' },
  { key: 'total', label: '合计' },
];
const incomeRows = computed(() =>
  Object.entries(ledger.value.per_resident_income).map(([id, v]) => ({ id, name: nameOf(id), v: v || {} })),
);

const savings = computed(() =>
  Object.entries(ledger.value.private_savings).map(([id, amt]) => ({ id, name: nameOf(id), amount: amt ?? 0 })),
);
</script>

<template>
  <div class="ui-stack">
    <div class="fund-card">
      <div>
        <div class="ui-muted">公用基金</div>
        <div class="fund-value ui-num">¥{{ fund.toFixed(1) }}</div>
        <div class="fund-sub">
          买菜盈余 <strong :class="surplus < 0 ? 'ui-neg' : 'ui-pos'">{{ formatSigned(surplus) }}</strong>
        </div>
      </div>
      <div class="countdown">
        <CalendarClock :size="15" />
        <div>
          <div class="ui-muted">周日 {{ reserve }} 元结算</div>
          <div class="cd-value">{{ countdown }}</div>
        </div>
      </div>
    </div>

    <div class="ui-grid-2">
      <div class="ui-card track">
        <div class="ui-sec-title"><ArrowDownLeft :size="13" /> 外部进账</div>
        <div v-if="!ledger.external_income.length" class="ui-muted">暂无外部进账</div>
        <div v-for="f in ledger.external_income.slice(0, 8)" :key="f.id" class="flow-row">
          <div class="flow-main">
            <span class="flow-label">{{ f.label }}</span>
            <span class="ui-muted">{{ nameOf(f.actor_id) }} · {{ formatBeijingTime(f.created_at).text.slice(0, 5) }}</span>
          </div>
          <span class="ui-num ui-pos">+{{ f.amount }}</span>
        </div>
      </div>
      <div class="ui-card track">
        <div class="ui-sec-title"><ArrowLeftRight :size="13" /> 内部再分配</div>
        <div v-if="!ledger.internal_transfers.length" class="ui-muted">暂无内部流转</div>
        <div v-for="f in ledger.internal_transfers.slice(0, 8)" :key="f.id" class="flow-row">
          <div class="flow-main">
            <span class="flow-label">{{ f.label }}</span>
            <span class="ui-muted">{{ nameOf(f.actor_id) }}<template v-if="f.counterparty_id"> → {{ nameOf(f.counterparty_id) }}</template></span>
          </div>
          <span class="ui-num" :class="f.amount < 0 ? 'ui-neg' : 'ui-pos'">{{ formatSigned(f.amount) }}</span>
        </div>
      </div>
    </div>
    <div v-if="ledger.derived" class="ui-muted">后端尚未提供经济流水，以上为从打扫悬赏等事件推导的明细。</div>

    <div v-if="actionMsg" class="action-msg" :class="actionMsg.ok ? 'ok' : 'fail'">{{ actionMsg.message }}</div>

    <template v-if="incomeRows.length">
      <div class="ui-sec-title">
        今日收入
        <span class="ui-sec-extra ui-muted">外部进账 ¥{{ ledger.today_external_income }}</span>
      </div>
      <table class="income">
        <thead>
          <tr>
            <th></th>
            <th v-for="c in INCOME_COLS" :key="c.key">{{ c.label }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in incomeRows" :key="r.id">
            <th>{{ r.name }}</th>
            <td v-for="c in INCOME_COLS" :key="c.key" class="ui-num" :class="{ total: c.key === 'total' }">{{ r.v[c.key] ?? 0 }}</td>
          </tr>
        </tbody>
      </table>
    </template>

    <div v-if="!store.isViewer" class="ui-card tip-row">
      <Gift :size="14" />
      <strong>房东打赏</strong>
      <select v-model="tipForm.residentId" class="ui-select" aria-label="打赏对象">
        <option v-for="id in IDS" :key="id" :value="id">{{ nameOf(id) }}</option>
      </select>
      <button v-for="amt in [5, 10, 20]" :key="amt" class="ui-chip-btn" :class="{ active: tipForm.amount === amt }" @click="tipForm.amount = amt">
        ¥{{ amt }}
      </button>
      <button class="btn btn-primary btn-xs" :disabled="busy" @click="tip">打赏</button>
    </div>

    <div class="ui-sec-title"><PiggyBank :size="13" /> 私房钱</div>
    <div class="savings">
      <div v-for="s in savings" :key="s.id" class="saving">
        <span>{{ s.name }}</span>
        <strong class="ui-num">¥{{ s.amount.toFixed(1) }}</strong>
      </div>
    </div>

    <div class="ui-sec-title">欠条墙</div>
    <div v-if="!ledger.ious.length" class="ui-muted">没有欠条，大家都很守信。</div>
    <div class="iou-wall">
      <div v-for="(iou, i) in ledger.ious" :key="iou.id" class="iou" :class="iou.status" :style="{ transform: `rotate(${(i % 3) - 1}deg)` }">
        <div class="iou-amt ui-num">¥{{ iou.amount }}</div>
        <div class="iou-who">{{ nameOf(iou.debtor_id) }} 欠 {{ nameOf(iou.creditor_id) }}</div>
        <div class="iou-reason">{{ iou.reason }}</div>
        <span class="ui-tag" :class="iou.status === 'paid' ? 'good' : iou.status === 'overdue' ? 'bad' : 'warn'">
          {{ iou.status === 'paid' ? '已还' : iou.status === 'overdue' ? '逾期' : '待还' }}
        </span>
      </div>
    </div>

    <div class="ui-sec-title"><Sprout :size="13" /> 四阶成长树</div>
    <div v-if="!tiers.length" class="ui-muted">后端尚未提供升级数据。</div>
    <div class="tree">
      <div v-for="t in tiers" :key="t.tier" class="tier">
        <div class="tier-label">{{ t.tier }} 阶</div>
        <div class="tier-nodes">
          <span v-for="u in t.items" :key="u.upgrade_id" class="node" :class="u.status" :title="u.benefit_summary">
            <Lock v-if="u.status === 'locked'" :size="10" />
            {{ u.name }}
          </span>
        </div>
      </div>
    </div>

    <div class="ui-sec-title">
      众筹进行中
      <span v-if="frozen" class="ui-tag info ui-sec-extra"><Snowflake :size="11" /> 众筹冻结中</span>
    </div>
    <div v-for="u in crowdfunds" :key="u.upgrade_id" class="cf-card" :class="{ active: u.status === 'funding' }">
      <div class="cf-head">
        <strong>{{ u.name }}</strong>
        <span class="ui-tag">{{ u.tier }} 阶</span>
        <span class="ui-num cf-amt">¥{{ u.funded_amount }} / ¥{{ u.target_cost }}</span>
      </div>
      <div class="ui-track"><div class="ui-fill" :style="{ width: `${u.progress_pct}%`, background: u.status === 'funding' ? '#0f766e' : '#94a3b8' }"></div></div>
      <div class="cf-foot">
        <span class="ui-muted">{{ u.benefit_summary }}</span>
      </div>
      <div class="cf-foot">
        <span v-if="contributorList(u)" class="ui-muted">出资：{{ contributorList(u) }}</span>
        <span v-if="u.weekly_maintenance" class="ui-tag">周维护 ¥{{ u.weekly_maintenance }}</span>
        <button
          v-if="!store.isViewer"
          class="ui-chip-btn cf-btn"
          :class="{ active: cfOpen === u.upgrade_id }"
          :disabled="frozen"
          @click="cfOpen = cfOpen === u.upgrade_id ? null : u.upgrade_id"
        >
          <HandCoins :size="12" /> 出资
        </button>
      </div>
      <div v-if="cfOpen === u.upgrade_id && !store.isViewer" class="cf-form">
        <select v-model="cfForm.residentId" class="ui-select" aria-label="出资居民">
          <option v-for="id in IDS" :key="id" :value="id">{{ nameOf(id) }}</option>
        </select>
        <input v-model.number="cfForm.amount" class="ui-input amt" type="number" min="1" :max="u.target_cost" aria-label="出资金额" />
        <label class="ui-muted chk"><input v-model="cfForm.useSharedFund" type="checkbox" /> 动用公用基金</label>
        <button class="btn btn-primary btn-xs" :disabled="busy" @click="contribute(u)">确认出资</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fund-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-radius: 14px;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #065f46;
}
.fund-value {
  font-size: 24px;
  font-weight: 800;
}
.fund-sub {
  font-size: 12px;
}
.countdown {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.8);
}
.cd-value {
  font-weight: 800;
  font-size: 14px;
}
.track {
  padding: 9px 10px;
}
.flow-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 0;
  border-top: 1px dashed var(--border-subtle);
  font-size: 12px;
}
.flow-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.flow-label {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.flow-main .ui-muted {
  font-size: 10.5px;
}
.savings {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.saving {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px 4px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid var(--border-subtle);
  font-size: 11.5px;
}
.iou-wall {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.iou {
  padding: 8px;
  border-radius: 6px;
  background: #fff8db;
  border: 1px solid #fde68a;
  font-size: 11.5px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  align-items: flex-start;
}
.iou.paid {
  background: #f1f5f9;
  border-color: #e2e8f0;
  opacity: 0.8;
}
.iou.overdue {
  background: #fef2f2;
  border-color: #fecaca;
}
.iou-amt {
  font-size: 15px;
  font-weight: 800;
}
.iou-who {
  font-weight: 700;
}
.iou-reason {
  color: var(--text-muted);
  line-height: 1.35;
}
.tree {
  display: flex;
  flex-direction: column-reverse;
  gap: 6px;
  padding-left: 10px;
  border-left: 3px solid #a7c4a0;
}
.tier {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.tier-label {
  flex-shrink: 0;
  width: 34px;
  font-size: 11.5px;
  font-weight: 800;
  color: #4d7c4a;
  padding-top: 3px;
}
.tier-nodes {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.node {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid var(--border-subtle);
  background: #f8fafc;
  color: #94a3b8;
}
.node.unlocked {
  background: #ecfdf5;
  border-color: #a7f3d0;
  color: #047857;
}
.node.funding {
  background: #fffbeb;
  border-color: #fde68a;
  color: #b45309;
}
.action-msg {
  padding: 7px 10px;
  border-radius: 10px;
  font-size: 12px;
}
.action-msg.ok {
  background: #ecfdf5;
  color: #065f46;
}
.action-msg.fail {
  background: #fffbeb;
  color: #92400e;
}
.income {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
}
.income th,
.income td {
  padding: 4px 6px;
  text-align: right;
  border-bottom: 1px dashed var(--border-subtle);
}
.income thead th {
  color: var(--text-muted);
  font-weight: 600;
}
.income tbody th {
  text-align: left;
  font-weight: 700;
}
.income td.total {
  font-weight: 800;
}
.tip-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.btn-xs {
  min-height: 28px;
  padding: 3px 10px;
  font-size: 11.5px;
}
.cf-btn {
  margin-left: auto;
}
.cf-form {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--border-subtle);
}
.cf-form .amt {
  width: 72px;
}
.chk {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.cf-card {
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cf-card.active {
  border-color: #99d5c9;
}
.cf-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.cf-amt {
  margin-left: auto;
  font-size: 12px;
  font-weight: 700;
}
.cf-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11.5px;
}
</style>
