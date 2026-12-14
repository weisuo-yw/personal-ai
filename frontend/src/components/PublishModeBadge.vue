<script setup lang="ts">
import { computed } from 'vue';
import { ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-vue-next';
import { publishModeOf } from '@/api/v24-normalize';
import { useWorldStore } from '@/stores/world';

/**
 * Live state of the tieba / douyin comment policy, straight from `/api/feeds/status` (never assumed).
 *  auto     -> red:   residents publish with the logged-in account, no approval
 *  approval -> green: the landlord approves first
 *  off      -> grey:  nothing can be published
 */
const store = useWorldStore();
const mode = computed(() => (store.feedsStatus ? publishModeOf(store.feedsStatus) : null));
</script>

<template>
  <div v-if="mode" class="pub-badge" :class="`m-${mode}`" role="status" data-testid="publish-mode-badge">
    <ShieldAlert v-if="mode === 'auto'" :size="14" />
    <ShieldCheck v-else-if="mode === 'approval'" :size="14" />
    <ShieldOff v-else :size="14" />
    <span v-if="mode === 'auto'">自主直发中：居民会直接用已登录账号发评论，不经审批</span>
    <span v-else-if="mode === 'approval'">需房东审批后发布</span>
    <span v-else>评论发布已关闭</span>
  </div>
</template>

<style scoped>
.pub-badge {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: 9px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.35;
}
.m-auto {
  background: #fee2e2;
  border: 1px solid #dc2626;
  color: #b91c1c;
}
.m-approval {
  background: #dcfce7;
  border: 1px solid #16a34a;
  color: #166534;
}
.m-off {
  background: #f1f5f9;
  border: 1px solid #94a3b8;
  color: #475569;
}
</style>
