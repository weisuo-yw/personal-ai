<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { MessagesSquare, X } from 'lucide-vue-next';
import type { AuditEntry, ResidentId } from '@/api/types';
import { useWorldStore } from '@/stores/world';
import { formatBeijingTime, RESIDENT_META } from '@/utils/event-format';

/** "QQ 群友视窗": what the group chat sees — only messages that left the house via the shared QQ phone. */
const store = useWorldStore();
const audit = ref<AuditEntry[]>([]);
let timer = 0;

async function load() {
  try {
    audit.value = await store.fetchAudit();
  } catch {
    // keep last list
  }
}

onMounted(() => {
  void load();
  timer = window.setInterval(load, 20_000);
});
onUnmounted(() => clearInterval(timer));

const phone = computed(() => store.devices.find((d) => d.device_id === 'shared_qq_phone'));
const holderName = computed(() =>
  phone.value?.holder_id ? store.residents.find((r) => r.resident_id === phone.value?.holder_id)?.name || phone.value.holder_id : '无人持机',
);

const messages = computed(() =>
  [...audit.value]
    .sort((a, b) => formatBeijingTime(a.created_at).ms - formatBeijingTime(b.created_at).ms)
    .slice(-40)
    .map((a) => {
      const meta = RESIDENT_META[a.author_resident_id as ResidentId] || RESIDENT_META.system;
      return {
        id: a.id,
        name: store.residents.find((r) => r.resident_id === a.author_resident_id)?.name || meta.name,
        accent: meta.accent,
        portrait: meta.portraitUrl,
        hueB: meta.isVariantB,
        text: a.content_summary,
        time: formatBeijingTime(a.created_at).text.slice(0, 5),
        recalled: a.recalled,
      };
    }),
);
</script>

<template>
  <section class="qq-window glass-card" :class="{ compact: store.showDeepObserve }" aria-label="QQ 群友视窗">
    <header class="qq-head">
      <MessagesSquare :size="16" />
      <div>
        <div class="qq-title">唐人小筑 · 合租屋共用号</div>
        <div class="qq-sub">群友只能看到通过共用 QQ 手机发出的消息 · 当前持机：{{ holderName }}</div>
      </div>
      <button class="btn btn-icon" title="回到上帝视角" @click="store.viewMode = 'god'"><X :size="15" /></button>
    </header>
    <div class="qq-body">
      <div v-if="!messages.length" class="ui-muted">群里还很安静。</div>
      <div v-for="m in messages" :key="m.id" class="msg">
        <img v-if="m.portrait" :src="m.portrait" class="avatar" :class="{ 'hue-b': m.hueB }" alt="" />
        <div class="bubble-wrap">
          <div class="meta">
            <span class="name">共用号（{{ m.name }} 执笔）</span>
            <span class="time">{{ m.time }}</span>
          </div>
          <div class="bubble" :class="{ recalled: m.recalled }" :style="{ borderLeftColor: m.accent }">
            {{ m.recalled ? '（消息已撤回）' : m.text }}
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.qq-window {
  position: absolute;
  left: 14px;
  top: 112px;
  bottom: 110px;
  width: 360px;
  max-width: calc(100vw - 28px);
  z-index: 27;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.qq-window.compact {
  bottom: 300px;
}
.qq-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-subtle);
}
.qq-head .btn {
  margin-left: auto;
}
.qq-title {
  font-size: 14px;
  font-weight: 700;
}
.qq-sub {
  font-size: 11.5px;
  color: var(--text-muted);
}
.qq-body {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: #f4f6f8;
}
.msg {
  display: flex;
  gap: 8px;
  align-items: flex-start;
}
.avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  object-fit: cover;
  object-position: top center;
  border: 1px solid var(--border-subtle);
  background: #ffffff;
}
.avatar.hue-b {
  filter: saturate(0.85) brightness(0.97);
}
.bubble-wrap {
  min-width: 0;
  flex: 1;
}
.meta {
  display: flex;
  gap: 6px;
  font-size: 11px;
  color: var(--text-muted);
  margin-bottom: 2px;
}
.bubble {
  display: inline-block;
  max-width: 100%;
  padding: 7px 10px;
  border-radius: 4px 12px 12px 12px;
  background: #ffffff;
  border: 1px solid var(--border-subtle);
  border-left: 3px solid;
  font-size: 12.5px;
  line-height: 1.45;
  word-break: break-word;
}
.bubble.recalled {
  color: var(--text-muted);
  font-style: italic;
}
@media (max-width: 768px) {
  .qq-window {
    top: 100px;
    bottom: 120px;
    left: 8px;
  }
}
</style>
