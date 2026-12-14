<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AlertTriangle, Replace, Trash2, X } from 'lucide-vue-next';
import { DECOR_ITEMS } from '@/scene/decor/catalog';
import { normalizePlaqueState } from '@/stores/music-learning';
import { useWorldStore } from '@/stores/world';
import { ROOM_NAME_MAP } from '@/utils/event-format';

const store = useWorldStore();
const selectedTemplate = ref('ceramic_mug');
const selectedColor = ref('#D98A4E');
const customName = ref('');
const honorConfirmStep = ref<'none' | 'remove' | 'replace'>('none');
const feedback = ref('');
const busy = ref(false);

const decor = computed(() =>
  store.selectedDecorId
    ? store.decorations.find((d) => String(d.decor_id) === String(store.selectedDecorId)) || null
    : null,
);

const isHonor = computed(() => Boolean(decor.value?.is_honor_plaque || decor.value?.item_key === 'honor_plaque'));
/** Two different plaques share `honor_plaque`: the QQ recognition champion (`state.kind === 'qq_season'`) vs the weekly learning star */
const honorName = computed(() => (normalizePlaqueState(decor.value?.state).kind === 'qq_season' ? 'QQ 认可榜冠军牌' : '本周学习之星荣誉牌'));

const tintableTemplates = computed(() =>
  Object.values(DECOR_ITEMS).filter((spec) => spec.itemKey !== 'honor_plaque' && spec.itemKey !== 'study_poster'),
);

watch(
  () => store.selectedDecorId,
  () => {
    honorConfirmStep.value = 'none';
    feedback.value = '';
    customName.value = '';
  },
);

const roomLabel = computed(() => {
  const id = String(decor.value?.room_id || '');
  return (ROOM_NAME_MAP as Record<string, string>)[id] || id;
});

function close() {
  store.selectedDecorId = null;
}

async function submitAction(action: 'remove' | 'replace', forceHonor = false) {
  if (!decor.value) return;
  if (isHonor.value && !forceHonor) {
    honorConfirmStep.value = action;
    return;
  }
  busy.value = true;
  try {
    const spec = DECOR_ITEMS[selectedTemplate.value];
    const res = await store.replaceDecoration({
      decor_id: decor.value.decor_id,
      room_id: String(decor.value.room_id || 'living_room'),
      slot_key: String(decor.value.slot_key || 'coffee_table'),
      action,
      replacement_item_key: action === 'replace' ? selectedTemplate.value : undefined,
      replacement_template_key: action === 'replace' ? selectedTemplate.value : undefined,
      replacement_color: action === 'replace' ? selectedColor.value : undefined,
      replacement_name: action === 'replace' ? customName.value.trim() || spec?.label || selectedTemplate.value : undefined,
      force_replace_honor: forceHonor,
    });
    feedback.value = res.message;
    if (!res.ok && res.status === 409 && !forceHonor) {
      // Backend v2.3 returns 409 Conflict when slot holds a protected honor plaque without force_replace_honor=true
      honorConfirmStep.value = action;
      return;
    }
    if (res.ok) {
      honorConfirmStep.value = 'none';
      window.setTimeout(() => close(), 600);
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="decor" class="modal-backdrop" @click.self="close">
    <div class="modal glass-card">
      <div class="modal-head">
        <div>
          <div class="title">房东槽位摆件管理</div>
          <div class="sub">
            {{ roomLabel }} · 槽位 {{ decor.slot_key || '默认' }}
          </div>
        </div>
        <button class="btn btn-icon" @click="close"><X :size="16" /></button>
      </div>

      <div class="current-box">
        <div class="row">
          <span v-if="decor.custom_color" class="dot" :style="{ background: decor.custom_color }"></span>
          <strong>{{ decor.display_name || decor.name || decor.item_key }}</strong>
          <span v-if="isHonor" class="honor-badge">{{ honorName }}（受保护）</span>
        </div>
        <div class="meta">模板：{{ decor.template_key || decor.item_key }}</div>
      </div>

      <div v-if="honorConfirmStep !== 'none'" class="honor-warning">
        <div class="warn-head"><AlertTriangle :size="15" /> 二次保护确认：正在操作{{ honorName }}！</div>
        <div class="warn-body">
          该槽位挂着{{ honorName }}（<code>is_honor_plaque: true</code>）。继续操作将强制覆盖或撤下荣誉牌（发送
          <code>force_replace_honor: true</code>），确认继续？
        </div>
        <div class="actions">
          <button class="btn btn-danger" :disabled="busy" @click="submitAction(honorConfirmStep, true)">
            确认强制{{ honorConfirmStep === 'remove' ? '撤下' : '替换' }}荣誉牌
          </button>
          <button class="btn" @click="honorConfirmStep = 'none'">取消</button>
        </div>
      </div>

      <template v-else>
        <div class="form-row">
          <label>替换为模板</label>
          <select v-model="selectedTemplate" class="field">
            <option v-for="t in tintableTemplates" :key="t.itemKey" :value="t.itemKey">
              {{ t.label || t.itemKey }} ({{ t.itemKey }})
            </option>
          </select>
        </div>

        <div class="form-row two-col">
          <div>
            <label>动态染色 HEX</label>
            <input v-model="selectedColor" type="color" class="color-picker" />
          </div>
          <div>
            <label>自定义名称（可选）</label>
            <input v-model="customName" type="text" class="field" placeholder="如：焦糖手捏杯" />
          </div>
        </div>

        <div class="actions">
          <button class="btn btn-primary" :disabled="busy" @click="submitAction('replace', false)">
            <Replace :size="14" /> 替换该槽位摆件
          </button>
          <button class="btn btn-danger" :disabled="busy" @click="submitAction('remove', false)">
            <Trash2 :size="14" /> 撤下收回仓库
          </button>
        </div>
      </template>

      <div v-if="feedback" class="fb">{{ feedback }}</div>
    </div>
  </div>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  display: grid;
  place-items: center;
  z-index: 60;
}
.modal {
  width: 420px;
  max-width: calc(100vw - 24px);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.title {
  font-size: 15px;
  font-weight: 700;
}
.sub,
.meta {
  font-size: 12px;
  color: var(--text-muted);
}
.current-box {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid rgba(0, 0, 0, 0.2);
}
.honor-badge {
  margin-left: auto;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: #fef3c7;
  color: #b45309;
}
.honor-warning {
  padding: 12px;
  border-radius: 10px;
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.35);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.warn-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 700;
  color: #b91c1c;
}
.warn-body {
  font-size: 12px;
  line-height: 1.5;
  color: #7f1d1d;
}
.form-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}
.two-col {
  display: grid;
  grid-template-columns: 96px 1fr;
  gap: 10px;
}
.field {
  width: 100%;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: #fff;
  font-size: 12.5px;
}
.color-picker {
  width: 100%;
  height: 34px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  background: #fff;
  cursor: pointer;
}
.actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.fb {
  font-size: 12px;
  color: #0f766e;
  font-weight: 600;
}
</style>
