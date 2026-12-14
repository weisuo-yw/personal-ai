<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import MemeImage from '@/components/MemeImage.vue';
import { useWorldStore } from '@/stores/world';
import { RESIDENT_META } from '@/utils/event-format';

/** Overview tab "表情包": per-resident meme gallery (strictly one resident per tab, never mixed). */
const store = useWorldStore();
const loading = ref(false);
const selected = ref<string>('');

const RESIDENT_ORDER = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'];

const enabled = computed(() => store.memeCatalog?.enabled ?? store.memeSummary?.enabled ?? null);

const tabs = computed(() => {
  const cat = store.memeCatalog;
  const byRes = store.memeSummary?.by_resident ?? cat?.by_resident ?? {};
  return RESIDENT_ORDER.map((id) => {
    const row = cat?.residents.find((r) => r.resident_id === id);
    const live = store.residents.find((r) => r.resident_id === id)?.name;
    return {
      id,
      name: row?.display_name || live || RESIDENT_META[id as keyof typeof RESIDENT_META]?.name || id,
      count: row?.count ?? byRes[id] ?? 0,
      items: row?.items ?? [],
    };
  });
});

const current = computed(() => tabs.value.find((t) => t.id === selected.value) ?? tabs.value[0]);

async function load(): Promise<void> {
  loading.value = true;
  try {
    await store.fetchMemeCatalog();
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (!selected.value) selected.value = RESIDENT_ORDER[0];
  void load();
});

// A reconnect brings a fresh snapshot (memes.total may have changed): refresh the catalog once
watch(
  () => store.wsStatus,
  (s, prev) => {
    if (s === 'connected' && prev !== 'connected') void load();
  },
);
</script>

<template>
  <div class="ui-stack" data-testid="meme-gallery-tab">
    <div class="ui-sec-title">
      表情包图库
      <span class="ui-sec-extra ui-muted">
        共 {{ store.memeSummary?.total ?? store.memeCatalog?.total ?? 0 }} 张
        <button type="button" class="ui-chip-btn" :disabled="loading" @click="load">{{ loading ? '刷新中…' : '刷新' }}</button>
      </span>
    </div>

    <div v-if="enabled === false" class="ui-card ui-muted">后端未启用表情包（memes.enabled = false）。</div>
    <div v-else-if="enabled === null && !loading" class="ui-card ui-muted">后端还没有提供表情包数据（需要 v2.4 后端）。</div>

    <nav class="res-tabs" role="tablist">
      <button
        v-for="t in tabs"
        :key="t.id"
        type="button"
        class="res-tab"
        role="tab"
        :aria-selected="current?.id === t.id"
        :class="{ active: current?.id === t.id }"
        @click="selected = t.id"
      >
        {{ t.name }} <span class="cnt">{{ t.count }}</span>
      </button>
    </nav>

    <div v-if="current && current.items.length" class="grid">
      <figure v-for="m in current.items" :key="m.id" class="cell" :class="{ missing: !m.exists }">
        <MemeImage :meme="{ id: m.id, label: m.label, url: m.url }" :max-width="96" zoomable />
        <figcaption>
          <span class="lab">{{ m.label }}</span>
          <code class="mid">{{ m.id }}</code>
          <span v-if="!m.exists" class="ui-tag warn">文件缺失</span>
        </figcaption>
      </figure>
    </div>
    <div v-else-if="enabled !== false" class="ui-muted">{{ loading ? '加载中…' : `${current?.name || ''} 暂无表情包。` }}</div>
  </div>
</template>

<style scoped>
.res-tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.res-tab {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: #fff;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  cursor: pointer;
}
.res-tab.active {
  background: rgba(15, 118, 110, 0.1);
  border-color: var(--accent-teal);
  color: var(--accent-teal);
}
.cnt {
  margin-left: 3px;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  gap: 8px;
}
.cell {
  margin: 0;
  padding: 8px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.9);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  min-height: 120px;
}
.cell.missing {
  opacity: 0.7;
}
figcaption {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  text-align: center;
  width: 100%;
}
.lab {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.3;
  word-break: break-word;
}
.mid {
  font-size: 10.5px;
  color: var(--text-muted);
  word-break: break-all;
}
</style>
