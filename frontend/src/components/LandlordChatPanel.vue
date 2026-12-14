<script setup lang="ts">
// 居民抽屉「私聊」页：房东直接和居民本人（她的模型）聊天。她带着人设、心情和近期经历回话，聊过的会记进她的记忆。
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { AlertCircle, ChevronUp, Send, X } from 'lucide-vue-next';
import { formatChatTime, LANDLORD_CHAT_MAX_LEN, type LandlordChatMessage } from '@/api/landlord-chat';
import { useWorldStore } from '@/stores/world';
import { portraitUrlFor } from '@/utils/asset-url';
import { RESIDENT_META } from '@/utils/event-format';

const props = defineProps<{
  residentId: string;
  name: string;
  /** 居民被暂停时不能聊 */
  enabled: boolean;
}>();

const store = useWorldStore();
const draft = ref('');
const listEl = ref<HTMLElement | null>(null);
const inputEl = ref<HTMLTextAreaElement | null>(null);
const composing = ref(false);
const nowMs = ref(Date.now());
const clock = window.setInterval(() => (nowMs.value = Date.now()), 30_000);
onUnmounted(() => window.clearInterval(clock));

const chat = computed(() => store.residentChats[props.residentId] || null);
const messages = computed<LandlordChatMessage[]>(() => chat.value?.messages || []);
const sending = computed(() => !!chat.value?.sending);
const accent = computed(() => RESIDENT_META[props.residentId as keyof typeof RESIDENT_META]?.accent || '#0f766e');
const avatar = computed(() => portraitUrlFor(props.residentId));
const isVariantB = computed(() => props.residentId === 'claude-b');
const len = computed(() => draft.value.trim().length);
const tooLong = computed(() => len.value > LANDLORD_CHAT_MAX_LEN);
const blockedReason = computed(() => {
  if (store.isViewer) return '只读访客不能和居民私聊';
  if (chat.value?.unsupported) return '后端尚未开放私聊接口，重启 terrarium 后可用';
  if (!props.enabled) return `${props.name}现在被暂停了，先点右上角的电源键唤醒再聊`;
  return null;
});
const canSend = computed(() => !blockedReason.value && !sending.value && len.value > 0 && !tooLong.value);
/** 最后一条是她的回复且那次把她叫醒了 */
const showWoke = computed(() => {
  const last = messages.value[messages.value.length - 1];
  return !!chat.value?.lastWoke && last?.role === 'resident';
});

function isNearBottom(): boolean {
  const el = listEl.value;
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}

async function scrollToBottom(): Promise<void> {
  await nextTick();
  const el = listEl.value;
  if (el) el.scrollTop = el.scrollHeight;
}

// 换人 / 打开：拉最新一页并滚到底
watch(
  () => props.residentId,
  async (id) => {
    draft.value = '';
    if (!id || store.isViewer) return;
    store.ensureResidentChat(id);
    await scrollToBottom();
    await store.loadResidentChat(id);
    await scrollToBottom();
  },
  { immediate: true },
);

let loadingOlder = false;
// 新消息（自己发的 / 她回的 / WS 推来的）：贴着底部时跟到底；自己刚发的一定跟
let pinToBottom = false;
watch(
  () => [messages.value.length, messages.value[messages.value.length - 1]?.id, sending.value] as const,
  () => {
    if (loadingOlder) return;
    if (pinToBottom || isNearBottom()) void scrollToBottom();
  },
);

async function loadOlder(): Promise<void> {
  const el = listEl.value;
  const prevHeight = el?.scrollHeight ?? 0;
  const prevTop = el?.scrollTop ?? 0;
  loadingOlder = true;
  try {
    await store.loadResidentChat(props.residentId, { older: true });
    await nextTick();
    // 保持视线停在原来那条消息上
    if (el) el.scrollTop = el.scrollHeight - prevHeight + prevTop;
  } finally {
    loadingOlder = false;
  }
}

async function send(): Promise<void> {
  if (!canSend.value) return;
  const text = draft.value;
  draft.value = '';
  pinToBottom = true;
  const r = await store.sendResidentChat(props.residentId, text);
  pinToBottom = false;
  if (!r.ok && !draft.value) draft.value = text; // 失败：原文放回输入框
  await scrollToBottom();
  inputEl.value?.focus();
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Enter' || e.shiftKey || composing.value || e.isComposing) return;
  e.preventDefault();
  void send();
}
</script>

