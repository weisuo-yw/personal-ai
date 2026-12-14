<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ArrowUpDown, RefreshCw } from 'lucide-vue-next';
import type { ResidentId, RoomEvent, RoomId } from '@/api/types';
import EventFeedItem from '@/components/EventFeedItem.vue';
import { useWorldStore } from '@/stores/world';
import { deriveItemChange, formatRoomEvent, ROOM_NAME_MAP } from '@/utils/event-format';

/** 全屋流水 — global event timeline with kind / room / actor filters. */
const store = useWorldStore();
const allEvents = ref<RoomEvent[]>([]);
const loadingEvents = ref(false);
const filterKind = ref<'all' | 'speak' | 'item'>('all');
const filterRoom = ref<'all' | RoomId>('all');
const filterActor = ref<'all' | ResidentId>('all');
const sortAsc = ref(false);

async function loadTimeline() {
  loadingEvents.value = true;
  try {
    allEvents.value = await store.fetchAllEvents(100);
  } catch {
    // keep live-pushed events only
  } finally {
    loadingEvents.value = false;
  }
}

onMounted(loadTimeline);

const mergedTimeline = computed(() => {
  const byId = new Map<string | number, RoomEvent>();
  for (const ev of allEvents.value) byId.set(ev.id, ev);
  for (const ev of store.recentEvents) if (!byId.has(ev.id)) byId.set(ev.id, ev);
  const filtered = Array.from(byId.values()).filter((ev) => {
    const formatted = formatRoomEvent(ev);
    if (filterKind.value === 'speak' && formatted.kind !== 'speak') return false;
    if (filterKind.value === 'item' && !deriveItemChange(ev)) return false;
    if (filterRoom.value !== 'all' && ev.room_id !== filterRoom.value) return false;
    if (filterActor.value !== 'all' && ev.actor_id !== filterActor.value) return false;
    return true;
  });
  filtered.sort((a, b) => {
    const ta = formatRoomEvent(a).timestampMs;
    const tb = formatRoomEvent(b).timestampMs;
    return sortAsc.value ? ta - tb : tb - ta;
  });
  return filtered;
});
</script>

<template>
  <div class="ui-stack">
    <div class="filter-bar">
      <button class="ui-chip-btn" :class="{ active: filterKind === 'all' }" @click="filterKind = 'all'">全部</button>
      <button class="ui-chip-btn" :class="{ active: filterKind === 'speak' }" @click="filterKind = 'speak'">只看对话</button>
      <button class="ui-chip-btn" :class="{ active: filterKind === 'item' }" @click="filterKind = 'item'">物品变动</button>
      <select v-model="filterRoom" class="ui-select" aria-label="按房间筛选">
        <option value="all">全部房间</option>
        <option v-for="(label, rid) in ROOM_NAME_MAP" :key="rid" :value="rid">{{ label }}</option>
      </select>
      <select v-model="filterActor" class="ui-select" aria-label="按居民筛选">
        <option value="all">全部居民</option>
        <option v-for="r in store.residents" :key="r.resident_id" :value="r.resident_id">{{ r.name }}</option>
      </select>
      <button class="ui-chip-btn" @click="sortAsc = !sortAsc"><ArrowUpDown :size="12" /> {{ sortAsc ? '正序' : '最新' }}</button>
      <button class="ui-chip-btn" title="刷新流水" @click="loadTimeline">
        <RefreshCw :size="12" :class="{ spin: loadingEvents }" />
      </button>
    </div>

    <div v-if="!mergedTimeline.length" class="ui-muted">暂无匹配的事件流水。</div>
    <EventFeedItem v-for="ev in mergedTimeline" :key="ev.id" :event="ev" :show-room="true" />
  </div>
</template>

<style scoped>
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}
.spin {
  animation: spin 0.9s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
