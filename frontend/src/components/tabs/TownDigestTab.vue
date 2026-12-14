<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  Activity,
  Camera,
  CheckCircle2,
  Clapperboard,
  Clock,
  Cpu,
  ImagePlus,
  MessageCircle,
  Newspaper,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Upload,
} from 'lucide-vue-next';
import { formatBeijing } from '@/api/v25-normalize';
import {
  bjDate,
  callStatusLabel,
  CALL_STATUS_META,
  CLERK_TONE_LABEL,
  countdownText,
  DIRECTOR_STATUS_LABEL,
  directorEffectiveStatus,
  directorKindMeta,
  DISABLED_REASON_TEXT,
  GEMINI_MODULE_META,
  GEMINI_MODULES,
  sidecarReasonText,
  VISION_SCENE_LABEL,
} from '@/api/v27-normalize';
import type { ClerkLine, DirectorEvent, SidecarFailure, VisionMime, VisionUploader } from '@/api/v27-types';
import type { ResidentId } from '@/api/types';
import { useWorldStore } from '@/stores/world';
import { RESIDENT_META, ROOM_NAME_MAP } from '@/utils/event-format';

/**
 * 概览抽屉「Gemini 旁路」页签（v2.7，只给房东看）。
 * 契约：后端 docs/FRONTEND-CONTRACT-PROMPT-v2.7-gemini-sidecar.md。
 * - 顶部状态条：启用 / 用量进度 / 熔断 / 导演演练徽标，面板打开时每 60 秒轮询
 * - 日报：按日期切换，重新生成要二次确认；视觉：拖拽上传 / 3D 抓拍；导演：时间线 + 立即跑一次；用量：分模块状态 + 店员试一句
 * - 旁路接口 404 / 503 not_loaded 时整页只显示「旁路未启用 / 后端未重启」，不报错
 */
const store = useWorldStore();

type SubTab = 'digest' | 'vision' | 'director' | 'usage';
const sub = ref<SubTab>('digest');
const now = ref(Date.now());
let tickTimer = 0;
let pollTimer = 0;

const loading = ref(false);
const loadError = ref('');

async function refreshAll(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const err = await store.refreshSidecar();
    // 'missing' 由整页的未启用提示表达，不再重复显示错误
    if (err && err.status !== 'missing') loadError.value = err.message;
  } finally {
    loading.value = false;
  }
}

/** 60 秒轮询状态；旁路从「未启用」恢复（后端刚重启）时，把日报 / 视觉 / 导演也一起拉回来 */
async function pollStatus(): Promise<void> {
  const wasMissing = store.geminiAvailability === 'missing';
  const r = await store.refreshGeminiStatus();
  if (wasMissing && r.ok && !loading.value) await refreshAll();
}

onMounted(() => {
  void refreshAll();
  tickTimer = window.setInterval(() => (now.value = Date.now()), 1000);
  pollTimer = window.setInterval(() => void pollStatus(), 60_000);
});
onUnmounted(() => {
  window.clearInterval(tickTimer);
  window.clearInterval(pollTimer);
});

const status = computed(() => store.geminiStatus);
const missing = computed(() => store.geminiAvailability === 'missing');
const disabled = computed(() => !!status.value && !status.value.enabled);

const usagePct = computed(() => {
  const st = status.value;
  if (!st || st.daily_cap <= 0) return 0;
  return Math.min(100, Math.round((st.used_today / st.daily_cap) * 100));
});
const breakerOpen = computed(() => {
  const b = status.value?.breaker;
  return !!b?.open && (!b.open_until || b.open_until > now.value);
});
const BUSY_LABEL: Record<string, string> = { digest: '日报', director: '导演', clerk: '店员' };

const nameOf = (id: string, fallback?: string) =>
  store.residents.find((r) => r.resident_id === id)?.name || fallback || RESIDENT_META[id as ResidentId]?.name || id;
const portraitOf = (id: string) => RESIDENT_META[id as ResidentId]?.portraitUrl || '';
const roomName = (id: string | null) => (id ? ROOM_NAME_MAP[id as keyof typeof ROOM_NAME_MAP] || id : '');
const timeOf = (ms: number | null | undefined) => (ms ? formatBeijing(ms) : '—');

// ================================================================ 日报

const selectedDate = ref<string | null>(null);
const digestBusy = ref(false);
const digestMsg = ref<{ ok: boolean; text: string } | null>(null);
const pickDate = ref(bjDate(Date.now(), -1));
const lastRunAt = ref(0);
const RUN_DEBOUNCE_MS = 30_000;
const runCooldownSec = computed(() => Math.max(0, Math.ceil((lastRunAt.value + RUN_DEBOUNCE_MS - now.value) / 1000)));

