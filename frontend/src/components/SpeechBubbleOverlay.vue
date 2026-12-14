<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import type { ResidentId } from '@/api/types';
import type { MemeRef } from '@/api/v24-types';
import { normalizeMemeRef } from '@/api/v24-normalize';
import MemeImage from './MemeImage.vue';
import { resolveBubbleOverlaps, type BubbleBoxInput } from '@/scene/bubble-layout';
import type { BubbleProjection } from '@/scene/engine';
import { useWorldStore } from '@/stores/world';

interface ActiveBubble {
  id: string;
  /** 'lookup' = library lookup badge; undefined = ordinary speech */
  kind?: 'lookup';
  residentId: ResidentId;
  residentName: string;
  accent: string;
  fullText: string;
  /** v2.4 meme attached to the line; with `fullText === ''` the bubble is a picture-only bubble */
  meme?: MemeRef | null;
  createdAt: number;
  expiresAt: number;
  shattered?: boolean;
}

const props = defineProps<{
  projections: BubbleProjection[];
  /** Fixed bubble lifetime (wallpaper `bubble_sec`); default scales with text length */
  durationMs?: number;
}>();

const store = useWorldStore();
const activeBubbles = ref<ActiveBubble[]>([]);
const nowMs = ref(Date.now());

const ACCENT_MAP: Record<ResidentId, string> = {
  'claude-a': '#e8834a',
  'claude-b': '#7c6ee6',
  'gemini-c': '#4c9aff',
  'deepseek-d': '#36c2a8',
};

const unsub = store.onSceneEvent((ev) => {
  if (ev.type === 'speak') {
    const resId = ev.payload.residentId as ResidentId;
    const text = String(ev.payload.text || '');
    const meme = normalizeMemeRef(ev.payload.meme);
    // A pure-meme reply has an empty text: that is a picture bubble, not an empty message to drop
    if (!text && !meme) return;
    const res = store.residents.find((r) => r.resident_id === resId);
    const duration = props.durationMs ?? Math.min(7000, Math.max(4000, 2600 + text.length * 110 + (meme ? 800 : 0)));
    const item: ActiveBubble = {
      id: `${resId}-${ev.ts}`,
      residentId: resId,
      residentName: res?.name || resId,
      accent: ACCENT_MAP[resId] || '#0f766e',
      fullText: text,
      meme,
      createdAt: Date.now(),
      expiresAt: Date.now() + duration,
    };
    activeBubbles.value = [
      ...activeBubbles.value.filter((b) => b.residentId !== resId || b.kind === 'lookup'),
      item,
    ];
  } else if (ev.type === 'library_lookup') {
    // v2.4: short "looking something up" badge above the resident (4–6 s), separate from her speech bubble
    const resId = ev.payload.resident_id as ResidentId;
    const query = String(ev.payload.query || '').trim();
    if (!query) return;
    const q = query.length > 14 ? `${query.slice(0, 14)}…` : query;
    const online = Boolean(ev.payload.used_online);
    const res = store.residents.find((r) => r.resident_id === resId);
    const item: ActiveBubble = {
      id: `${resId}-lookup-${ev.ts}`,
      kind: 'lookup',
      residentId: resId,
      residentName: res?.name || resId,
      accent: '#2563eb',
      fullText: online ? `📱🌐 联网查证「${q}」` : `📖 查「${q}」`,
      createdAt: Date.now(),
      expiresAt: Date.now() + (online ? 6000 : 4500),
    };
    activeBubbles.value = [...activeBubbles.value.filter((b) => !(b.residentId === resId && b.kind === 'lookup')), item];
  } else if (ev.type === 'snatch' && ev.payload.succeeded) {
    const defenderId = ev.payload.defenderId as ResidentId;
    const target = activeBubbles.value.find((b) => b.residentId === defenderId);
    if (target) {
      target.shattered = true;
      target.fullText = '草稿被抢断！';
      target.expiresAt = Date.now() + 2600;
    }
  }
});