<template>
  <div class="chat" data-testid="landlord-chat">
    <div v-if="store.isViewer" class="muted">只读访客不能和居民私聊。</div>
    <template v-else>
      <div class="chat-note muted small">
        {{ name }}会以自己的身份回你，带着她的心情和最近的经历；聊过的内容会记进她的记忆。
      </div>

      <div ref="listEl" class="chat-list" :style="{ '--res-accent': accent }">
        <button v-if="chat?.hasMore" class="btn more-btn" :disabled="chat.loadingMore" data-testid="chat-load-older" @click="loadOlder">
          <ChevronUp :size="14" /> {{ chat.loadingMore ? '正在翻…' : '加载更早' }}
        </button>
        <div v-if="chat?.loading && !messages.length" class="muted center">正在翻聊天记录…</div>
        <div v-else-if="!messages.length && !chat?.unsupported" class="muted center">还没和{{ name }}私聊过，说点什么吧。</div>

        <div
          v-for="m in messages"
          :key="m.id"
          class="msg"
          :class="[m.role, { pending: m.pending }]"
          :data-testid="`chat-msg-${m.role}`"
        >
          <img v-if="m.role === 'resident'" :src="avatar" :alt="name" class="avatar" :class="{ 'hue-b': isVariantB }" />
          <div class="bubble-wrap">
            <div class="bubble">{{ m.text }}</div>
            <div class="meta">{{ m.pending ? '发送中' : formatChatTime(m.created_at, nowMs) }}</div>
          </div>
        </div>

        <div v-if="showWoke" class="woke-tip" data-testid="chat-woke">{{ name }}被你叫醒了</div>

        <div v-if="sending" class="msg resident typing" data-testid="chat-typing">
          <img :src="avatar" :alt="name" class="avatar" :class="{ 'hue-b': isVariantB }" />
          <div class="bubble-wrap">
            <div class="bubble"><span class="dots"><i></i><i></i><i></i></span></div>
            <div class="meta">{{ name }} 正在输入…</div>
          </div>
        </div>
      </div>

      <div v-if="chat?.error" class="chat-error" role="alert" data-testid="chat-error">
        <AlertCircle :size="14" />
        <span>{{ chat.error }}</span>
        <button class="err-close" aria-label="关闭提示" @click="store.clearResidentChatError(residentId)"><X :size="13" /></button>
      </div>
      <div v-else-if="blockedReason" class="chat-blocked muted small">{{ blockedReason }}</div>

      <div class="composer">
        <textarea
          ref="inputEl"
          v-model="draft"
          class="chat-input"
          rows="2"
          :placeholder="blockedReason ? '' : `和${name}说点什么…（Enter 发送，Shift+Enter 换行）`"
          :disabled="!!blockedReason"
          data-testid="chat-input"
          @keydown="onKeydown"
          @compositionstart="composing = true"
          @compositionend="composing = false"
        ></textarea>
        <div class="composer-foot">
          <span class="count" :class="{ over: tooLong }">{{ len }}/{{ LANDLORD_CHAT_MAX_LEN }}</span>
          <button class="btn btn-primary send-btn" :disabled="!canSend" data-testid="chat-send" @click="send">
            <Send :size="14" /> {{ sending ? '等她回…' : '发送' }}
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.muted {
  color: var(--text-muted);
  font-size: 13px;
}

.muted.small {
  font-size: 11.5px;
}

.chat {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.chat-note {
  line-height: 1.5;
}

.chat-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: clamp(200px, 34vh, 380px);
  overflow-y: auto;
  padding: 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.55);
}

.center {
  text-align: center;
  margin: auto 0;
}

.more-btn {
  align-self: center;
  min-height: 28px;
  padding: 2px 10px;
  font-size: 12px;
}

.msg {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  max-width: 100%;
}

.msg.landlord {
  flex-direction: row-reverse;
}

.avatar {
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  object-fit: cover;
  object-position: top center;
  background: #f1f5f9;
  border: 2px solid var(--res-accent);
}

.avatar.hue-b {
  filter: saturate(0.85) brightness(0.97);
}

.bubble-wrap {
  display: flex;
  flex-direction: column;
  max-width: 78%;
}

.msg.landlord .bubble-wrap {
  align-items: flex-end;
}

.bubble {
  padding: 8px 11px;
  border-radius: 14px;
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.msg.resident .bubble {
  background: #ffffff;
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--res-accent);
  border-bottom-left-radius: 4px;
  color: var(--text-main);
}

.msg.landlord .bubble {
  background: var(--accent-teal);
  color: #ffffff;
  border-bottom-right-radius: 4px;
}

.msg.pending .bubble {
  opacity: 0.7;
}

.meta {
  margin-top: 2px;
  font-size: 10.5px;
  color: var(--text-muted);
}

.woke-tip {
  align-self: center;
  padding: 2px 10px;
  border-radius: 999px;
  background: #fef3c7;
  color: #92400e;
  font-size: 11.5px;
}

.dots {
  display: inline-flex;
  gap: 3px;
  padding: 3px 0;
}

.dots i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--res-accent);
  animation: blink 1.2s infinite ease-in-out;
}

.dots i:nth-child(2) {
  animation-delay: 0.2s;
}

.dots i:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes blink {
  0%,
  80%,
  100% {
    opacity: 0.25;
  }
  40% {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dots i {
    animation: none;
    opacity: 0.6;
  }
}

.chat-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 9px;
  border-radius: 10px;
  background: #fee2e2;
  color: #b91c1c;
  font-size: 12.5px;
  line-height: 1.45;
}

.chat-error span {
  flex: 1;
}

.err-close {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 0;
}

.composer {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.chat-input {
  width: 100%;
  resize: vertical;
  min-height: 56px;
  max-height: 160px;
  padding: 8px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  background: #ffffff;
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-main);
}

.chat-input:focus {
  outline: 2px solid rgba(15, 118, 110, 0.35);
  outline-offset: 0;
}

.chat-input:disabled {
  background: #f1f5f9;
}

.composer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.count {
  font-size: 11.5px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.count.over {
  color: var(--accent-coral);
  font-weight: 700;
}

.send-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
