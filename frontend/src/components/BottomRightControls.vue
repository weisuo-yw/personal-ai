<script setup lang="ts">
import { computed } from 'vue';
import { Activity, BellRing, Eye, FileCheck2, Gift, MessagesSquare, Power } from 'lucide-vue-next';
import { useWorldStore } from '@/stores/world';

/** Bottom-right dock: view switch, draft entry, resident B switch, blindbox air-drop, deep-observe bar. */
const store = useWorldStore();
const claudeB = computed(() => store.residents.find((r) => r.resident_id === 'claude-b') || null);

async function toggleB() {
  if (!claudeB.value) return;
  try {
    await store.toggleResidentEnabled('claude-b', !claudeB.value.enabled);
  } catch (err) {
    store.lastError = err instanceof Error ? err.message : String(err);
  }
}
</script>

<template>
  <div class="br-dock">
    <div class="seg glass-pill" role="group" aria-label="视角切换">
      <button class="seg-btn" :class="{ active: store.viewMode === 'god' }" @click="store.viewMode = 'god'">
        <Eye :size="14" /> 上帝视角
      </button>
      <button class="seg-btn" :class="{ active: store.viewMode === 'qq' }" @click="store.viewMode = 'qq'">
        <MessagesSquare :size="14" /> QQ 群友视窗
      </button>
    </div>

    <div class="dock-row">
      <button
        v-if="!store.isViewer"
        class="btn glass-pill dock-btn"
        :class="{ alert: store.unreadDraftCount > 0 }"
        title="草稿审批"
        @click="store.openDrawer(store.showDraftDrawer ? null : 'draft')"
      >
        <BellRing v-if="store.unreadDraftCount > 0" :size="15" />
        <FileCheck2 v-else :size="15" />
        草稿
        <span v-if="store.unreadDraftCount > 0" class="count">{{ store.unreadDraftCount }}</span>
      </button>

      <button
        v-if="claudeB && !store.isViewer"
        class="btn glass-pill dock-btn"
        :class="{ off: !claudeB.enabled }"
        :title="claudeB.enabled ? '让克劳德B 休眠（省算力）' : '唤醒克劳德B'"
        @click="toggleB"
      >
        <Power :size="15" />
        居民 B {{ claudeB.enabled ? '在线' : '休眠' }}
      </button>

      <button v-if="!store.isViewer" class="btn glass-pill dock-btn" title="盲盒空投" @click="store.showBlindboxModal = true">
        <Gift :size="15" /> 盲盒
      </button>

      <button
        class="btn glass-pill dock-btn"
        :class="{ on: store.showDeepObserve }"
        title="深度观察底栏"
        @click="store.showDeepObserve = !store.showDeepObserve"
      >
        <Activity :size="15" /> 观察
      </button>
    </div>
  </div>
</template>

<style scoped>
.br-dock {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 26;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}

.seg {
  display: inline-flex;
  padding: 3px;
  gap: 2px;
}

.seg-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 11px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.seg-btn.active {
  background: var(--accent-teal);
  color: #ffffff;
}

.dock-row {
  display: flex;
  gap: 6px;
}

.dock-btn {
  min-height: 34px;
  padding: 5px 11px;
  font-size: 12.5px;
  border-radius: 999px;
}

.dock-btn.alert {
  background: #fef3c7;
  border-color: #f59e0b;
  color: #92400e;
}

.dock-btn.off {
  color: var(--text-muted);
}

.dock-btn.on {
  border-color: var(--accent-teal);
  color: var(--accent-teal);
}

.count {
  background: #dc2626;
  color: #ffffff;
  border-radius: 999px;
  padding: 0 6px;
  font-size: 11px;
}

@media (max-width: 768px) {
  .br-dock {
    bottom: 8px;
    right: 8px;
  }
  .dock-btn {
    padding: 5px 9px;
  }
}
</style>
