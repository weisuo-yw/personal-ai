<script setup lang="ts">
import { PauseCircle } from 'lucide-vue-next';
import { useWorldStore } from '@/stores/world';

/**
 * v2.5: the landlord paused the AI residents' quota limits for a while. Shown only while the window is active
 * (store.quotaBanner is null once it expires, so a stale banner can never linger). Hidden in read-only share mode.
 */
const store = useWorldStore();
</script>

<template>
  <div
    v-if="store.quotaBanner && !store.isViewer"
    class="quota-banner"
    :class="store.quotaBanner.tone"
    role="status"
    data-testid="quota-banner"
    :title="`每家每天仍有熔断线；到期自动恢复原有限额（剩余 ${store.quotaBanner.leftText}）`"
  >
    <PauseCircle :size="14" />
    <span>额度限制已暂停，至 <strong>{{ store.quotaBanner.untilText }}</strong> 自动恢复</span>
    <span class="left">剩余 {{ store.quotaBanner.leftText }}</span>
  </div>
</template>

<style scoped>
.quota-banner {
  pointer-events: auto;
  flex: 0 0 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 5px 12px;
  border-radius: 10px;
  font-size: 12.5px;
  border: 1px solid rgba(15, 118, 110, 0.35);
  background: rgba(15, 118, 110, 0.12);
  color: #0f5f58;
}
.quota-banner.warn {
  border-color: #f59e0b;
  background: #fef3c7;
  color: #92400e;
}
.left {
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}
</style>