watch(
  () => store.digests,
  (list) => {
    if (!selectedDate.value || !list.some((d) => d.date === selectedDate.value)) selectedDate.value = list[0]?.date ?? null;
  },
  { immediate: true },
);
const digest = computed(() => store.digests.find((d) => d.date === selectedDate.value) ?? null);
const highestSpeak = computed(() => {
  const m = digest.value?.stats.speak_by_resident ?? {};
  return Math.max(1, ...Object.values(m));
});

async function openDate(): Promise<void> {
  const date = pickDate.value;
  if (!date) return;
  digestMsg.value = null;
  if (store.digests.some((d) => d.date === date)) {
    selectedDate.value = date;
    return;
  }
  const r = await store.loadDigest(date);
  if (r.ok && r.data) selectedDate.value = date;
  else digestMsg.value = { ok: false, text: r.ok ? '这一天还没有日报' : r.error.message };
}

/** force=true 覆盖当天日报：要二次确认 */
async function generateDigest(date: string, force: boolean): Promise<void> {
  if (digestBusy.value || runCooldownSec.value > 0) return;
  if (force && !window.confirm(`重新生成 ${date} 的日报？\n会覆盖当天日报并消耗 1~2 次额度。`)) return;
  digestBusy.value = true;
  digestMsg.value = null;
  lastRunAt.value = Date.now();
  try {
    const r = await store.runDigest(date, force);
    if (r.ok) {
      if (r.data.digest) selectedDate.value = r.data.digest.date;
      digestMsg.value = { ok: true, text: r.data.cached ? '这一天已有日报，已直接显示' : '日报已生成' };
    } else {
      digestMsg.value = { ok: false, text: r.error.message };
    }
  } finally {
    digestBusy.value = false;
    lastRunAt.value = Date.now();
  }
}

// ================================================================ 视觉

const ACCEPT: VisionMime[] = ['image/png', 'image/jpeg', 'image/webp'];
const uploader = ref<VisionUploader>('landlord');
const caption = ref('');
const staged = ref<{ base64: string; dataUrl: string; source: string; meta: string } | null>(null);
const visionBusy = ref(false);
const visionMsg = ref<{ ok: boolean; text: string } | null>(null);
const dragOver = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const uploaderOptions = computed(() => [
  { id: 'landlord' as VisionUploader, name: '房东' },
  ...(['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'] as ResidentId[]).map((id) => ({ id: id as VisionUploader, name: nameOf(id) })),
]);

async function compressToJpeg(file: File): Promise<{ base64: string; dataUrl: string; w: number; h: number }> {
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('无法解码这张图片'));
    el.src = src;
  });
  // 契约：上传前压缩到长边 ≤1280px（后端解码后上限 2.5MB）
  const scale = Math.min(1, 1280 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持图片压缩');
  // JPEG 没有透明通道：先铺白底，透明 PNG / WebP 才不会变成黑底
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return { base64: dataUrl.replace(/^data:image\/jpeg;base64,/, ''), dataUrl, w, h };
}

async function stageFile(file: File | undefined): Promise<void> {
  if (!file) return;
  visionMsg.value = null;
  if (!ACCEPT.includes(file.type as VisionMime)) {
    visionMsg.value = { ok: false, text: sidecarReasonText('unsupported_mime_type') };
    return;
  }
  try {
    const r = await compressToJpeg(file);
    staged.value = {
      base64: r.base64,
      dataUrl: r.dataUrl,
      source: 'webui_upload',
      meta: `${file.name} · ${r.w}×${r.h} · 约 ${Math.round((r.base64.length * 3) / 4 / 1024)} KB`,
    };
  } catch (err) {
    visionMsg.value = { ok: false, text: err instanceof Error ? err.message : '图片读取失败' };
  }
}

function onFilePicked(ev: Event): void {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  void stageFile(file);
}

function onDrop(ev: DragEvent): void {
  dragOver.value = false;
  void stageFile(ev.dataTransfer?.files?.[0]);
}

function captureFrom3D(): void {
  visionMsg.value = null;
  const shot = store.captureSceneFrame();
  if (!shot) {
    visionMsg.value = { ok: false, text: '3D 画面还没准备好，稍后再试或改用上传' };
    return;
  }
  staged.value = {
    base64: shot.base64,
    dataUrl: shot.dataUrl,
    source: 'webui_capture',
    meta: `3D 画面抓拍 · ${shot.width}×${shot.height} · 约 ${Math.round((shot.base64.length * 3) / 4 / 1024)} KB`,
  };
}

