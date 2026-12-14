<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useWorldStore } from '@/stores/world';

/**
 * One meme picture: `<img src>` is the backend-relative url + the user's own `?token=` (never hard-coded).
 * A failed load degrades to a "[表情包: label]" badge; optional click-to-enlarge (not inside the 3D bubble layer,
 * which is pointer-events: none).
 */
const props = withDefaults(
  defineProps<{
    meme: { id: string; label: string; url: string };
    maxWidth?: number;
    zoomable?: boolean;
    bare?: boolean;
  }>(),
  { maxWidth: 120, zoomable: false, bare: false },
);

const store = useWorldStore();
const failed = ref(false);
const zoomed = ref(false);
const src = computed(() => store.mediaUrl(props.meme.url));

watch(
  () => props.meme.url,
  () => {
    failed.value = false;
  },
);

function onClick(): void {
  if (props.zoomable && !failed.value) zoomed.value = true;
}
</script>

<template>
  <span class="meme-wrap">
    <span v-if="failed || !src" class="meme-badge" :title="meme.id">[表情包: {{ meme.label }}]</span>
    <img
      v-else
      class="meme-img"
      :class="{ zoomable, bare }"
      :src="src"
      :alt="meme.label"
      :title="meme.label"
      :style="{ maxWidth: `${maxWidth}px` }"
      loading="lazy"
      decoding="async"
      @error="failed = true"
      @click.stop="onClick"
    />
    <Teleport to="body">
      <div v-if="zoomed && src" class="meme-zoom" role="dialog" aria-label="表情包预览" @click="zoomed = false">
        <img :src="src" :alt="meme.label" />
        <div class="meme-zoom-label">{{ meme.label }}</div>
      </div>
    </Teleport>
  </span>
</template>

<style scoped>
.meme-wrap {
  display: block;
}
.meme-img {
  display: block;
  height: auto;
  border-radius: 8px;
  background: #f8fafc;
  object-fit: contain;
}
.meme-img.bare {
  background: transparent;
  border-radius: 6px;
}
.meme-img.zoomable {
  cursor: zoom-in;
}
.meme-badge {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 999px;
  background: #fef3c7;
  color: #92400e;
  font-size: 11.5px;
  font-weight: 600;
}
.meme-zoom {
  position: fixed;
  inset: 0;
  z-index: 400;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: rgba(15, 23, 42, 0.62);
  cursor: zoom-out;
}
.meme-zoom img {
  max-width: min(80vw, 420px);
  max-height: 70vh;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.35);
}
.meme-zoom-label {
  color: #fff;
  font-size: 13px;
  font-weight: 600;
}
</style>
