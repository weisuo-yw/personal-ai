<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { Cloud, CloudFog, CloudRain, CloudSnow, Sun } from 'lucide-vue-next';
import type { ResidentId } from '@/api/types';
import { useWorldStore } from '@/stores/world';
import { formatRoomEvent, RESIDENT_META } from '@/utils/event-format';

/**
 * Wallpaper HUD: left vignette for icon legibility, a tiny top-right status capsule (double-click opens
 * the admin console) with a grey reconnect dot while offline, and 4-second mini roast cards on tap.
 */
const props = defineProps<{
  vignette: number;
  adminUrl: string;
}>();

const store = useWorldStore();
const clock = ref('');
function tickClock() {
  const d = new Date(Date.now() + new Date().getTimezoneOffset() * 60_000 + 8 * 3600_000);
  clock.value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
tickClock();
const clockTimer = window.setInterval(tickClock, 15_000);

interface RoastCard {
  id: number;
  residentId: ResidentId;
  name: string;
  accent: string;
  text: string;
  x: number;
  y: number;
}
const card = ref<RoastCard | null>(null);
let cardTimer = 0;
let cardSeq = 0;

const IDLE_LINES: Record<string, string[]> = {
  sleep: ['zzz……别戳，梦里在抢手机', '睡着了，有事明天说'],
  coffee: ['这杯手冲谁也别想抢', '咖啡因加载中……'],
  default: ['看什么看，我在认真摸鱼', '今天也是合租的一天', '冰箱里的布丁不是我吃的！'],
};

function roastFor(residentId: ResidentId): string {
  const recent = store.recentEvents.find(
    (e) => e.actor_id === residentId && /speak/.test(e.event_type) && Date.now() - formatRoomEvent(e).timestampMs < 10 * 60_000,
  );
  if (recent) return formatRoomEvent(recent).content;
  const res = store.residents.find((r) => r.resident_id === residentId);
  const act = (res?.activity || '').toLowerCase();
  const pool = act.includes('sleep') ? IDLE_LINES.sleep : act.includes('coffee') ? IDLE_LINES.coffee : IDLE_LINES.default;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** Called by the engine on a billboard tap (canvas-local coordinates). */
function showRoast(residentId: ResidentId, x: number, y: number) {
  const meta = RESIDENT_META[residentId];
  cardSeq += 1;
  card.value = {
    id: cardSeq,
    residentId,
    name: store.residents.find((r) => r.resident_id === residentId)?.name || meta?.name || residentId,
    accent: meta?.accent || '#0f766e',
    text: roastFor(residentId),
    x: Math.min(Math.max(x, 120), window.innerWidth - 120),
    y: Math.max(y - 24, 80),
  };
  clearTimeout(cardTimer);
  cardTimer = window.setTimeout(() => {
    card.value = null;
  }, 4000);
}

function openAdmin() {
  const fallback = `${window.location.origin === 'null' || window.location.protocol === 'file:' ? '' : window.location.origin + window.location.pathname}?mode=admin`;
  const url = props.adminUrl || fallback;
  if (url && /^https?:/i.test(url)) window.open(url, '_blank', 'noopener');
}

const reconnecting = computed(() => store.isReconnecting);

onUnmounted(() => {
  clearInterval(clockTimer);
  clearTimeout(cardTimer);
});

defineExpose({ showRoast });
</script>

<template>
  <div class="wp-hud">
    <div
      v-if="vignette > 0"
      class="vignette"
      :style="{ background: `linear-gradient(90deg, rgba(15, 23, 42, ${(vignette * 0.55).toFixed(3)}) 0%, rgba(15, 23, 42, 0) 34%)` }"
    ></div>

    <button class="status glass-pill" title="双击打开管理台" @dblclick="openAdmin">
      <span v-if="reconnecting" class="reconnect-dot" title="正在重连"></span>
      <Sun v-if="store.weather === 'sunny'" :size="12" />
      <Cloud v-else-if="store.weather === 'cloudy'" :size="12" />
      <CloudSnow v-else-if="store.weather === 'snowy'" :size="12" />
      <CloudFog v-else-if="store.weather === 'foggy'" :size="12" />
      <CloudRain v-else :size="12" />
      <span v-if="typeof store.worldWeather?.temp_c === 'number'" class="num">{{ Math.round(store.worldWeather.temp_c) }}°C</span>
      <span class="num">{{ clock }}</span>
      <span v-if="store.extras.dailyScores.today" class="grade">{{ store.extras.dailyScores.today.house_grade }}</span>
    </button>

    <transition name="roast">
      <div
        v-if="card"
        :key="card.id"
        class="roast glass-card"
        :style="{ left: `${card.x}px`, top: `${card.y}px`, borderColor: card.accent }"
      >
        <strong :style="{ color: card.accent }">{{ card.name }}</strong>
        <span>{{ card.text }}</span>
      </div>
    </transition>
  </div>
</template>

<style scoped>
.wp-hud {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 20;
}
.vignette {
  position: absolute;
  inset: 0;
}
.status {
  position: absolute;
  top: 10px;
  right: 12px;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  font-size: 11px;
  font-weight: 700;
  color: var(--text-main);
  opacity: 0.72;
  cursor: default;
  user-select: none;
}
.status:hover {
  opacity: 1;
}
.num {
  font-variant-numeric: tabular-nums;
}
.grade {
  color: var(--accent-teal);
}
.reconnect-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #9ca3af;
}
.roast {
  position: absolute;
  transform: translate(-50%, -100%);
  max-width: 240px;
  padding: 8px 11px;
  border-left: 4px solid;
  font-size: 12px;
  line-height: 1.45;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.roast-enter-active,
.roast-leave-active {
  transition: opacity 0.35s ease, transform 0.35s ease;
}
.roast-enter-from,
.roast-leave-to {
  opacity: 0;
  transform: translate(-50%, calc(-100% + 6px));
}
</style>
