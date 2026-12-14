<script setup lang="ts">
import { computed, ref } from 'vue';
import { BookMarked, Cloud, CloudRain, Sun, Timer, ZapOff, Zap } from 'lucide-vue-next';
import type { HouseRule } from '@/api/types';
import { useWorldStore } from '@/stores/world';
import { RESIDENT_META } from '@/utils/event-format';
import { formatCountdown } from '@/utils/time';

const store = useWorldStore();
const flags = computed(() => store.extras.flags);
const cycles = computed(() => store.extras.cycles);
const gazette = computed(() => store.extras.gazette);
const openIssue = ref<string | null>(null);
const powerBusy = ref(false);
const powerMsg = ref<{ ok: boolean; message: string } | null>(null);

async function setPower(active: boolean) {
  powerBusy.value = true;
  try {
    powerMsg.value = await store.setBlackout(active, 30);
  } finally {
    powerBusy.value = false;
  }
}

const nameOf = (id: string) =>
  id === 'admin' ? '主人' : store.residents.find((r) => r.resident_id === id)?.name || RESIDENT_META[id as keyof typeof RESIDENT_META]?.name || id;

const weatherLabel = computed(
  () => ({ sunny: '晴', cloudy: '多云', rainy: '下雨', snowy: '下雪', foggy: '有雾' })[store.weather] || '晴',
);

const groups = computed(() => {
  const by: Record<'active' | 'voting' | 'repealed', HouseRule[]> = { active: [], voting: [], repealed: [] };
  for (const r of store.houseRules) by[r.status || (r.active ? 'active' : 'repealed')].push(r);
  return [
    { key: 'voting' as const, label: '投票中', tag: 'warn', items: by.voting },
    { key: 'active' as const, label: '生效', tag: 'good', items: by.active },
    { key: 'repealed' as const, label: '废止', tag: '', items: by.repealed },
  ].filter((g) => g.items.length);
});

function votesOf(rule: HouseRule): { yes: number; no: number } {
  const v = Object.values(rule.votes || {});
  return { yes: v.filter((x) => /yes|agree|赞成/i.test(x)).length, no: v.filter((x) => /no|reject|反对/i.test(x)).length };
}

const now = computed(() => {
  void store.extras;
  return Date.now();
});
</script>

<template>
  <div class="ui-stack">
    <div class="status-row">
      <div class="ui-card stat">
        <Sun v-if="store.weather === 'sunny'" :size="16" />
        <Cloud v-else-if="store.weather === 'cloudy'" :size="16" />
        <CloudRain v-else :size="16" />
        <div>
          <div class="ui-muted">天气</div>
          <strong>{{ weatherLabel }}</strong>
        </div>
      </div>
      <div class="ui-card stat" :class="{ dark: flags.is_blackout }">
        <ZapOff v-if="flags.is_blackout" :size="16" />
        <Zap v-else :size="16" />
        <div>
          <div class="ui-muted">供电</div>
          <strong>{{ flags.is_blackout ? '停电中' : '正常' }}</strong>
          <div v-if="flags.is_blackout && flags.blackout_until > now" class="ui-muted">
            约 {{ formatCountdown(flags.blackout_until - now) }} 后恢复
          </div>
        </div>
        <button
          v-if="!store.isViewer"
          class="ui-chip-btn power-btn"
          :disabled="powerBusy"
          :title="flags.is_blackout ? 'POST /api/world/blackout { active: false }' : 'POST /api/world/blackout { durationMinutes: 30 }'"
          @click="setPower(!flags.is_blackout)"
        >
          {{ flags.is_blackout ? '提前来电' : '停电 30 分钟' }}
        </button>
      </div>
    </div>
    <div v-if="powerMsg" class="ui-muted" :class="powerMsg.ok ? 'ui-pos' : 'ui-neg'">{{ powerMsg.message }}</div>

    <div class="ui-sec-title"><Timer :size="13" /> 周期事件倒计时</div>
    <div v-for="c in cycles" :key="c.id" class="cycle-row">
      <div class="cycle-main">
        <strong>{{ c.label }}</strong>
        <span v-if="c.description" class="ui-muted">{{ c.description }}</span>
      </div>
      <span class="ui-tag info ui-num">{{ formatCountdown(c.next_at - now) }}</span>
    </div>

    <div class="ui-sec-title">合租公约</div>
    <div v-if="!groups.length" class="ui-muted">暂无公约。</div>
    <template v-for="g in groups" :key="g.key">
      <div v-for="rule in g.items" :key="rule.id" class="rule" :class="g.key">
        <div class="rule-head">
          <span class="ui-tag" :class="g.tag">{{ g.label }}</span>
          <span class="ui-muted">起草：{{ nameOf(rule.created_by) }}</span>
          <span v-if="g.key === 'voting'" class="votes ui-num">赞成 {{ votesOf(rule).yes }} · 反对 {{ votesOf(rule).no }}</span>
        </div>
        <div class="rule-text">{{ rule.title }}</div>
      </div>
    </template>

    <div class="ui-sec-title"><BookMarked :size="13" /> 黑历史月报归档</div>
    <div v-if="!gazette.length" class="ui-muted">第一期月报将在月初自动出刊。</div>
    <div v-for="issue in gazette" :key="issue.id" class="ui-card issue">
      <button class="issue-head" @click="openIssue = openIssue === issue.id ? null : issue.id">
        <strong>{{ issue.title }}</strong>
        <span class="ui-muted">{{ issue.month }}</span>
      </button>
      <ul v-if="openIssue === issue.id" class="issue-list">
        <li v-for="(h, i) in issue.highlights" :key="i">{{ h }}</li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.status-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.stat {
  display: flex;
  align-items: center;
  gap: 10px;
}
.power-btn {
  margin-left: auto;
}
.stat.dark .power-btn {
  background: #334155;
  color: #e2e8f0;
}
.stat.dark {
  background: #1f2937;
  color: #e2e8f0;
  border-color: #1f2937;
}
.stat.dark .ui-muted {
  color: #94a3b8;
}
.cycle-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 11px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid var(--border-subtle);
  font-size: 12.5px;
}
.cycle-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.cycle-main .ui-muted {
  font-size: 11px;
}
.rule {
  padding: 9px 11px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid var(--border-subtle);
  font-size: 12.5px;
}
.rule.voting {
  border-color: #fde68a;
}
.rule.repealed .rule-text {
  color: var(--text-muted);
  text-decoration: line-through;
}
.rule-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 3px;
}
.votes {
  margin-left: auto;
  font-size: 11px;
  font-weight: 700;
  color: #b45309;
}
.issue-head {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
  font-size: 12.5px;
  color: var(--text-main);
}
.issue-list {
  margin: 8px 0 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.6;
}
</style>