async function submitVision(): Promise<void> {
  const frame = staged.value;
  if (!frame || visionBusy.value) return;
  visionBusy.value = true;
  visionMsg.value = null;
  try {
    const r = await store.ingestVision(
      {
        image_base64: frame.base64,
        mime_type: 'image/jpeg',
        uploader: uploader.value,
        ...(caption.value.trim() ? { caption: caption.value.trim() } : {}),
        source: frame.source,
      },
      frame.dataUrl,
    );
    if (r.ok) {
      visionMsg.value = { ok: true, text: '解析完成' };
      caption.value = '';
      staged.value = null;
    } else {
      visionMsg.value = { ok: false, text: r.error.message };
      // 内容未通过检查：丢掉本地图片，不回显
      if (r.error.status === 'filtered') staged.value = null;
    }
  } finally {
    visionBusy.value = false;
  }
}

function openShopItem(itemKey: string): void {
  store.shopFocusKey = itemKey;
  store.approvalTab = 'shop';
  store.openDrawer('draft');
}

// ================================================================ 导演

const directorBusy = ref(false);
const directorMsg = ref<{ ok: boolean; text: string } | null>(null);
const dryRun = computed(() => status.value?.director.dry_run ?? true);

async function runDirector(): Promise<void> {
  if (directorBusy.value) return;
  directorBusy.value = true;
  directorMsg.value = null;
  try {
    const r = await store.runDirectorNow();
    if (!r.ok) directorMsg.value = { ok: false, text: r.error.message };
    else if (r.data.status === 'none') directorMsg.value = { ok: true, text: '导演决定这次什么都不做' };
    else if (r.data.status === 'dry_run') directorMsg.value = { ok: true, text: '已记录一条演练事件（世界里没发生）' };
    else directorMsg.value = { ok: true, text: '导演事件已生效' };
  } finally {
    directorBusy.value = false;
  }
}

const effStatus = (ev: DirectorEvent) => directorEffectiveStatus(ev, now.value);
function expiryText(ev: DirectorEvent): string {
  const s = effStatus(ev);
  if (s === 'expired') return '已过期';
  // 演练事件世界里没发生、环境旁白本身没有时效：都不显示倒计时
  if (s === 'dry_run' || ev.kind !== 'flash_sale') return '';
  if (!ev.expires_at) return '';
  const left = ev.expires_at - now.value;
  return left > 0 ? `剩 ${countdownText(left)}` : '已到期';
}

// ================================================================ 用量 / 店员

const clerkVenue = ref('便利店');
const clerkName = ref('');
const clerkTopic = ref('');
const clerkBusy = ref(false);
const clerkResult = ref<ClerkLine | null>(null);
const clerkError = ref<SidecarFailure | null>(null);

async function tryClerk(): Promise<void> {
  if (clerkBusy.value) return;
  clerkBusy.value = true;
  clerkResult.value = null;
  clerkError.value = null;
  try {
    const r = await store.clerkPreview({
      ...(clerkVenue.value.trim() ? { venue: clerkVenue.value.trim() } : {}),
      ...(clerkName.value.trim() ? { resident_name: clerkName.value.trim() } : {}),
      ...(clerkTopic.value.trim() ? { topic: clerkTopic.value.trim() } : {}),
    });
    if (r.ok) clerkResult.value = r.data;
    else clerkError.value = r.error;
  } finally {
    clerkBusy.value = false;
  }
}

const statusRows = computed(() => {
  const m = status.value?.today_by_status ?? {};
  return Object.entries(m)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => ({ key: k, label: callStatusLabel(k), tone: CALL_STATUS_META[k]?.tone ?? '', n }));
});
</script>