const tick = window.setInterval(() => {
  const now = Date.now();
  nowMs.value = now;
  if (activeBubbles.value.some((b) => b.expiresAt <= now)) {
    activeBubbles.value = activeBubbles.value.filter((b) => b.expiresAt > now);
  }
}, 80);

onUnmounted(() => {
  unsub();
  clearInterval(tick);
});

watch(
  () => store.povMode,
  () => {
    // Re-evaluate immediately when POV switches
    nowMs.value = Date.now();
  },
);

const layoutItems = computed(() => {
  const projMap = new Map(props.projections.map((p) => [p.residentId, p]));
  const inputs: BubbleBoxInput[] = [];
  const metaMap = new Map<string, { bubble: ActiveBubble; visibleText: string }>();

  for (const b of activeBubbles.value) {
    const p = projMap.get(b.residentId);
    if (!p || !p.visible) continue;

    const elapsed = Math.max(0, nowMs.value - b.createdAt);
    const charCount = b.shattered ? b.fullText.length : Math.min(b.fullText.length, Math.floor(elapsed / 28) + 2);
    const visibleText = b.fullText.slice(0, charCount);
    const memeW = b.meme ? 96 + 24 : 0;
    const estWidth = Math.min(230, Math.max(120, memeW, b.fullText.length * 13 + 32));
    const estLines = b.fullText ? Math.ceil((b.fullText.length * 13) / (estWidth - 24)) : 0;
    const estHeight = Math.max(46, 26 + estLines * 19) + (b.meme ? 100 : 0);

    inputs.push({
      id: b.id,
      anchorX: p.screenX,
      anchorY: p.screenY,
      width: estWidth,
      height: estHeight,
    });
    metaMap.set(b.id, { bubble: b, visibleText });
  }

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const solved = resolveBubbleOverlaps(inputs, vw, vh);

  return solved.map((box) => ({
    ...box,
    ...metaMap.get(box.id)!,
  }));
});
</script>

<template>
  <div class="bubble-layer" aria-hidden="true">
    <div
      v-for="item in layoutItems"
      :key="item.id"
      class="speech-bubble"
      :class="{ shattered: item.bubble.shattered, lookup: item.bubble.kind === 'lookup' }"
      :style="{
        transform: `translate3d(${Math.round(item.x)}px, ${Math.round(item.y)}px, 0)`,
        width: `${item.width}px`,
        borderColor: item.bubble.accent,
      }"
    >
      <div class="bubble-author" :style="{ color: item.bubble.accent }">
        {{ item.bubble.residentName }}
      </div>
      <div v-if="item.bubble.fullText" class="bubble-text">{{ item.visibleText }}</div>
      <MemeImage v-if="item.bubble.meme" class="bubble-meme" :meme="item.bubble.meme" :max-width="96" bare />
    </div>
  </div>
</template>

<style scoped>
.bubble-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 15;
  overflow: hidden;
}

.speech-bubble {
  position: absolute;
  top: 0;
  left: 0;
  padding: 7px 11px;
  border-radius: 12px;
  background: rgba(255, 253, 248, 0.94);
  border: 2px solid #0f766e;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.16);
  transition: transform 0.08s linear;
}

.speech-bubble.shattered {
  background: #fef2f2;
  border-style: dashed;
}

.bubble-author {
  font-size: 11px;
  font-weight: 700;
  margin-bottom: 2px;
}

.speech-bubble.lookup {
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(239, 246, 255, 0.95);
  border-width: 1.5px;
}

.speech-bubble.lookup .bubble-author {
  display: none;
}

.bubble-meme {
  margin-top: 4px;
}

.bubble-text + .bubble-meme {
  margin-top: 5px;
}

.bubble-text {
  font-size: 12.5px;
  line-height: 1.4;
  color: #1f2937;
  word-break: break-word;
}
</style>
