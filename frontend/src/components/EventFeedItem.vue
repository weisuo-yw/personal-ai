<script setup lang="ts">
import { computed } from 'vue';
import type { RoomEvent } from '@/api/types';
import { useWorldStore } from '@/stores/world';
import { memeFromMetadata, visionSummaryOf } from '@/api/v24-normalize';
import MemeImage from './MemeImage.vue';
import { deriveItemChange, formatRoomEvent, ITEM_ALERT_LABEL } from '@/utils/event-format';

const props = defineProps<{
  event: RoomEvent;
  showRoom?: boolean;
}>();

const store = useWorldStore();
const formatted = computed(() => formatRoomEvent(props.event));
/** Prefer the residents' live display names (V2 nameplates: 知橘 / 青禾 ...) over the static defaults */
const item = computed(() => {
  const f = formatted.value;
  const live = store.residents.find((r) => r.resident_id === f.actorId)?.name;
  const liveTarget = f.targetId ? store.residents.find((r) => r.resident_id === f.targetId)?.name : null;
  return { ...f, actorName: live || f.actorName, targetName: liveTarget || f.targetName };
});
/** v2.4: meme picture of a speak row (`metadata.meme`) and the async vision summary tag of an image row */
const meme = computed(() => memeFromMetadata(props.event.metadata_json));
const vision = computed(() => visionSummaryOf(props.event));
/** The log line carries a "[表情包:xx]" placeholder: hide it once the picture itself is rendered */
const displayContent = computed(() => {
  let c = item.value.content;
  // the vision summary is shown as its own chip: keep only the plain "[图片]" marker in the text
  if (vision.value) c = c.replace(/\[图片\|[^\]]*\]/g, '[图片]');
  if (!meme.value) return c;
  return c.replace(/\s*\[表情包[:：][^\]]*\]\s*/g, ' ').trim();
});
/** Inventory events: "大米 -1.5 · 盈余 +0.5" chips + red alert bar (stolen / depleted / spoiled) */
const change = computed(() => {
  if (item.value.kind === 'speak' || item.value.kind === 'move') return null;
  const items = store.extras.inventory.items;
  return deriveItemChange(props.event, (key) => items.find((i) => i.item_key === key));
});
</script>

<template>
  <article
    class="feed-item"
    :class="[`kind-${item.kind}`, { 'item-alert': change?.alert }]"
    :title="change?.alert ? ITEM_ALERT_LABEL[change.alert] : undefined"
    :style="item.kind === 'speak' ? { borderLeftColor: item.actorAccent } : undefined"
  >
    <div v-if="item.kind === 'speak'" class="speak-head">
      <img
        v-if="item.actorPortraitUrl"
        :src="item.actorPortraitUrl"
        :alt="item.actorName"
        class="mini-avatar"
        :class="{ 'hue-b': item.isVariantB }"
      />
      <span class="speaker-name" :style="{ color: item.actorAccent }">{{ item.actorName }}</span>
      <span v-if="item.targetName" class="target-chip">→ {{ item.targetName }}</span>
      <span v-if="showRoom" class="room-chip">{{ item.roomName }}</span>
      <span class="type-pill speak">对话</span>
      <span class="time-text">{{ item.timeText }}</span>
    </div>

    <div v-else-if="item.kind === 'ambient'" class="compact-head">
      <span class="type-pill ambient">旁白</span>
      <span v-if="showRoom" class="room-chip">{{ item.roomName }}</span>
      <span class="time-text">{{ item.timeText }}</span>
    </div>

    <div v-else class="compact-head">
      <span class="type-pill" :class="item.kind">{{ item.typeLabel }}</span>
      <span class="actor-chip" :style="{ color: item.actorAccent }">{{ item.actorName }}</span>
      <span v-if="showRoom" class="room-chip">{{ item.roomName }}</span>
      <span class="time-text">{{ item.timeText }}</span>
    </div>

    <div class="body-row">
      <div class="feed-content" :class="{ 'speak-body': item.kind === 'speak' }">
        <span v-if="change?.alert" class="alert-tag">{{ ITEM_ALERT_LABEL[change.alert] }}</span>
        {{ displayContent }}
        <span v-if="vision" class="vision-chip" :title="vision">👁 识图：{{ vision }}</span>
        <MemeImage v-if="meme" class="feed-meme" :meme="meme" :max-width="120" zoomable />
      </div>
      <div v-if="change" class="change-chips">
        <span class="chg-chip" :class="{ neg: (change.delta ?? 0) < 0, pos: (change.delta ?? 0) > 0 }">
          {{ change.changeChip }}
        </span>
        <span v-if="change.surplusChip" class="chg-chip surplus" :class="{ short: (change.surplus ?? 0) < 0 }">
          {{ change.surplusChip }}
        </span>
      </div>
    </div>
  </article>