<template>
  <div class="digest-tab ui-stack" data-testid="town-digest-tab">
    <div class="ui-sec-title">
      <Cpu :size="13" />
      <span>Gemini 旁路</span>
      <button type="button" class="ui-chip-btn ui-sec-extra" :disabled="loading" @click="refreshAll">
        <RefreshCw :size="11" :class="{ spin: loading }" /> 刷新
      </button>
    </div>

    <!-- 后端未重启 / 旁路未加载：整页只显示这一张卡 -->
    <div v-if="missing" class="ui-card ui-muted" data-testid="gemini-missing">
      旁路未启用 / 后端未重启。后端重启到 v2.7 后点「刷新」即可。
    </div>

    <template v-else>
      <!-- 状态条 -->
      <div
        class="status-bar"
        :class="!status ? 'idle' : disabled ? 'off' : breakerOpen ? 'tripped' : 'ok'"
        data-testid="gemini-status-bar"
      >
        <div class="ui-row wrap">
          <Activity :size="14" />
          <strong v-if="!status">{{ loading ? '正在读取旁路状态…' : '还没有读取到状态' }}</strong>
          <strong v-else-if="disabled">
            旁路未启用{{ status.disabled_reason ? `：${DISABLED_REASON_TEXT[status.disabled_reason] ?? '原因未知'}` : '' }}
          </strong>
          <strong v-else-if="breakerOpen" data-testid="breaker-open">
            熔断中，至 {{ timeOf(status.breaker.open_until) }}
          </strong>
          <strong v-else>旁路已启用</strong>
          <span v-if="status && status.director.dry_run" class="ui-tag dry-badge" data-testid="dry-run-badge">
            导演：演练模式（只记录，不影响世界）
          </span>
          <span v-for="b in status?.busy ?? []" :key="b" class="ui-tag info">{{ BUSY_LABEL[b] ?? '任务' }}运行中</span>
        </div>
        <div v-if="status && status.enabled" class="usage-row">
          <span class="xs">今日用量</span>
          <span class="usage-track" :title="`${status.used_today} / ${status.daily_cap}`">
            <span :style="{ width: `${usagePct}%` }" :class="{ hot: usagePct >= 90 }"></span>
          </span>
          <strong class="ui-num xs" data-testid="usage-text">{{ status.used_today }} / {{ status.daily_cap }}</strong>
        </div>
      </div>

      <nav class="subtabs" role="tablist" data-testid="digest-subtabs">
        <button type="button" role="tab" class="ui-chip-btn" :class="{ active: sub === 'digest' }" @click="sub = 'digest'">
          <Newspaper :size="12" /> 日报
        </button>
        <button
          type="button"
          role="tab"
          class="ui-chip-btn"
          :class="{ active: sub === 'vision' }"
          data-testid="subtab-vision"
          @click="sub = 'vision'"
        >
          <Camera :size="12" /> 视觉
        </button>
        <button
          type="button"
          role="tab"
          class="ui-chip-btn"
          :class="{ active: sub === 'director' }"
          data-testid="subtab-director"
          @click="sub = 'director'"
        >
          <Clapperboard :size="12" /> 导演
        </button>
        <button
          type="button"
          role="tab"
          class="ui-chip-btn"
          :class="{ active: sub === 'usage' }"
          data-testid="subtab-usage"
          @click="sub = 'usage'"
        >
          <Cpu :size="12" /> 用量
          <span v-if="breakerOpen" class="dot-alert" title="熔断中"></span>
        </button>
      </nav>

      <div v-if="loadError" class="small bad-text">{{ loadError }}</div>

      <!-- ============================== 日报 ============================== -->
      <template v-if="sub === 'digest'">
        <div class="ui-row wrap date-row">
          <button
            v-for="d in store.digests"
            :key="d.date"
            type="button"
            class="ui-chip-btn"
            :class="{ active: d.date === selectedDate }"
            @click="selectedDate = d.date"
          >
            {{ d.date.slice(5) }}
          </button>
          <span class="ui-sec-extra ui-row">
            <input v-model="pickDate" type="date" class="ui-input date-input" :max="bjDate(now)" />
            <button type="button" class="ui-chip-btn" @click="openDate">查看</button>
            <button
              type="button"
              class="ui-chip-btn"
              :disabled="digestBusy || runCooldownSec > 0"
              data-testid="generate-digest-btn"
              @click="generateDigest(pickDate, false)"
            >
              生成
            </button>
          </span>
        </div>

        <div v-if="digestBusy" class="ui-card ui-muted small">正在生成日报，通常要 20~50 秒…</div>
        <div v-if="digestMsg" class="small" :class="digestMsg.ok ? 'ok-text' : 'bad-text'" data-testid="digest-msg">
          {{ digestMsg.text }}
        </div>

        <div v-if="!digest" class="ui-card ui-muted" data-testid="digest-empty">
          {{ loading ? '正在拉取日报…' : `还没有日报。后端每天北京时间 ${status?.digest.auto_after_bj_hour ?? 4} 点后自动补前一天的。` }}
        </div>

        <template v-else>
          <article class="newspaper-card" data-testid="newspaper-card">
            <header class="masthead">
              <span class="issue-date">{{ digest.date }}</span>
              <span class="ui-muted xs">{{ digest.event_count }} 条公开事件</span>
              <button
                type="button"
                class="ui-chip-btn ui-sec-extra"
                :disabled="digestBusy || runCooldownSec > 0"
                data-testid="regen-digest-btn"
                @click="generateDigest(digest.date, true)"
              >
                <RefreshCw :size="11" />
                {{ runCooldownSec > 0 ? `${runCooldownSec}s` : '重新生成' }}
              </button>
            </header>
            <h3 class="headline">{{ digest.headline }}</h3>
            <p v-if="digest.summary" class="news-body" data-testid="digest-summary">{{ digest.summary }}</p>
            <div v-if="digest.tags.length" class="chips">
              <span v-for="t in digest.tags" :key="t" class="ui-tag"># {{ t }}</span>
            </div>
          </article>

          <template v-if="digest.highlights.length">
            <div class="ui-sec-title"><Clock :size="12" /> 当天高光</div>
            <ol class="timeline" data-testid="digest-highlights">
              <li v-for="(h, i) in digest.highlights" :key="i">
                <span class="ui-num tl-time">{{ h.time || '--:--' }}</span>
                <span>{{ h.text }}</span>
              </li>
            </ol>
          </template>

          <div class="ui-sec-title">居民小记</div>
          <div v-if="!digest.resident_diaries.length" class="ui-muted small">这一天没有居民小记。</div>
          <div v-else class="diary-grid" data-testid="digest-diaries">
            <article v-for="d in digest.resident_diaries" :key="d.resident_id" class="ui-card diary-card">
              <div class="diary-head">
                <img
                  v-if="portraitOf(d.resident_id)"
                  :src="portraitOf(d.resident_id)"
                  :alt="d.display_name"
                  class="diary-avatar"
                  :class="{ 'hue-b': d.resident_id === 'claude-b' }"
                />
                <strong>{{ d.display_name }}</strong>
              </div>
              <p class="diary-text">{{ d.text }}</p>
            </article>
          </div>

          <div v-if="Object.keys(digest.stats.speak_by_resident).length" class="ui-card stats-card">
            <div class="xs ui-muted">发言次数</div>
            <div v-for="(n, id) in digest.stats.speak_by_resident" :key="id" class="speak-row">
              <span class="xs speak-name">{{ nameOf(String(id)) }}</span>
              <span class="speak-track"><span :style="{ width: `${Math.round((n / highestSpeak) * 100)}%` }"></span></span>
              <span class="ui-num xs">{{ n }}</span>
            </div>
          </div>
          <div class="xs ui-muted foot">
            {{ digest.model || '—' }} · 更新于 {{ timeOf(digest.updated_at) }}
          </div>
        </template>
      </template>

      <!-- ============================== 视觉 ============================== -->
      <template v-else-if="sub === 'vision'">
        <div class="ui-card ingest-bench" data-testid="vision-ingest-bench">
          <div class="bench-head">
            <strong>投喂一张照片</strong>
            <span class="ui-muted xs">只做解析，结果只在这里显示，不会改动小镇</span>
          </div>

          <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" @change="onFilePicked" />

          <div
            class="drop-zone"
            :class="{ over: dragOver }"
            data-testid="vision-drop-zone"
            @dragover.prevent="dragOver = true"
            @dragleave="dragOver = false"
            @drop.prevent="onDrop"
          >
            <template v-if="staged">
              <img :src="staged.dataUrl" alt="待解析的图片" class="preview-img" />
              <div class="preview-meta">
                <span class="xs ui-muted">{{ staged.meta }}</span>
                <button type="button" class="ui-chip-btn" @click="staged = null">移除</button>
              </div>
            </template>
            <template v-else>
              <ImagePlus :size="20" />
              <span class="small">把图片拖到这里（PNG / JPEG / WebP）</span>
              <div class="ui-row">
                <button type="button" class="ui-chip-btn" @click="fileInput?.click()"><Upload :size="11" /> 选择文件</button>
                <button type="button" class="ui-chip-btn" data-testid="capture-3d-btn" @click="captureFrom3D">
                  <Camera :size="11" /> 抓拍 3D 画面
                </button>
              </div>
            </template>
          </div>

          <div class="form-grid">
            <label class="field">
              <span class="xs ui-muted">上传者</span>
              <select v-model="uploader" class="ui-input" data-testid="vision-uploader">
                <option v-for="o in uploaderOptions" :key="o.id" :value="o.id">{{ o.name }}</option>
              </select>
            </label>
            <label class="field grow">
              <span class="xs ui-muted">附言（选填，≤100 字）</span>
              <input v-model="caption" type="text" maxlength="100" class="ui-input" placeholder="比如：阳台的多肉" />
            </label>
          </div>

          <div class="submit-row">
            <button
              type="button"
              class="primary-btn"
              :disabled="!staged || visionBusy"
              data-testid="vision-submit-btn"
              @click="submitVision"
            >
              <Send :size="13" /> {{ visionBusy ? '解析中…' : '解析' }}
            </button>
            <span v-if="visionMsg" class="small" :class="visionMsg.ok ? 'ok-text' : 'bad-text'" data-testid="vision-submit-msg">
              <ShieldAlert v-if="!visionMsg.ok" :size="12" />
              {{ visionMsg.text }}
            </span>
          </div>
        </div>

        <div class="ui-sec-title">最近解析</div>
        <div v-if="!store.visionRecent.length" class="ui-card ui-muted">还没有解析记录。</div>
        <div v-else class="ui-stack-sm" data-testid="vision-recent">
          <article v-for="v in store.visionRecent" :key="v.vision_id" class="ui-card vision-card">
            <img v-if="store.visionPreviews[v.vision_id]" :src="store.visionPreviews[v.vision_id]" alt="" class="vision-thumb" />
            <div class="vision-body">
              <div class="ui-row wrap">
                <CheckCircle2 :size="13" class="ok-text" />
                <span class="ui-tag info">{{ VISION_SCENE_LABEL[v.result.scene] }}</span>
                <span v-if="v.result.mood" class="ui-tag">{{ v.result.mood }}</span>
                <span class="xs ui-muted ui-sec-extra">{{ v.uploader === 'landlord' ? '房东' : nameOf(v.uploader) }} · {{ timeOf(v.at) }}</span>
              </div>
              <p class="vision-desc">{{ v.result.description }}</p>
              <div v-if="v.caption" class="xs ui-muted">附言：{{ v.caption }}</div>
              <div v-if="v.result.tags.length" class="chips">
                <span v-for="t in v.result.tags" :key="t" class="ui-tag"># {{ t }}</span>
              </div>
              <div v-if="v.result.detected_items.length" class="chips">
                <button
                  v-for="it in v.result.detected_items"
                  :key="it.item_key"
                  type="button"
                  class="item-chip"
                  :title="`在商店里查看 ${it.name}`"
                  @click="openShopItem(it.item_key)"
                >
                  {{ it.name }}
                </button>
              </div>
            </div>
          </article>
        </div>
      </template>

      <!-- ============================== 导演 ============================== -->
      <template v-else-if="sub === 'director'">
        <div class="ui-card director-head">
          <div class="ui-row wrap">
            <span class="ui-tag" :class="dryRun ? '' : 'good'">{{ dryRun ? '演练模式' : '正式模式' }}</span>
            <span v-if="status" class="xs ui-muted">
              每 {{ Math.round(status.director.interval_ms / 60_000) }} 分钟一次 · 北京时间
              {{ status.director.active_hours_bj[0] }}~{{ status.director.active_hours_bj[1] }} 点
            </span>
            <button
              type="button"
              class="primary-btn compact ui-sec-extra"
              :disabled="directorBusy || disabled"
              data-testid="run-director-btn"
              @click="runDirector"
            >
              <Play :size="12" /> {{ directorBusy ? '运行中…' : '立即跑一次' }}
            </button>
          </div>
          <div v-if="status" class="xs ui-muted">
            上次 {{ timeOf(status.director.last_run_at) }}
            <template v-if="status.director.last_result">
              （{{ callStatusLabel(status.director.last_result.status)
              }}{{ status.director.last_result.reason ? `：${sidecarReasonText(status.director.last_result.reason, status.director.last_result.status)}` : '' }}）
            </template>
            · 下次 {{ timeOf(status.director.next_run_at) }}
          </div>
          <div v-if="directorMsg" class="small" :class="directorMsg.ok ? 'ok-text' : 'bad-text'" data-testid="director-msg">
            {{ directorMsg.text }}
          </div>
        </div>

        <div v-if="!store.directorEvents.length" class="ui-card ui-muted">还没有导演事件。导演多数时候会选择什么都不做。</div>
        <div v-else class="ui-stack-sm" data-testid="director-timeline">
          <article
            v-for="ev in store.directorEvents"
            :key="ev.id"
            class="ui-card dir-card"
            :class="`st-${effStatus(ev)}`"
          >
            <div class="ui-row wrap">
              <span class="ui-tag" :style="{ color: directorKindMeta(ev.kind).color, background: directorKindMeta(ev.kind).bg }">
                {{ directorKindMeta(ev.kind).label }}
              </span>
              <span class="ui-tag" :class="effStatus(ev) === 'applied' ? 'good' : ''">
                {{ DIRECTOR_STATUS_LABEL[effStatus(ev)] ?? '未知' }}
              </span>
              <span class="xs ui-muted ui-sec-extra">{{ timeOf(ev.created_at) }}</span>
            </div>
            <div class="dir-text">{{ ev.text }}</div>
            <div v-if="ev.kind === 'flash_sale'" class="ui-row wrap small sale-row">
              <span>{{ ev.item_name ?? ev.item_key }}</span>
              <span v-if="ev.list_price !== null" class="ui-num strike-list">¥{{ ev.list_price }}</span>
              <span v-if="ev.sale_price !== null" class="ui-num sale-price">¥{{ ev.sale_price }}</span>
              <span v-if="ev.discount_pct !== null" class="ui-tag warn ui-num discount">-{{ ev.discount_pct }}%</span>
              <span v-if="ev.duration_min" class="xs ui-muted">{{ ev.duration_min }} 分钟</span>
            </div>
            <div class="ui-row wrap xs ui-muted">
              <span v-if="ev.room_id">{{ roomName(ev.room_id) }}</span>
              <span v-if="ev.rationale">理由：{{ ev.rationale }}</span>
              <span class="ui-sec-extra">{{ expiryText(ev) }}</span>
            </div>
          </article>
        </div>
      </template>

      <!-- ============================== 用量 ============================== -->
      <template v-else>
        <div v-if="!status" class="ui-card ui-muted">还没有读取到状态。</div>
        <template v-else>
          <div class="ui-card usage-card" data-testid="usage-card">
            <div class="ui-row wrap">
              <strong class="ui-num big-num">{{ status.used_today }} / {{ status.daily_cap }}</strong>
              <span class="xs ui-muted">剩余 {{ status.remaining_today }} · {{ status.day }}</span>
            </div>
            <div class="chips">
              <span v-for="r in statusRows" :key="r.key" class="ui-tag" :class="r.tone">{{ r.label }} {{ r.n }}</span>
              <span v-if="!statusRows.length" class="xs ui-muted">今天还没有调用</span>
            </div>
            <div class="xs ui-muted">
              快速 <code>{{ status.models.fast || '—' }}</code> · 批量 <code>{{ status.models.batch || '—' }}</code> · 店员
              <code>{{ status.models.clerk || '—' }}</code> · 超时 {{ Math.round(status.timeout_ms / 1000) }} 秒
            </div>
            <div v-if="status.breaker.consecutive_failures > 0 || status.breaker.last_error" class="xs bad-text">
              连续失败 {{ status.breaker.consecutive_failures }} 次
              <template v-if="status.breaker.last_error">· 最后一次：{{ sidecarReasonText(status.breaker.last_error, 'error') }}</template>
            </div>
          </div>

          <div class="ui-sec-title">各模块最近一次</div>
          <div class="module-grid">
            <div v-for="m in GEMINI_MODULES" :key="m" class="ui-card module-card">
              <div class="ui-row">
                <i class="swatch" :style="{ background: GEMINI_MODULE_META[m].color }"></i>
                <strong class="small">{{ GEMINI_MODULE_META[m].label }}</strong>
              </div>
              <template v-if="status.last_by_module[m]">
                <span class="ui-tag" :class="CALL_STATUS_META[status.last_by_module[m]!.status]?.tone ?? ''">
                  {{ callStatusLabel(status.last_by_module[m]!.status) }}
                </span>
                <span v-if="status.last_by_module[m]!.reason" class="xs ui-muted">
                  {{ sidecarReasonText(status.last_by_module[m]!.reason, status.last_by_module[m]!.status) }}
                </span>
                <span class="xs ui-muted">{{ timeOf(status.last_by_module[m]!.at) }}</span>
              </template>
              <span v-else class="xs ui-muted">还没有调用</span>
            </div>
          </div>

          <div class="ui-card clerk-card" data-testid="clerk-card">
            <div class="ui-row">
              <MessageCircle :size="13" />
              <strong class="small">店员搭话 · 试一句</strong>
              <span class="xs ui-muted ui-sec-extra">预留功能，不会进场景</span>
            </div>
            <div class="form-grid">
              <input v-model="clerkVenue" type="text" maxlength="20" class="ui-input clerk-in" placeholder="场馆" />
              <input v-model="clerkName" type="text" maxlength="12" class="ui-input clerk-in" placeholder="居民名" />
              <input v-model="clerkTopic" type="text" maxlength="60" class="ui-input grow-in" placeholder="话题（选填）" />
              <button type="button" class="ui-chip-btn" :disabled="clerkBusy || disabled" data-testid="clerk-btn" @click="tryClerk">
                {{ clerkBusy ? '…' : '试一句' }}
              </button>
            </div>
            <div v-if="clerkResult" class="clerk-line" data-testid="clerk-line">
              「{{ clerkResult.line }}」<span class="ui-tag">{{ CLERK_TONE_LABEL[clerkResult.tone] ?? '其他语气' }}</span>
            </div>
            <div v-if="clerkError" class="small bad-text">{{ clerkError.message }}</div>
          </div>
        </template>
      </template>
    </template>
  </div>
