<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ArrowUpDown, RefreshCw, Sparkles, X } from 'lucide-vue-next';
import type { RoomEvent, WorldSpace } from '@/api/types';
import EventFeedItem from '@/components/EventFeedItem.vue';
import { useWorldStore } from '@/stores/world';
import { formatRoomEvent, ROOM_NAME_MAP } from '@/utils/event-format';

const store = useWorldStore();
const fetchedEvents = ref<RoomEvent[]>([]);
const loading = ref(false);
const filterMode = ref<'all' | 'speak'>('all');
const sortAsc = ref(false);

// Rooms the backend has no spaces row for yet (the unlocked roof terrace) still open a drawer
const room = computed<WorldSpace | null>(() => {
  const id = store.selectedRoomId;
  if (!id) return null;
  const space = store.spaces.find((s) => s.room_id === id);
  if (space) return space;
  return ROOM_NAME_MAP[id] ? { room_id: id, name: ROOM_NAME_MAP[id], is_private: 0, cleanliness: 100 } : null;
});

const occupants = computed(() =>
  store.residents.filter((r) => r.room_id === store.selectedRoomId && r.enabled),
);

const roomDecorations = computed(() =>
  store.decorations.filter((d) => d.placed && d.room_id === store.selectedRoomId),
);

async function loadEvents() {
  if (!store.selectedRoomId) return;
  loading.value = true;
  try {
    fetchedEvents.value = await store.fetchRoomEvents(store.selectedRoomId);
  } finally {
    loading.value = false;
  }
}

watch(
  () => store.selectedRoomId,
  async (roomId) => {
    if (!roomId) return;
    await loadEvents();
  },
  { immediate: true },
);

const mergedEvents = computed(() => {
  if (!store.selectedRoomId) return [];
  const byId = new Map<string | number, RoomEvent>();
  for (const ev of fetchedEvents.value) byId.set(ev.id, ev);
  for (const ev of store.recentEvents) {
    if (ev.room_id === store.selectedRoomId && !byId.has(ev.id)) {
      byId.set(ev.id, ev);
    }
  }
  const list = Array.from(byId.values()).filter((ev) => {
    if (filterMode.value === 'speak') {
      return formatRoomEvent(ev).kind === 'speak';
    }
    return true;
  });
  list.sort((a, b) => {
    const ta = formatRoomEvent(a).timestampMs;
    const tb = formatRoomEvent(b).timestampMs;
    return sortAsc.value ? ta - tb : tb - ta;
  });
  return list;
});
</script>

<template>
  <aside v-if="room" class="side-drawer glass-card">
    <div class="drawer-header">
      <div>
        <div class="room-title">{{ room.name }}</div>
        <div class="room-sub">
          {{ room.is_private ? '私密隔音卧室' : '公共活动区' }} · 整洁度 {{ Math.round(room.cleanliness) }}%
        </div>
      </div>
      <button class="btn btn-icon" @click="store.selectedRoomId = null">
        <X :size="16" />
      </button>
    </div>

    <div class="drawer-body stack">
      <div class="clean-bar">
        <Sparkles :size="14" />
        <div class="bar-track">
          <div
            class="bar-fill"
            :style="{
              width: `${room.cleanliness}%`,
              background: room.cleanliness < 45 ? '#ef4444' : '#10b981',
            }"
          ></div>
        </div>
        <span>{{ Math.round(room.cleanliness) }}%</span>
      </div>

      <div class="section-label">当前房内居民（{{ occupants.length }}）</div>
      <div class="chips">
        <button
          v-for="r in occupants"
          :key="r.resident_id"
          class="btn"
          @click="store.openDrawer('resident', r.resident_id)"
        >
          {{ r.name }} · {{ r.activity }}
        </button>
        <span v-if="!occupants.length" class="muted">当前房间空无一人</span>
      </div>

      <template v-if="roomDecorations.length">
        <div class="section-label">房间摆件{{ store.isViewer ? '' : '与槽位管理' }}（{{ roomDecorations.length }}）</div>
        <div class="chips">
          <button
            v-for="d in roomDecorations"
            :key="String(d.decor_id)"
            class="btn"
            :disabled="store.isViewer"
            :title="store.isViewer ? `槽位：${d.slot_key || '默认'}` : `槽位：${d.slot_key || '默认'}（点击替换或撤下）`"
            @click="!store.isViewer && (store.selectedDecorId = String(d.decor_id))"
          >
            <span
              v-if="d.custom_color"
              style="display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:4px;border:1px solid rgba(0,0,0,0.2)"
              :style="{ background: d.custom_color }"
            ></span>
            {{ d.display_name || d.name || d.item_key }}
            <span v-if="d.is_honor_plaque" style="margin-left:4px;color:#b45309">★</span>
          </button>
        </div>
      </template>

      <div class="feed-toolbar">
        <span class="section-label">房间隔音流水</span>
        <div class="toolbar-actions">
          <button
            class="chip-btn"
            :class="{ active: filterMode === 'all' }"
            @click="filterMode = 'all'"
          >
            全部
          </button>
          <button
            class="chip-btn"
            :class="{ active: filterMode === 'speak' }"
            @click="filterMode = 'speak'"
          >
            只看对话
          </button>
          <button
            class="chip-btn"
            :title="sortAsc ? '当前正序（点击切最新在前）' : '当前最新在前（点击切正序阅读）'"
            @click="sortAsc = !sortAsc"
          >
            <ArrowUpDown :size="12" /> {{ sortAsc ? '正序' : '最新' }}
          </button>
          <button class="chip-btn" title="刷新记录" @click="loadEvents">
            <RefreshCw :size="12" :class="{ spin: loading }" />
          </button>
        </div>
      </div>

      <div v-if="!mergedEvents.length" class="muted">暂无匹配的房间记录。</div>
      <EventFeedItem v-for="ev in mergedEvents" :key="ev.id" :event="ev" />
    </div>
  </aside>
</template>

<style scoped>
.room-title {
  font-size: 16px;
  font-weight: 700;
}
.room-sub {
  font-size: 12px;
  color: var(--text-muted);
}
.stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.clean-bar {
  display: grid;
  grid-template-columns: 16px 1fr 40px;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}
.bar-track {
  height: 8px;
  background: #e2e8f0;
  border-radius: 999px;
  overflow: hidden;
}
.bar-fill {
  height: 100%;
}
.section-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-muted);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.feed-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-top: 4px;
}
.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 4px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.72);
  color: var(--text-muted);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.chip-btn.active {
  background: var(--accent-teal);
  color: #ffffff;
  border-color: transparent;
}
.spin {
  animation: spin 0.9s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.muted {
  color: var(--text-muted);
  font-size: 12.5px;
}
</style>
