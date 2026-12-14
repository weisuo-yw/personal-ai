<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { DouyinCliLogin } from '@/api/types';
import { useWorldStore } from '@/stores/world';

/**
 * Landlord card for Douyin's official CLI on the backend machine: is it installed / logged in, and a QR login.
 * The CLI only gives the landlord's own favorites (no search, no comments), which residents can browse.
 * The QR is a short-lived login for the landlord's own account: shown only here, never stored.
 */
const store = useWorldStore();
const cli = computed(() => store.feedsStatus?.douyin_cli);
const busy = ref(false);
const note = ref('');
const pending = ref<Extract<DouyinCliLogin, { status: 'pending' }> | null>(null);
const retryAt = ref(0);
const now = ref(Date.now());
let timer = 0;

onMounted(() => {
  void store.refreshFeedsStatus();
  timer = window.setInterval(() => {
    now.value = Date.now();
  }, 1000);
});
onUnmounted(() => window.clearInterval(timer));

const state = computed<'missing' | 'off' | 'ok' | 'login' | 'unknown'>(() => {
  const c = cli.value;
  if (!c) return 'missing';
  if (!c.enabled) return 'off';
  if (!c.installed) return 'missing';
  if (c.logged_in === true && !c.reauthorization_required) return 'ok';
  if (c.logged_in === false || c.reauthorization_required) return 'login';
  return 'unknown';
});
const CHIP: Record<typeof state.value, { text: string; cls: string }> = {
  ok: { text: '已登录', cls: 'ok' },
  login: { text: '需要扫码', cls: 'warn' },
  missing: { text: '未安装', cls: 'off' },
  off: { text: '已停用', cls: 'off' },
  unknown: { text: '检查中', cls: 'off' },
};

const hhmm = (ms: number | null | undefined) =>
  ms ? new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
const expiresLeft = computed(() => (pending.value?.expires_at ? Math.max(0, pending.value.expires_at - now.value) : null));
const expired = computed(() => expiresLeft.value === 0);
const retryLeft = computed(() => Math.max(0, Math.ceil((retryAt.value - now.value) / 1000)));
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

const ERRORS: Record<string, string> = {
  douyin_cli_missing: '后端机器上没找到抖音 CLI',
  douyin_cli_disabled: '后端关闭了抖音 CLI（DOUYIN_CLI_ENABLED=0）',
  douyin_cli_unavailable: '后端没有接入抖音 CLI',
  AUTH_DEVICE_UNAVAILABLE: '抖音设备注册失败，稍后再试',
  timeout: '抖音 CLI 没有及时响应，稍后再试',
  read_only: '当前为只读分享模式',
};
const errorText = (e: Extract<DouyinCliLogin, { status: 'error' }>) => ERRORS[e.error] ?? e.message ?? `登录失败（${e.error}）`;

function handle(r: DouyinCliLogin, step: 'begin' | 'complete'): void {
  if (r.status === 'success') {
    pending.value = null;
    note.value = step === 'begin' ? '已经是登录状态，不需要扫码' : '登录成功，居民可以刷到你的收藏了';
    void store.refreshFeedsStatus();
    return;
  }
  if (r.status === 'pending') {
    // complete 还在等时 CLI 不重发二维码：保留原图，只按 retry_after_seconds 等一会再查
    pending.value = r.qr_data_url || !pending.value ? r : { ...pending.value, retry_after_seconds: r.retry_after_seconds };
    retryAt.value = Date.now() + r.retry_after_seconds * 1000;
    note.value = step === 'complete' ? '还没收到确认：在抖音 App 里点了「确认授权」后再查一次' : '';
    return;
  }
  note.value = errorText(r);
}

async function begin(force = false): Promise<void> {
  if (busy.value) return;
  if (force && !window.confirm('换一个抖音号重新扫码？当前登录会被替换。')) return;
  busy.value = true;
  note.value = '';
  try {
    handle(await store.douyinCliLogin('begin', force), 'begin');
  } finally {
    busy.value = false;
  }
}

async function complete(): Promise<void> {
  if (busy.value || retryLeft.value > 0) return;
  busy.value = true;
  try {
    handle(await store.douyinCliLogin('complete'), 'complete');
  } finally {
    busy.value = false;
  }
}

function cancel(): void {
  pending.value = null;
  note.value = '';
}
</script>

