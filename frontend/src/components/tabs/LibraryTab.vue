<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Plus, Search, Trash2 } from 'lucide-vue-next';
import type { LibraryFreshness, LibraryQueryResult, LibrarySourceHint } from '@/api/v24-types';
import { useWorldStore } from '@/stores/world';
import { RESIDENT_META } from '@/utils/event-format';

/** Overview tab "图书馆": community library knowledge base + live lookup bench (landlord side). */
const store = useWorldStore();

const SOURCE_LABEL: Record<string, string> = { seed: '预置', landlord: '房东', web_lookup: '联网沉淀', resident: '居民' };
const SOURCE_FILTERS: Array<{ key: string; label: string }> = [
  { key: 'all', label: '全部来源' },
  { key: 'seed', label: '预置' },
  { key: 'landlord', label: '房东' },
  { key: 'web_lookup', label: '联网沉淀' },
  { key: 'resident', label: '居民' },
];
const FRESHNESS: Array<{ key: LibraryFreshness; label: string }> = [
  { key: 'auto', label: '自动' },
  { key: 'noLimit', label: '不限' },
  { key: 'oneYear', label: '一年内' },
  { key: 'oneMonth', label: '一月内' },
  { key: 'oneWeek', label: '一周内' },
  { key: 'oneDay', label: '一天内' },
];
const SOURCE_HINTS: Array<{ key: LibrarySourceHint; label: string }> = [
  { key: 'auto', label: '自动' },
  { key: 'official', label: '官方' },
  { key: 'forum', label: '论坛' },
  { key: 'wiki', label: '百科' },
];

const category = ref('all');
const source = ref('all');
const keyword = ref('');
const loading = ref(false);
const note = ref('');

const snap = computed(() => store.librarySnapshot);
const categories = computed(() => Object.values(snap.value?.categories ?? {}));
const recent = computed(() => snap.value?.recent_learned ?? []);
const nameOf = (id: string) =>
  store.residents.find((r) => r.resident_id === id)?.name || RESIDENT_META[id as keyof typeof RESIDENT_META]?.name || id;

let debounce = 0;
async function load(): Promise<void> {
  loading.value = true;
  try {
    await store.fetchLibrary({ category: category.value, source: source.value as never, q: keyword.value, limit: 100 });
  } finally {
    loading.value = false;
  }
}
function loadSoon(): void {
  window.clearTimeout(debounce);
  debounce = window.setTimeout(() => void load(), 280);
}
onMounted(() => void load());
watch([category, source], () => void load());
watch(keyword, loadSoon);

// ---- add / edit entry ----
const showForm = ref(false);
const form = ref({ entry_id: '', category: 'custom', title: '', keywords: '', summary: '', chat_tips: '' });
function openNew(): void {
  form.value = { entry_id: '', category: category.value !== 'all' ? category.value : 'custom', title: '', keywords: '', summary: '', chat_tips: '' };
  showForm.value = true;
}
function openEdit(id: string): void {
  const e = store.libraryEntries.find((x) => x.entry_id === id);
  if (!e) return;
  form.value = { entry_id: e.entry_id, category: e.category, title: e.title, keywords: e.keywords.join('、'), summary: e.summary, chat_tips: e.chat_tips };
  showForm.value = true;
}
async function submitForm(): Promise<void> {
  const f = form.value;
  const res = await store.saveLibraryEntry({
    ...(f.entry_id ? { entry_id: f.entry_id } : {}),
    category: f.category,
    title: f.title.trim(),
    keywords: f.keywords.split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean),
    summary: f.summary.trim(),
    chat_tips: f.chat_tips.trim(),
  });
  note.value = res.message;
  if (res.ok) {
    showForm.value = false;
    void load();
  }
}
async function remove(id: string, title: string): Promise<void> {
  if (!window.confirm(`确定删除词条「${title}」？此操作不可撤销。`)) return;
  const res = await store.deleteLibraryEntry(id);
  note.value = res.message;
}

// ---- live lookup bench ----
const bench = ref({
  resident_id: 'claude-a',
  query: '',
  freshness: 'auto' as LibraryFreshness,
  source_hint: 'auto' as LibrarySourceHint,
  force_online: false,
});
const benchBusy = ref(false);
const benchResult = ref<LibraryQueryResult | null>(null);
async function runBench(): Promise<void> {
  if (benchBusy.value) return;
  benchBusy.value = true;
  try {
    const res = await store.queryLibrary({
      resident_id: bench.value.resident_id,
      query: bench.value.query.trim(),
      freshness: bench.value.freshness,
      source_hint: bench.value.source_hint,
      allow_online: true,
      force_online: bench.value.force_online,
    });
    note.value = res.message;
    benchResult.value = res.result ?? null;
  } finally {
    benchBusy.value = false;
  }
}
const fmtDay = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString() : '—');
</script>

