<script setup lang="ts">
import { ref, watch } from 'vue';
import { Gift, PackagePlus, X } from 'lucide-vue-next';
import type { BlindboxPreset } from '@/api/mock-adapter';
import { useWorldStore } from '@/stores/world';

/** 盲盒空投: presets + custom drop. Live -> POST /api/blindbox/drop; Mock -> full rehearsal. */
const store = useWorldStore();
const selected = ref<string>(store.blindboxPresets[0]?.id || 'custom');
const custom = ref({ label: '', qty: 1, unit: '个', note: '', shelfLifeHours: 0 });
const sending = ref(false);
const result = ref<{ ok: boolean; message: string } | null>(null);

watch(
  () => store.showBlindboxModal,
  (open) => {
    if (open) result.value = null;
  },
);

async function drop() {
  let preset: BlindboxPreset | undefined;
  if (selected.value === 'custom') {
    const label = custom.value.label.trim();
    if (!label) {
      result.value = { ok: false, message: '请填写自定义盲盒的名称' };
      return;
    }
    const hours = Math.round(Number(custom.value.shelfLifeHours) || 0);
    preset = {
      id: 'random',
      itemKey: `custom_${Date.now()}`,
      custom: true,
      shelfLifeHours: hours > 0 ? Math.min(720, hours) : undefined,
      label,
      qty: Math.max(1, Math.min(99, Math.round(Number(custom.value.qty) || 1))),
      unit: custom.value.unit.trim() || '个',
      note: custom.value.note.trim() || undefined,
    };
  } else {
    preset = store.blindboxPresets.find((p) => p.id === selected.value);
  }
  if (!preset) return;
  sending.value = true;
  try {
    result.value = await store.dropBlindbox(preset);
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <div v-if="store.showBlindboxModal" class="modal-backdrop" @click.self="store.showBlindboxModal = false">
    <div class="modal-panel glass-card">
      <div class="drawer-header">
        <div class="head">
          <Gift :size="17" />
          <div>
            <div class="title">盲盒空投</div>
            <div class="sub">{{ store.connectionMode === 'mock' ? 'Mock 演练：投放后玄关出现纸箱，稍后居民拆箱' : '实时投放到后端：POST /api/blindbox/drop' }}</div>
          </div>
        </div>
        <button class="btn btn-icon" @click="store.showBlindboxModal = false"><X :size="16" /></button>
      </div>

      <div class="drawer-body ui-stack">
        <div class="ui-sec-title">预设盲盒</div>
        <label v-for="p in store.blindboxPresets" :key="p.id" class="option" :class="{ active: selected === p.id }">
          <input v-model="selected" type="radio" name="blindbox" :value="p.id" />
          <div>
            <div class="opt-title">{{ p.label }} <span class="ui-tag">{{ p.qty }}{{ p.unit }}</span></div>
            <div class="ui-muted">{{ p.note }}</div>
          </div>
        </label>

        <label class="option" :class="{ active: selected === 'custom' }">
          <input v-model="selected" type="radio" name="blindbox" value="custom" />
          <div class="custom">
            <div class="opt-title"><PackagePlus :size="13" /> 自定义投放</div>
            <div class="custom-grid">
              <input v-model="custom.label" class="ui-input" placeholder="名称，如：深夜烧烤券" maxlength="24" @focus="selected = 'custom'" />
              <input v-model.number="custom.qty" class="ui-input" type="number" min="1" max="99" aria-label="数量" @focus="selected = 'custom'" />
              <input v-model="custom.unit" class="ui-input" placeholder="单位" maxlength="4" aria-label="单位" @focus="selected = 'custom'" />
            </div>
            <div class="custom-grid two">
              <input v-model="custom.note" class="ui-input" placeholder="附言（可选）" maxlength="40" @focus="selected = 'custom'" />
              <input
                v-model.number="custom.shelfLifeHours"
                class="ui-input"
                type="number"
                min="0"
                max="720"
                placeholder="保质期（小时）"
                aria-label="保质期（小时，0 表示不限）"
                title="保质期（小时，0 表示不限）"
                @focus="selected = 'custom'"
              />
            </div>
          </div>
        </label>

        <div v-if="result" class="result" :class="result.ok ? 'ok' : 'fail'">{{ result.message }}</div>

        <div class="actions">
          <button class="btn" @click="store.showBlindboxModal = false">取消</button>
          <button class="btn btn-primary" :disabled="sending" @click="drop">
            <Gift :size="14" /> {{ sending ? '投放中…' : '空投到玄关' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.title {
  font-size: 15px;
  font-weight: 700;
}
.sub {
  font-size: 12px;
  color: var(--text-muted);
}
.option {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  padding: 9px 11px;
  border-radius: 11px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.86);
  cursor: pointer;
  font-size: 12.5px;
}
.option.active {
  border-color: var(--accent-teal);
  background: #f0fdfa;
}
.option input[type='radio'] {
  margin-top: 3px;
  accent-color: var(--accent-teal);
}
.opt-title {
  display: flex;
  align-items: center;
  gap: 5px;
  font-weight: 700;
}
.custom {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.custom-grid {
  display: grid;
  grid-template-columns: 1fr 64px 56px;
  gap: 6px;
}
.custom-grid.two {
  grid-template-columns: 1fr 120px;
}
.result {
  padding: 8px 11px;
  border-radius: 10px;
  font-size: 12.5px;
}
.result.ok {
  background: #ecfdf5;
  color: #065f46;
  border: 1px solid #a7f3d0;
}
.result.fail {
  background: #fffbeb;
  color: #92400e;
  border: 1px solid #fde68a;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