<template>
  <section v-if="cli !== undefined && !store.isViewer" class="dycli" data-testid="douyin-cli">
    <div class="head">
      <strong>抖音官方 CLI</strong>
      <span class="chip" :class="CHIP[state].cls" data-testid="douyin-cli-state">{{ CHIP[state].text }}</span>
    </div>
    <div class="muted">居民可以刷到你收藏的抖音视频；抖音网页刷不开时会自动改看收藏。搜索和评论仍走本机浏览器。</div>

    <div v-if="cli && state === 'ok'" class="muted small">
      令牌到 {{ hhmm(cli.token_expires_at) || '—' }}，到期会自动续期<template v-if="cli.last_ok_at">；上次拉取收藏 {{ hhmm(cli.last_ok_at) }}</template>
    </div>
    <div v-if="cli?.last_error && state !== 'ok'" class="err small">
      上次出错：{{ ERRORS[cli.last_error.error] ?? cli.last_error.message ?? cli.last_error.error }}
    </div>
    <div v-if="state === 'missing'" class="muted small">后端机器上需要先安装 douyin-open-cli。</div>

    <div v-if="pending" class="qr-box" data-testid="douyin-cli-qr">
      <template v-if="!expired">
        <img v-if="pending.qr_data_url" :src="pending.qr_data_url" alt="抖音登录二维码" class="qr" />
        <a v-else-if="pending.verification_url" :href="pending.verification_url" target="_blank" rel="noopener noreferrer">二维码没能显示，点这里在手机上打开授权页</a>
        <div class="steps">
          <div>用抖音「扫一扫」扫码，在 App 里点确认授权，然后点「我已确认」。</div>
          <div class="muted small">
            这是你自己的抖音号的登录码，别发给别人。<template v-if="expiresLeft !== null">{{ mmss(expiresLeft) }} 后过期。</template>
            <a href="https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html" target="_blank" rel="noopener noreferrer">CLI 使用说明</a>
          </div>
          <div class="row">
            <button type="button" class="primary" :disabled="busy || retryLeft > 0" data-testid="douyin-cli-complete" @click="complete">
              {{ busy ? '检查中…' : retryLeft > 0 ? `我已确认（${retryLeft}s）` : '我已确认' }}
            </button>
            <button type="button" class="ghost" :disabled="busy" @click="cancel">取消</button>
          </div>
        </div>
      </template>
      <template v-else>
        <div class="muted">二维码已过期。</div>
        <button type="button" class="primary" :disabled="busy" @click="begin(false)">重新生成二维码</button>
      </template>
    </div>

    <div v-else-if="state === 'login' || state === 'unknown'" class="row">
      <button type="button" class="primary" :disabled="busy" data-testid="douyin-cli-begin" @click="begin(false)">{{ busy ? '生成中…' : '扫码登录' }}</button>
    </div>
    <div v-else-if="state === 'ok'" class="row">
      <button type="button" class="ghost" :disabled="busy" @click="begin(true)">换号重新登录</button>
    </div>

    <div v-if="note" class="note">{{ note }}</div>
  </section>
</template>

<style scoped>
.dycli {
  padding: 10px 11px;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.9);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.chip {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
}
.chip.ok {
  background: rgba(15, 118, 110, 0.12);
  color: var(--accent-teal);
}
.chip.warn {
  background: #fef3c7;
  color: #92400e;
}
.chip.off {
  background: #f1f5f9;
  color: #475569;
}
.muted {
  color: var(--text-muted);
  font-size: 12.5px;
}
.small {
  font-size: 11.5px;
}
.err {
  color: #b91c1c;
}
.qr-box {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  flex-wrap: wrap;
  padding: 8px;
  border-radius: 10px;
  background: #f8fafc;
}
.qr {
  width: 148px;
  height: 148px;
  image-rendering: pixelated;
  border-radius: 6px;
  background: #fff;
}
.steps {
  flex: 1;
  min-width: 150px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
}
.row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.primary,
.ghost {
  padding: 4px 11px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.primary {
  border: 1px solid var(--accent-teal);
  background: var(--accent-teal);
  color: #fff;
}
.ghost {
  border: 1px solid var(--border-subtle);
  background: #fff;
  color: var(--text-muted);
}
.primary:disabled,
.ghost:disabled {
  opacity: 0.5;
  cursor: default;
}
.note {
  font-size: 12px;
  font-weight: 600;
  color: #0f766e;
}
a {
  color: var(--accent-teal);
}
</style>