</template>

<style scoped>
.digest-tab {
  gap: 9px;
}
.small {
  font-size: 12px;
}
.xs {
  font-size: 11px;
}
.wrap {
  flex-wrap: wrap;
}
.ok-text {
  color: #047857;
  font-weight: 600;
}
.bad-text {
  color: #b91c1c;
  font-weight: 600;
}
.subtabs {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dot-alert {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #dc2626;
  display: inline-block;
}

/* 状态条 */
.status-bar {
  padding: 9px 11px;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #475569;
}
.status-bar.ok {
  background: #ecfdf5;
  border-color: #a7f3d0;
  color: #065f46;
}
.status-bar.tripped {
  background: #fef2f2;
  border-color: #fca5a5;
  color: #991b1b;
}
.dry-badge {
  background: #e2e8f0;
  color: #475569;
}
.usage-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.usage-track {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.1);
  overflow: hidden;
}
.usage-track > span {
  display: block;
  height: 100%;
  background: #0f766e;
  transition: width 0.3s ease;
}
.usage-track > span.hot {
  background: #dc2626;
}

/* 日报 */
.date-row {
  gap: 5px;
}
.date-input {
  width: 132px;
  height: 27px;
}
.newspaper-card {
  padding: 13px 15px;
  border-radius: 12px;
  background: #fcfaf4;
  border: 1px solid #e5decb;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.masthead {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 7px;
  border-bottom: 2px double #d6cbb3;
}
.issue-date {
  font-size: 12px;
  font-weight: 700;
  color: #4b4234;
  font-variant-numeric: tabular-nums;
}
.headline {
  margin: 0;
  font-size: 15.5px;
  font-weight: 800;
  line-height: 1.35;
  color: #1e293b;
}
.news-body {
  margin: 0;
  font-size: 12.8px;
  line-height: 1.65;
  color: #334155;
  white-space: pre-line;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.timeline {
  list-style: none;
  margin: 0;
  padding: 0 0 0 4px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
  color: #334155;
}
.timeline li {
  display: flex;
  gap: 8px;
}
.tl-time {
  color: #b45309;
  font-weight: 700;
  flex-shrink: 0;
}
.diary-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
@media (max-width: 460px) {
  .diary-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
.diary-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.diary-head {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
}
.diary-avatar {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  object-fit: cover;
  object-position: top center;
  border: 1px solid var(--border-subtle);
}
.diary-avatar.hue-b {
  filter: saturate(0.85) brightness(0.97);
}
.diary-text {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: #334155;
}
.stats-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.speak-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.speak-name {
  width: 56px;
  flex-shrink: 0;
  color: #475569;
}
.speak-track {
  flex: 1;
  height: 5px;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}
.speak-track > span {
  display: block;
  height: 100%;
  background: #d97706;
}
.foot {
  text-align: right;
}

/* 视觉 */
.ingest-bench {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.bench-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
}
.drop-zone {
  min-height: 96px;
  border-radius: 10px;
  border: 1px dashed #cbd5e1;
  background: #f8fafc;
  color: #64748b;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px;
}
.drop-zone.over {
  border-color: #0f766e;
  background: rgba(15, 118, 110, 0.06);
}
.preview-img {
  width: 100%;
  max-height: 190px;
  object-fit: cover;
  border-radius: 6px;
  background: #e2e8f0;
}
.preview-meta {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.form-grid {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: flex-end;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 104px;
}
.field.grow {
  flex: 1;
  min-width: 180px;
}
.submit-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.primary-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 14px;
  border-radius: 9px;
  border: 1px solid var(--accent-teal);
  background: var(--accent-teal);
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
}
.primary-btn.compact {
  padding: 5px 11px;
  font-size: 12px;
}
.primary-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.vision-card {
  display: flex;
  gap: 9px;
}
.vision-thumb {
  width: 64px;
  height: 64px;
  object-fit: cover;
  border-radius: 6px;
  flex-shrink: 0;
}
.vision-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.vision-desc {
  margin: 0;
  font-size: 12.5px;
  color: #334155;
  line-height: 1.5;
}
.item-chip {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid #fcd34d;
  background: #fffbeb;
  color: #92400e;
  cursor: pointer;
}
.item-chip:hover {
  background: #fef3c7;
}

/* 导演 */
.director-head {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dir-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.dir-card.st-dry_run {
  opacity: 0.7;
}
.dir-card.st-dry_run .dir-text {
  font-style: italic;
  color: #64748b;
}
.dir-text {
  font-size: 13px;
  color: #1e293b;
  line-height: 1.45;
}
.sale-row {
  gap: 6px;
}
.strike-list {
  color: #94a3b8;
  text-decoration: line-through;
}
.sale-price {
  color: #b45309;
  font-weight: 700;
}
.dir-card.st-expired .sale-price,
.dir-card.st-expired .discount {
  text-decoration: line-through;
  opacity: 0.6;
}

/* 用量 */
.usage-card,
.clerk-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.big-num {
  font-size: 15px;
}
.module-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.module-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}
.swatch {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  display: inline-block;
}
.clerk-in {
  width: 88px;
}
.grow-in {
  flex: 1;
  min-width: 120px;
}
.clerk-line {
  font-size: 13px;
  color: #1e293b;
  display: flex;
  align-items: center;
  gap: 6px;
}
.spin {
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
