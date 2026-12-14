<script setup lang="ts">
import { computed } from 'vue';
import { DECOR_ITEMS } from '@/scene/decor/catalog';
import { useWorldStore } from '@/stores/world';
import { ROOM_NAME_MAP } from '@/utils/event-format';
import type { RoomId } from '@/api/types';

/** v2.6：悬停摆件时显示中文名、染色色块、归属、电量（来自 3D 引擎写入的 store.hoveredDecor）。 */
const store = useWorldStore();
const h = computed(() => store.hoveredDecor);

const style = computed(() => {
  const d = h.value;
  if (!d) return {};
  const maxX = typeof window !== 'undefined' ? window.innerWidth - 220 : 9999;
  const maxY = typeof window !== 'undefined' ? window.innerHeight - 90 : 9999;
  return { left: `${Math.min(d.x + 14, maxX)}px`, top: `${Math.min(d.y + 16, maxY)}px` };
});

const owner = computed(() => {
  const id = h.value?.ownerId;
  if (!id || id === 'shared') return '公用';
  return store.residents.find((r) => r.resident_id === id)?.name || id;
});
const room = computed(() => (h.value ? ROOM_NAME_MAP[h.value.roomId as RoomId] || h.value.roomId : ''));
const tplLabel = computed(() => (h.value ? DECOR_ITEMS[h.value.templateKey]?.label || '' : ''));
</script>

<template>
  <div v-if="h" class="decor-tip" :style="style" role="tooltip">
    <div class="name">
      <span v-if="h.color" class="swatch" :style="{ background: h.color }"></span>{{ h.name }}
    </div>
    <div class="meta">{{ room }} · {{ owner }}<span v-if="tplLabel"> · 模板 {{ tplLabel }}</span></div>
    <div v-if="h.charges !== null" class="meta">
      电量 {{ h.charges }}<span v-if="h.charges === 0 || !h.active"> · 已熄灭</span>
    </div>
  </div>
</template>

<style scoped>
.decor-tip {
  position: fixed;
  z-index: 40;
  pointer-events: none;
  max-width: 210px;
  padding: 6px 9px;
  border-radius: 9px;
  background: rgba(30, 41, 59, 0.92);
  color: #f8fafc;
  font-size: 12px;
  line-height: 1.45;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.25);
}
.name {
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 6px;
}
.swatch {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  border: 1px solid rgba(255, 255, 255, 0.6);
  flex: none;
}
.meta {
  color: #cbd5e1;
  font-size: 11px;
}
</style>
