<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { FaceType, ResidentId } from '@/api/types';
import { getLive2DManager } from '@/live2d/manager';
import { ManagedPortraitAdapter, type Live2DPortraitAdapter } from '@/live2d/portrait-adapter';
import { useWorldStore } from '@/stores/world';
import { portraitUrlFor } from '@/utils/asset-url';

/**
 * Half-body portrait slot. It always renders the static portrait.webp first and only swaps to the Live2D
 * half-body model when the shared Live2D manager grants a session (runtime registered, model `ready` in
 * public/assets/live2d/manifest.json, not low-power / static mode). Every other case keeps the WebP, silently.
 * A custom `adapter` (Spine, tests, ...) still plugs in exactly as before.
 */
const props = defineProps<{
  residentId: ResidentId | string;
  name: string;
  accent: string;
  face?: FaceType;
  /** resident.mood (-50..50): biases the smile / frown on top of `face` */
  mood?: number;
  speech?: string | null;
  speechFresh?: boolean;
  /** P4: TTS audio tap; when present the mouth follows real RMS instead of the text rhythm */
  audioNode?: AnalyserNode | null;
  adapter?: Live2DPortraitAdapter | null;
}>();

const store = useWorldStore();
const host = ref<HTMLElement | null>(null);
const live = shallowRef<Live2DPortraitAdapter | null>(null);
const failed = ref(false);

// Same power policy as the scene: eco profile / pure mode switch Live2D off at once (session falls back)
watch(
  () => [store.perfProfile, store.pureMode] as const,
  ([profile, pureMode]) => getLive2DManager().setPolicy({ profile, pureMode }),
  { immediate: true },
);

let mountToken = 0;
async function mountAdapter() {
  const token = ++mountToken;
  live.value?.dispose();
  live.value = null;
  if (!host.value) return;
  const adapter = props.adapter ?? new ManagedPortraitAdapter();
  adapter.onLost?.(() => {
    if (live.value === adapter) live.value = null; // session lost mid-run: back to the static portrait
  });
  try {
    await adapter.mount(host.value, props.residentId);
    if (token !== mountToken) {
      if (adapter !== props.adapter) adapter.dispose();
      return;
    }
    live.value = adapter;
    if (props.face) adapter.setExpression?.(props.face);
    if (typeof props.mood === 'number') adapter.setMood?.(props.mood);
  } catch {
    if (token === mountToken) live.value = null; // fall back to the static portrait (silently)
    if (adapter !== props.adapter) adapter.dispose();
  }
}

watch(() => [props.adapter, props.residentId, host.value] as const, () => void mountAdapter(), { immediate: true });
watch(
  () => props.face,
  (f) => f && live.value?.setExpression?.(f),
);
watch(
  () => props.mood,
  (m) => typeof m === 'number' && live.value?.setMood?.(m),
);
watch(
  () => props.speech,
  (t) => t && props.speechFresh && live.value?.speak?.(t, props.audioNode ?? null),
);
watch(
  () => props.residentId,
  () => {
    failed.value = false;
  },
);

onBeforeUnmount(() => {
  mountToken++;
  live.value?.dispose();
  live.value = null;
});

function onSlotClick(e: MouseEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  live.value?.triggerTap?.(e.clientY - rect.top < rect.height * 0.4 ? 'head' : 'body');
}
</script>

<template>
  <div class="portrait-slot" :style="{ '--accent': accent }" @click="onSlotClick">
    <div ref="host" class="live2d-host" :class="{ active: !!live }" data-live2d-slot></div>
    <img
      v-if="!live && !failed"
      :src="portraitUrlFor(residentId)"
      :alt="`${name} 立绘`"
      class="portrait-img"
      :class="{ 'hue-b': residentId === 'claude-b' }"
      @error="failed = true"
    />
    <div v-if="!live && failed" class="portrait-fallback">{{ name.slice(0, 2) }}</div>

    <transition name="bubble">
      <div v-if="speech" :key="speech" class="speech" :class="{ fresh: speechFresh, 'on-live': !!live }">
        {{ speech }}
      </div>
    </transition>
  </div>
</template>

<style scoped>
.portrait-slot {
  position: relative;
  height: 230px;
  border-radius: 14px;
  overflow: hidden;
  background: linear-gradient(180deg, #f6efe4 0%, #eef3f6 100%);
  border: 1px solid var(--border-subtle);
}

.live2d-host {
  position: absolute;
  inset: 0;
  display: none;
}

.live2d-host.active {
  display: block;
}

.portrait-img {
  position: absolute;
  left: 50%;
  bottom: -6px;
  height: 118%;
  transform: translateX(-50%);
  object-fit: contain;
  object-position: top center;
  filter: drop-shadow(0 6px 10px rgba(15, 23, 42, 0.16));
}

.portrait-img.hue-b {
  filter: saturate(0.85) brightness(0.97) drop-shadow(0 6px 10px rgba(15, 23, 42, 0.16));
}

.portrait-fallback {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 40px;
  font-weight: 800;
  color: var(--accent);
}

.speech {
  position: absolute;
  left: 10px;
  right: 10px;
  top: 10px;
  padding: 8px 11px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid var(--border-subtle);
  border-left: 4px solid var(--accent);
  font-size: 12.5px;
  line-height: 1.45;
  color: #1f2937;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
  max-height: 84px;
  overflow: hidden;
}

.speech:not(.fresh) {
  opacity: 0.72;
}

/* Live2D model on screen: the face sits in the upper half, so the bubble moves to the bottom edge (over the
   chest / body) and stays two lines high; the static portrait keeps the original top bubble */
.speech.on-live {
  top: auto;
  bottom: 10px;
  max-height: 56px;
  padding: 6px 10px;
  font-size: 12px;
  background: rgba(255, 255, 255, 0.9);
  -webkit-line-clamp: 2;
  line-clamp: 2;
  display: -webkit-box;
  -webkit-box-orient: vertical;
}

.speech.on-live.bubble-enter-from,
.speech.on-live.bubble-leave-to {
  transform: translateY(4px);
}

.bubble-enter-active,
.bubble-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.bubble-enter-from,
.bubble-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
