<script setup lang="ts">
import { computed } from 'vue';
import { Music, Volume2, VolumeX } from 'lucide-vue-next';
import { MUSIC_ROOM_LABEL } from '@/stores/music-learning';
import { useMusicStore, type MusicSourceOverride } from '@/stores/music';
import { useWorldStore } from '@/stores/world';

/** Top-bar capsule: what is playing + mute switch + Focus Routing channel selector. */
defineProps<{ compact?: boolean }>();

const world = useWorldStore();
const music = useMusicStore();

const first = computed(() => {
  if (!music.playing.length) return null;
  if (music.focusMode === 'cafe_corner') {
    return music.playing.find((p) => p.room === 'cafe_corner') || music.playing[0];
  }
  if (music.focusMode === 'living_room' || music.focusMode === 'study') {
    return music.playing.find((p) => p.room === music.focusMode) || music.playing[0];
  }
  return music.playing[0];
});
const label = computed(() => {
  if (!first.value) return '音乐待机';
  const extra = music.playing.length > 1 ? ` +${music.playing.length - 1}` : '';
  return `${first.value.track.title}${extra}`;
});
const roomLabel = computed(() => (first.value ? MUSIC_ROOM_LABEL[first.value.room] : ''));
const silent = computed(() => !music.allowed);
const tip = computed(() => {
  if (!first.value) return '房间与小镇暂时没有音乐';
  const t = first.value.track;
  return `${roomLabel.value} · ${t.title}${t.artist ? ` — ${t.artist}` : ''}`;
});

function onSourceChange(e: Event) {
  const val = (e.target as HTMLSelectElement).value as MusicSourceOverride;
  music.setSourceOverride(val);
}

function openTab() {
  world.overviewTab = 'culture';
  world.openDrawer('overview');
}
</script>

<template>
  <div v-if="music.supported" class="music-chip glass-pill" :class="{ blocked: music.status.blocked, compact }" data-testid="music-chip">
    <button
      type="button"
      class="mute-btn"
      :title="music.status.blocked ? '浏览器需要你点一下才能出声，点我开启' : music.muted ? '取消静音' : '静音'"
      :aria-pressed="music.muted"
      @click="music.toggleMuted()"
    >
      <VolumeX v-if="music.muted || silent" :size="14" />
      <Volume2 v-else :size="14" />
    </button>
    <button v-if="!compact" type="button" class="info-btn" :title="tip" @click="openTab">
      <Music :size="12" class="note" />
      <span v-if="music.status.blocked" class="hint">点一下开启声音</span>
      <template v-else>
        <span v-if="roomLabel" class="room">{{ roomLabel }}</span>
        <span class="song">{{ label }}</span>
      </template>
    </button>
    <select
      v-if="!compact"
      class="source-select"
      aria-label="音源焦点路由"
      title="音源焦点路由（自动跟随当前镜头，或手动锁定单一房间/街角咖啡馆）"
      :value="music.sourceOverride"
      @change="onSourceChange"
    >
      <option value="auto">跟随视角</option>
      <option value="living_room">客厅音响</option>
      <option value="study">书房音频</option>
      <option value="cafe_corner">街角咖啡馆</option>
    </select>
  </div>
</template>

<style scoped>
.music-chip {
  display: inline-flex;
  align-items: center;
  height: 34px;
  padding: 0 4px 0 2px;
  gap: 2px;
  pointer-events: auto;
}

.music-chip.compact {
  padding: 0 2px;
}

.music-chip.blocked {
  border-color: #f59e0b;
  background: #fef3c7;
  color: #92400e;
}

.mute-btn,
.info-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  border: none;
  background: transparent;
  color: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  border-radius: 999px;
}

.mute-btn {
  width: 28px;
  justify-content: center;
}

.mute-btn:hover,
.info-btn:hover {
  background: rgba(15, 118, 110, 0.1);
}

.info-btn {
  padding: 0 8px 0 4px;
  white-space: nowrap;
  max-width: 220px;
}

.note {
  color: var(--accent-teal);
  flex: none;
}

.room {
  color: var(--text-muted);
  flex: none;
}

.song,
.hint {
  overflow: hidden;
  text-overflow: ellipsis;
}

.source-select {
  height: 24px;
  border: 1px solid rgba(15, 23, 42, 0.1);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.72);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
  padding: 0 6px;
  cursor: pointer;
  outline: none;
}

@media (max-width: 1180px) {
  .room,
  .source-select {
    display: none;
  }
  .info-btn {
    max-width: 150px;
  }
}
</style>