</template>

<style scoped>
.feed-item {
  padding: 9px 11px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.78);
  border: 1px solid var(--border-subtle);
  font-size: 12.5px;
  line-height: 1.45;
}

/* v2.7 导演环境叙事：无头像、斜体、浅色 */
.feed-item.kind-ambient {
  background: rgba(248, 250, 252, 0.7);
  border-style: dashed;
}

.feed-item.kind-ambient .feed-content {
  font-style: italic;
  color: #64748b;
}

.type-pill.ambient {
  background: #f1f5f9;
  color: #64748b;
}

.feed-item.kind-speak {
  background: rgba(255, 255, 255, 0.94);
  border-left: 4px solid #0f766e;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
}

.speak-head,
.compact-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 4px;
}

.mini-avatar {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  object-fit: cover;
  object-position: top center;
  border: 1px solid var(--border-subtle);
  background: #f1f5f9;
}

.mini-avatar.hue-b {
  filter: saturate(0.85) brightness(0.97);
}

.speaker-name,
.actor-chip {
  font-weight: 700;
  font-size: 12.5px;
}

.target-chip {
  font-size: 11.5px;
  font-weight: 600;
  color: #475569;
  background: #f1f5f9;
  padding: 1px 6px;
  border-radius: 6px;
}

.room-chip {
  font-size: 11px;
  color: #0f766e;
  background: #ecfdf5;
  padding: 1px 6px;
  border-radius: 6px;
  font-weight: 600;
}

.type-pill {
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 6px;
  background: #e2e8f0;
  color: #475569;
}

.type-pill.speak {
  background: #ccfbf1;
  color: #0f766e;
}

.type-pill.move {
  background: #e0f2fe;
  color: #0369a1;
}

.type-pill.object {
  background: #fef3c7;
  color: #b45309;
}

.type-pill.snatch {
  background: #fee2e2;
  color: #b91c1c;
}

.type-pill.chore {
  background: #dcfce7;
  color: #15803d;
}

.time-text {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.feed-content {
  color: #334155;
  word-break: break-word;
  flex: 1;
  min-width: 0;
}

.body-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.change-chips {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
  flex-shrink: 0;
}

.chg-chip {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
  background: #f1f5f9;
  color: #475569;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.chg-chip.neg {
  background: #fff7ed;
  color: #c2410c;
}

.chg-chip.pos {
  background: #ecfdf5;
  color: #047857;
}

.chg-chip.surplus {
  background: #ecfdf5;
  color: #047857;
}

.chg-chip.surplus.short {
  background: #fef2f2;
  color: #b91c1c;
}

.feed-item.item-alert {
  border-left: 4px solid #dc2626;
  background: #fffafa;
}

.alert-tag {
  display: inline-block;
  margin-right: 4px;
  padding: 0 6px;
  border-radius: 6px;
  background: #fee2e2;
  color: #b91c1c;
  font-size: 10.5px;
  font-weight: 700;
}

.feed-meme {
  margin-top: 5px;
}

.vision-chip {
  display: inline-block;
  max-width: 100%;
  margin-left: 4px;
  padding: 0 7px;
  border-radius: 999px;
  background: #eef2ff;
  color: #4338ca;
  font-size: 11px;
  font-weight: 600;
  vertical-align: baseline;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.feed-content.speak-body {
  color: #111827;
  font-size: 13px;
}
</style>