<template>
  <div class="ui-stack" data-testid="library-tab">
    <div class="ui-sec-title">
      社区图书馆
      <span class="ui-sec-extra ui-muted">
        馆藏 {{ snap?.total ?? store.libraryEntries.length }} 条 · 热梗副库 {{ snap?.meme_lexicon_count ?? 0 }} 条
      </span>
    </div>
    <div v-if="!snap" class="ui-card ui-muted">后端还没有提供图书馆数据（需要 v2.4 后端的 library 快照块）。</div>
    <div v-if="note" class="note">{{ note }}</div>

    <!-- category pills -->
    <div class="pills">
      <button type="button" class="pill" :class="{ active: category === 'all' }" @click="category = 'all'">
        全部 <span class="cnt">{{ snap?.total ?? '' }}</span>
      </button>
      <button
        v-for="c in categories"
        :key="c.id"
        type="button"
        class="pill"
        :class="{ active: category === c.id }"
        @click="category = c.id"
      >
        {{ c.icon }} {{ c.label }} <span class="cnt">{{ snap?.by_category[c.id] ?? 0 }}</span>
      </button>
    </div>

    <!-- recent learned -->
    <div v-if="recent.length" class="ui-card">
      <div class="ui-muted small">最近沉淀</div>
      <div class="recent">
        <span v-for="r in recent.slice(0, 6)" :key="r.entry_id" class="ui-tag info" :title="`${r.category_label} · ${nameOf(r.added_by)}`">
          {{ r.title }}
        </span>
      </div>
    </div>

    <!-- search / source / add -->
    <div class="ui-row search-row">
      <div class="search">
        <Search :size="13" />
        <input v-model="keyword" type="search" placeholder="搜索标题、关键词、摘要" aria-label="搜索馆藏" />
      </div>
      <select v-model="source" aria-label="来源筛选">
        <option v-for="s in SOURCE_FILTERS" :key="s.key" :value="s.key">{{ s.label }}</option>
      </select>
      <button type="button" class="ui-chip-btn" @click="openNew"><Plus :size="13" /> 新增</button>
    </div>

    <form v-if="showForm" class="ui-card form" @submit.prevent="submitForm">
      <div class="ui-muted small">{{ form.entry_id ? '编辑词条' : '新增词条' }}</div>
      <select v-model="form.category" aria-label="分类">
        <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.icon }} {{ c.label }}</option>
        <option v-if="!categories.length" value="custom">自定义</option>
      </select>
      <input v-model="form.title" required maxlength="80" placeholder="标题（同名会覆盖更新）" />
      <input v-model="form.keywords" placeholder="关键词，用顿号或逗号分隔" />
      <textarea v-model="form.summary" required rows="3" maxlength="800" placeholder="摘要（居民查到时看到的内容）"></textarea>
      <textarea v-model="form.chat_tips" rows="2" maxlength="300" placeholder="聊天提示（可选）"></textarea>
      <div class="ui-row">
        <button type="submit" class="ui-chip-btn active">保存</button>
        <button type="button" class="ui-chip-btn" @click="showForm = false">取消</button>
      </div>
    </form>

    <div v-if="loading && !store.libraryEntries.length" class="ui-muted">加载中…</div>
    <div v-else-if="!store.libraryEntries.length" class="ui-muted">没有符合条件的词条。</div>
    <article v-for="e in store.libraryEntries" :key="e.entry_id" class="ui-card entry">
      <div class="ui-row head">
        <strong class="title">{{ e.title }}</strong>
        <span class="ui-tag">{{ e.category_label }}</span>
        <span class="ui-tag" :class="e.source === 'web_lookup' ? 'info' : e.source === 'landlord' ? 'gold' : ''">{{ SOURCE_LABEL[e.source] || e.source }}</span>
        <span class="grow"></span>
        <button type="button" class="icon-btn" title="编辑" @click="openEdit(e.entry_id)">编辑</button>
        <button type="button" class="icon-btn danger" title="删除" @click="remove(e.entry_id, e.title)"><Trash2 :size="13" /></button>
      </div>
      <div class="summary">{{ e.summary }}</div>
      <div v-if="e.chat_tips" class="ui-muted small">💬 {{ e.chat_tips }}</div>
      <div class="ui-muted small">
        <template v-if="e.keywords.length">关键词：{{ e.keywords.join('、') }} · </template>
        命中 {{ e.hits }} 次 · 更新 {{ fmtDay(e.updated_at) }}<template v-if="e.added_by"> · 来自 {{ nameOf(e.added_by) }}</template>
      </div>
    </article>

    <!-- live lookup bench -->
    <div class="ui-sec-title">实时查证测试台</div>
    <form class="ui-card form" @submit.prevent="runBench">
      <div class="ui-row wrap">
        <select v-model="bench.resident_id" aria-label="居民">
          <option v-for="r in store.residents" :key="r.resident_id" :value="r.resident_id">{{ r.name }}</option>
        </select>
        <select v-model="bench.freshness" aria-label="时效">
          <option v-for="f in FRESHNESS" :key="f.key" :value="f.key">时效：{{ f.label }}</option>
        </select>
        <select v-model="bench.source_hint" aria-label="来源倾向">
          <option v-for="s in SOURCE_HINTS" :key="s.key" :value="s.key">来源：{{ s.label }}</option>
        </select>
      </div>
      <input v-model="bench.query" required maxlength="200" placeholder="想让居民带着手机查什么？" />
      <label class="check"><input v-model="bench.force_online" type="checkbox" /> 强制联网查证</label>
      <button type="submit" class="ui-chip-btn active" :disabled="benchBusy || !bench.query.trim()">{{ benchBusy ? '查证中…' : '开始查证' }}</button>
    </form>

    <div v-if="benchResult" class="ui-card result">
      <div class="ui-row wrap">
        <span class="ui-tag" :class="benchResult.usedOnline ? 'info' : ''">{{ benchResult.usedOnline ? '已联网查证' : '仅查馆藏' }}</span>
        <span class="ui-tag" :class="benchResult.carryingPhone ? 'good' : ''">{{ benchResult.carryingPhone ? '带着手机' : '未带手机' }}</span>
        <span v-if="benchResult.movedToLibrary" class="ui-tag gold">已前往图书馆</span>
        <span v-if="benchResult.archivedEntry" class="ui-tag good">已沉淀：{{ benchResult.archivedEntry.title }}</span>
      </div>
      <div v-if="benchResult.onlineReason" class="ui-muted small">联网原因：{{ benchResult.onlineReason }}</div>
      <div v-if="!benchResult.hits.length" class="ui-muted">没有命中。</div>
      <div v-for="h in benchResult.hits" :key="h.entry_id || h.title" class="hit">
        <strong>{{ h.title }}</strong> <span class="ui-tag">{{ SOURCE_LABEL[h.source] || h.source }}</span>
        <div class="summary">{{ h.summary }}</div>
        <div v-if="h.sources.length" class="srcs">
          <a v-for="s in h.sources" :key="s.url" :href="s.url" target="_blank" rel="noopener noreferrer">{{ s.title || s.url }}</a>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.small {
  font-size: 11.5px;
}
.note {
  padding: 5px 9px;
  border-radius: 8px;
  background: rgba(15, 118, 110, 0.1);
  color: #0f766e;
  font-size: 12px;
  font-weight: 600;
}
.pills {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.pill {
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: #fff;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
  cursor: pointer;
}
.pill.active {
  background: rgba(15, 118, 110, 0.1);
  border-color: var(--accent-teal);
  color: var(--accent-teal);
}
.cnt {
  margin-left: 2px;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}
.recent {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}
.search-row {
  gap: 6px;
}
.search {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: #fff;
}
.search input {
  flex: 1;
  border: none;
  outline: none;
  background: transparent;
  font-size: 12px;
  min-width: 0;
}
select,
.form input:not([type='checkbox']),
.form textarea {
  padding: 5px 8px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: #fff;
  font-size: 12px;
  font-family: inherit;
}
.form {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.wrap {
  flex-wrap: wrap;
}
.check {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
}
.entry .head {
  gap: 5px;
  flex-wrap: wrap;
}
.title {
  font-size: 13px;
}
.grow {
  flex: 1;
}
.summary {
  font-size: 12.5px;
  line-height: 1.5;
  color: #1f2937;
  white-space: pre-wrap;
  word-break: break-word;
}
.icon-btn {
  border: 1px solid var(--border-subtle);
  background: #fff;
  border-radius: 6px;
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
}
.icon-btn.danger {
  color: #b91c1c;
}
.hit {
  padding-top: 6px;
  border-top: 1px dashed var(--border-subtle);
}
.srcs {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 3px;
  font-size: 11.5px;
}
.srcs a {
  color: #2563eb;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
