<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import PublishModeBadge from '@/components/PublishModeBadge.vue';
import { feedCooldownLeftMs, formatCooldown } from '@/api/v24-feeds';
import { policyForMode, publishModeOf } from '@/api/v24-normalize';
import { publishConfirmText } from '@/api/v25-normalize';
import type { PublishMode } from '@/api/v24-types';
import { useWorldStore } from '@/stores/world';

/**
 * Landlord console for tieba / douyin commenting: off / approve-then-publish / AI direct, per-platform switches,
 * hourly + daily caps, today's counters and the risk-control cooldown (display only: never retried or bypassed).
 */
const store = useWorldStore();
const note = ref('');
const busy = ref(false);
const now = ref(Date.now());
let timer = 0;
onMounted(() => {
  timer = window.setInterval(() => {
    now.value = Date.now();
  }, 1000);
});
onUnmounted(() => window.clearInterval(timer));

const feeds = computed(() => store.feedsStatus);
const mode = computed<PublishMode>(() => publishModeOf(feeds.value));
const platforms = computed(() => {
  const f = feeds.value;
  if (!f) return [];
  const limits = f.comment_limits;
  return (
    [
      ['tieba', '贴吧', f.tieba, f.publish_platforms?.tieba ?? true],
      ['douyin', '抖音', f.douyin, f.publish_platforms?.douyin ?? true],
    ] as const
  ).map(([key, label, p, enabled]) => ({
    key,
    label,
    enabled,
    today: p.comments_today ?? 0,
    cap: limits?.max_per_day ?? null,
    cooldown: feedCooldownLeftMs(p.blocked_until, now.value),
  }));
});

// number inputs are edited locally and applied with the button, so a half-typed value never hits the backend
const hourly = ref(2);
const daily = ref(8);
watch(
  () => feeds.value?.comment_limits,
  (l) => {
    if (l) {
      hourly.value = l.max_per_hour;
      daily.value = l.max_per_day;
    }
  },
  { immediate: true },
);
const limitsDirty = computed(() => {
  const l = feeds.value?.comment_limits;
  return !!l && (l.max_per_hour !== hourly.value || l.max_per_day !== daily.value);
});

async function apply(patch: Parameters<typeof store.setPublishPolicy>[0]): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    note.value = (await store.setPublishPolicy(patch)).message;
  } finally {
    busy.value = false;
  }
}

async function setMode(next: PublishMode): Promise<void> {
  if (next === mode.value) return;
  // opening the door asks again (off -> approval / auto, approval -> auto); closing never does
  const ask = publishConfirmText(mode.value, next);
  if (ask && !window.confirm(ask)) return;
  await apply(policyForMode(next));
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(v) ? v : lo)));
async function applyLimits(): Promise<void> {
  hourly.value = clamp(hourly.value, 1, 6);
  daily.value = clamp(daily.value, 1, 24);
  await apply({ max_per_hour: hourly.value, max_per_day: daily.value });
}

const MODES: Array<{ key: PublishMode; label: string; hint: string }> = [
  { key: 'off', label: '关闭发评论', hint: '居民只能浏览，不会产生评论草稿' },
  { key: 'approval', label: '审批后发布', hint: '推荐：草稿经你批准后才会发出' },
  { key: 'auto', label: 'AI 自主直发', hint: '居民直接发到真实平台，请留意风控' },
];
</script>

<template>
  <section class="policy" data-testid="publish-policy">
    <div class="head">
      <strong>评论权限</strong>
      <span v-if="feeds && !feeds.browser_available" class="warn-chip">本机浏览器未就绪</span>
    </div>
    <PublishModeBadge />

    <div v-if="!feeds" class="muted">后端还没有提供评论权限状态（需要 v2.4 后端的 feeds_status）。</div>
    <template v-else>
      <div class="modes" role="radiogroup" aria-label="评论发布模式">
        <button
          v-for="m in MODES"
          :key="m.key"
          type="button"
          role="radio"
          class="mode"
          :class="[`m-${m.key}`, { active: mode === m.key }]"
          :aria-checked="mode === m.key"
          :disabled="busy"
          :title="m.hint"
          @click="setMode(m.key)"
        >
          {{ m.label }}
        </button>
      </div>
      <div class="muted hint">{{ MODES.find((m) => m.key === mode)?.hint }}</div>

      <div class="plats">
        <label v-for="p in platforms" :key="p.key" class="plat" :class="{ blocked: p.cooldown > 0 }">
          <input
            type="checkbox"
            :checked="p.enabled"
            :disabled="busy || mode === 'off'"
            @change="apply(p.key === 'tieba' ? { tieba_enabled: ($event.target as HTMLInputElement).checked } : { douyin_enabled: ($event.target as HTMLInputElement).checked })"
          />
          <span class="plat-name">允许{{ p.label }}评论</span>
          <span class="count">今日 {{ p.today }}<template v-if="p.cap"> / {{ p.cap }}</template></span>
          <span v-if="p.cooldown > 0" class="cool" :title="'平台触发了安全验证 / 风控，冷却结束前不会尝试发布'">冷却 {{ formatCooldown(p.cooldown) }}</span>
        </label>
      </div>

      <div class="limits">
        <label>每小时上限 <input v-model.number="hourly" type="number" min="1" max="6" :disabled="busy" /></label>
        <label>每日上限 <input v-model.number="daily" type="number" min="1" max="24" :disabled="busy" /></label>
        <button type="button" class="apply" :disabled="busy || !limitsDirty" @click="applyLimits">应用</button>
      </div>
    </template>
    <div v-if="note" class="note">{{ note }}</div>
  </section>
</template>

<style scoped>
.policy {
  padding: 10px 11px;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.9);
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.warn-chip,
.auto-chip {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
}
.warn-chip {
  background: #fef3c7;
  color: #92400e;
}
.auto-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  background: #fee2e2;
  color: #b91c1c;
}
.modes {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
}
.mode {
  padding: 6px 4px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: #fff;
  font-size: 12px;
  font-weight: 700;
  color: var(--text-muted);
  cursor: pointer;
}
.mode.active.m-off {
  background: #f1f5f9;
  border-color: #94a3b8;
  color: #334155;
}
.mode.active.m-approval {
  background: rgba(15, 118, 110, 0.12);
  border-color: var(--accent-teal);
  color: var(--accent-teal);
}
.mode.active.m-auto {
  background: #fef2f2;
  border-color: #dc2626;
  color: #b91c1c;
}
.mode:disabled {
  cursor: wait;
  opacity: 0.7;
}
.hint {
  font-size: 11.5px;
}
.muted {
  color: var(--text-muted);
  font-size: 12.5px;
}
.plats {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.plat {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  padding: 4px 6px;
  border-radius: 8px;
  background: #f8fafc;
}
.plat.blocked {
  background: #fff7ed;
}
.plat-name {
  font-weight: 600;
}
.count {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
  font-size: 12px;
}
.cool {
  font-size: 11px;
  font-weight: 700;
  padding: 0 7px;
  border-radius: 999px;
  background: #ffedd5;
  color: #c2410c;
  font-variant-numeric: tabular-nums;
}
.limits {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
}
.limits input {
  width: 52px;
  padding: 3px 5px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}
.apply {
  padding: 3px 10px;
  border-radius: 8px;
  border: 1px solid var(--accent-teal);
  background: var(--accent-teal);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.apply:disabled {
  opacity: 0.45;
  cursor: default;
}
.note {
  font-size: 12px;
  font-weight: 600;
  color: #0f766e;
}
</style>
