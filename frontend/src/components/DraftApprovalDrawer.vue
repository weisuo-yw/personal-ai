<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Ban, Check, Coins, Compass, Hammer, Heart, Send, ShoppingBag, Sparkles, X } from 'lucide-vue-next';
import ShopPanel from '@/components/ShopPanel.vue';
import PublishPolicyPanel from '@/components/PublishPolicyPanel.vue';
import DouyinCliPanel from '@/components/DouyinCliPanel.vue';
import { useWorldStore, type ApprovalTab } from '@/stores/world';

const store = useWorldStore();
const feedbackById = ref<Record<string, string>>({});
const busyById = ref<Record<string, boolean>>({});
const statusNote = ref('');

const isBusy = (id: string) => Boolean(busyById.value[id]);
async function withBusy(id: string, fn: () => Promise<void>) {
  if (busyById.value[id]) return;
  busyById.value = { ...busyById.value, [id]: true };
  try {
    await fn();
  } finally {
    const next = { ...busyById.value };
    delete next[id];
    busyById.value = next;
  }
}

const nameOf = (id: string) => store.residents.find((r) => r.resident_id === id)?.name || id;

const pendingDraftList = computed(() => store.pendingDrafts.filter((d) => d.status === 'pending'));
const submittedWishes = computed(() => store.wishes.filter((w) => w.stage === 'submitted'));
const pendingCraftList = computed(() => store.pendingCrafts.filter((c) => c.status === 'pending'));
const pendingVenueList = computed(() => store.pendingVenues.filter((v) => v.status === 'pending'));

const TABS = computed<Array<{ key: ApprovalTab; label: string; count: number; icon: typeof Sparkles }>>(() => [
  { key: 'drafts', label: '外发草稿', count: pendingDraftList.value.length, icon: Sparkles },
  { key: 'wishes', label: '愿望池', count: submittedWishes.value.length, icon: Heart },
  { key: 'crafts', label: '手作待审', count: pendingCraftList.value.length, icon: Hammer },
  { key: 'venues', label: '新地点', count: pendingVenueList.value.length, icon: Compass },
  { key: 'shop', label: '商店', count: 0, icon: ShoppingBag },
]);

watch(
  () => [store.showDraftDrawer, store.approvalTab] as const,
  ([open, tab]) => {
    if (!open) return;
    if (tab === 'wishes') void store.fetchWishes();
    else if (tab === 'crafts') void store.fetchCrafts();
    else if (tab === 'venues') void store.fetchPendingVenues();
  },
  { immediate: true },
);

async function onReviewDraft(id: string, decision: 'approved' | 'rejected', publishNow = false) {
  await withBusy(`draft:${id}`, async () => {
    const res = await store.reviewDraft(id, decision, {
      publish_now: publishNow,
      reason: decision === 'rejected' ? feedbackById.value[id] || '' : '',
    });
    statusNote.value = res.message;
    if (res.ok) feedbackById.value[id] = '';
  });
}

async function onPublishDraft(id: string) {
  await withBusy(`draft:${id}`, async () => {
    statusNote.value = (await store.publishDraft(id)).message;
  });
}

const isComment = (p: string) => p === 'tieba' || p === 'douyin';
const platformLabel = (d: { platform: string; qq_request?: { requestType: string } | null }) =>
  d.platform === 'douyin'
    ? '抖音'
    : d.platform === 'tieba'
      ? '贴吧'
      : d.qq_request?.requestType === 'group'
        ? 'QQ 进群邀请'
        : d.qq_request?.requestType === 'friend'
          ? 'QQ 好友申请'
          : 'QQ 申请';
const statusLabel: Record<string, string> = { pending: '待审', approved: '已批准', rejected: '已驳回', published: '已实发' };
/** The platform's own publish switch (policy on + that platform allowed): highlights "批准并立即发布" */
function canPublishNow(platform: string): boolean {
  const f = store.feedsStatus;
  if (!f || !f.publish_enabled) return false;
  const p = platform === 'tieba' ? f.tieba : f.douyin;
  return p.publish_enabled !== false;
}

async function onReviewWish(id: string, action: 'approve' | 'reject' | 'crowdfund') {
  await withBusy(`wish:${id}`, async () => {
    const res = await store.reviewWish(id, action, feedbackById.value[id] || '');
    statusNote.value = res.message;
    if (res.ok) feedbackById.value[id] = '';
  });
}

async function onReviewCraft(id: string, action: 'approve' | 'reject') {
  await withBusy(`craft:${id}`, async () => {
    const res = await store.reviewCraft(id, action, feedbackById.value[id] || '');
    statusNote.value = res.message;
    if (res.ok) feedbackById.value[id] = '';
  });
}

async function onReviewVenue(id: string, action: 'approve' | 'reject') {
  await withBusy(`venue:${id}`, async () => {
    const res = await store.reviewVenue(id, action, feedbackById.value[id] || '');
    statusNote.value = res.message;
    if (res.ok) feedbackById.value[id] = '';
  });
}
</script>

<template>
  <aside v-if="store.showDraftDrawer" class="side-drawer approval-drawer glass-card">
    <div class="drawer-header">
      <div>
        <div class="title">房东审批中心</div>
        <div class="sub">外发草稿 · 愿望池 · 手作审核 · 小镇新地点 · 商店</div>
      </div>
      <button class="btn btn-icon" @click="store.showDraftDrawer = false">
        <X :size="16" />
      </button>
    </div>

    <nav class="tabs" role="tablist">
      <button
        v-for="t in TABS"
        :key="t.key"
        class="tab-btn"
        role="tab"
        :aria-selected="store.approvalTab === t.key"
        :class="{ active: store.approvalTab === t.key }"
        @click="store.approvalTab = t.key"
      >
        <component :is="t.icon" :size="13" />
        <span>{{ t.label }}</span>
        <span v-if="t.count > 0" class="tab-badge">{{ t.count }}</span>
      </button>
    </nav>

    <div v-if="statusNote" class="status-banner">{{ statusNote }}</div>

    <div class="drawer-body stack">
      <!-- 1. 外发草稿 -->
      <template v-if="store.approvalTab === 'drafts'">
        <PublishPolicyPanel />
        <DouyinCliPanel />
        <div v-if="!store.pendingDrafts.length" class="muted">暂无待审外发草稿。</div>
        <div v-for="draft in store.pendingDrafts" :key="draft.id" class="card" :data-platform="draft.platform">
          <div class="card-top">
            <span class="tag" :class="{ 'qq-tag': draft.platform === 'qq_request' }">{{ platformLabel(draft) }}</span>
            <span v-if="draft.auto === true" class="auto-badge">AI 自主</span>
            <span class="author">{{ nameOf(draft.author_id) }}</span>
            <span class="status" :class="draft.status">{{ statusLabel[draft.status] || draft.status }}</span>
          </div>

          <!-- QQ friend request / group invitation: no "publish" actions, only agree / refuse -->
          <template v-if="draft.platform === 'qq_request'">
            <div class="meta-row">
              <span v-if="draft.qq_request?.userId" class="chip">申请人 QQ：{{ draft.qq_request.userId }}</span>
              <span v-if="draft.qq_request?.groupId" class="chip">群号：{{ draft.qq_request.groupId }}</span>
              <span v-if="draft.qq_request?.groupName" class="chip">群名：{{ draft.qq_request.groupName }}</span>
              <span v-if="draft.qq_request?.subType" class="chip">{{ draft.qq_request.subType === 'invite' ? '被邀请入群' : draft.qq_request.subType === 'add' ? '主动申请' : draft.qq_request.subType }}</span>
              <span v-if="!draft.qq_request" class="chip warn">申请详情无法解析</span>
            </div>
            <div v-if="draft.content" class="body">验证附言：{{ draft.content }}</div>
            <div v-else class="muted">（对方没有填写验证附言）</div>
            <template v-if="draft.status === 'pending'">
              <input v-model="feedbackById[draft.id]" type="text" class="feedback-input" maxlength="100" placeholder="拒绝理由（可选，仅拒绝时发送）" />
              <div class="actions two">
                <button class="btn btn-primary" :disabled="isBusy(`draft:${draft.id}`)" @click="onReviewDraft(draft.id, 'approved')">
                  <Check :size="14" /> {{ draft.qq_request?.requestType === 'group' ? '同意入群' : '同意添加' }}
                </button>
                <button class="btn btn-danger" :disabled="isBusy(`draft:${draft.id}`)" @click="onReviewDraft(draft.id, 'rejected')">
                  <Ban :size="14" /> 拒绝
                </button>
              </div>
            </template>
          </template>

          <!-- tieba / douyin comment drafts -->
          <template v-else>
            <div class="meta">目标：{{ draft.target }}</div>
            <div class="body">{{ draft.content }}</div>
            <div class="reason">AI 动机：{{ draft.reason }}</div>
            <div v-if="draft.status === 'published'" class="published-row">
              <span class="pub-badge">已实发</span>
              <a v-if="draft.target_url" :href="draft.target_url" target="_blank" rel="noopener noreferrer" class="pub-link">查看原帖 / 视频</a>
            </div>
            <div v-if="draft.status === 'pending' && isComment(draft.platform)" class="actions three">
              <button class="btn" :disabled="isBusy(`draft:${draft.id}`)" title="只批准，稍后再决定是否发布" @click="onReviewDraft(draft.id, 'approved')">
                <Check :size="13" /> 通过（仅存草稿）
              </button>
              <button
                class="btn btn-primary"
                :class="{ dim: !canPublishNow(draft.platform) }"
                :disabled="isBusy(`draft:${draft.id}`)"
                :title="canPublishNow(draft.platform) ? '批准并立即发到平台' : '该平台发评论权限未开启，批准后可能无法发出'"
                @click="onReviewDraft(draft.id, 'approved', true)"
              >
                <Send :size="13" /> 批准并立即发布
              </button>
              <button class="btn btn-danger" :disabled="isBusy(`draft:${draft.id}`)" @click="onReviewDraft(draft.id, 'rejected')">
                <Ban :size="13" /> 驳回
              </button>
            </div>
            <div v-else-if="draft.status === 'approved' && isComment(draft.platform)" class="actions one">
              <button class="btn btn-primary" :disabled="isBusy(`draft:${draft.id}`)" @click="onPublishDraft(draft.id)">
                <Send :size="13" /> 立即发到{{ draft.platform === 'douyin' ? '抖音' : '贴吧' }}
              </button>
            </div>
          </template>
        </div>
      </template>

      <!-- 2. 愿望池审批 (P1) -->
      <template v-else-if="store.approvalTab === 'wishes'">
        <div v-if="!store.wishes.length" class="muted">暂无居民提交的愿望。</div>
        <div v-for="w in store.wishes" :key="w.wish_id" class="card">
          <div class="card-top">
            <span class="tag wish-tag">愿望</span>
            <span class="author">{{ nameOf(w.resident_id) }}</span>
            <span v-if="w.estimated_cost" class="meta">预估 ¥{{ w.estimated_cost }}</span>
            <span class="status" :class="w.stage">{{ w.stage }}</span>
          </div>
          <div class="card-title">{{ w.title }}</div>
          <div v-if="w.description" class="body">{{ w.description }}</div>
          <div v-if="w.feedback" class="reason">房东反馈：{{ w.feedback }}</div>
          <template v-if="w.stage === 'submitted'">
            <input
              v-model="feedbackById[w.wish_id]"
              type="text"
              class="feedback-input"
              placeholder="填写给居民的审批反馈（可选）"
            />
            <div class="actions three">
              <button class="btn btn-primary" :disabled="isBusy(`wish:${w.wish_id}`)" @click="onReviewWish(w.wish_id, 'approve')">
                <Check :size="13" /> 批准
              </button>
              <button class="btn" :disabled="isBusy(`wish:${w.wish_id}`)" @click="onReviewWish(w.wish_id, 'crowdfund')">
                <Coins :size="13" /> 转众筹
              </button>
              <button class="btn btn-danger" :disabled="isBusy(`wish:${w.wish_id}`)" @click="onReviewWish(w.wish_id, 'reject')">
                <Ban :size="13" /> 驳回
              </button>
            </div>
          </template>
        </div>
      </template>

      <!-- 3. 手作审核 (P1) -->
      <template v-else-if="store.approvalTab === 'crafts'">
        <div v-if="!pendingCraftList.length" class="muted">暂无待审核的手作摆件。已批准作品可在「总览 → 创作体检」手艺本查看。</div>
        <div v-for="c in pendingCraftList" :key="c.craft_id" class="card">
          <div class="card-top">
            <span class="swatch-dot" :style="{ background: c.custom_color }"></span>
            <span class="card-title-inline">{{ c.display_name }}</span>
            <span class="author">{{ nameOf(c.resident_id) }}</span>
          </div>
          <div class="meta-row">
            <span class="chip">模板：{{ c.template_key }}</span>
            <span class="chip">色号：{{ c.custom_color }}</span>
            <span v-if="c.room_id" class="chip">目标：{{ c.room_id }}/{{ c.slot_key || 'auto' }}</span>
          </div>
          <div v-if="c.message" class="body">「{{ c.message }}」</div>
          <input
            v-model="feedbackById[c.craft_id]"
            type="text"
            class="feedback-input"
            placeholder="填写审批寄语（可选）"
          />
          <div class="actions two">
            <button class="btn btn-primary" :disabled="isBusy(`craft:${c.craft_id}`)" @click="onReviewCraft(c.craft_id, 'approve')">
              <Check :size="14" /> 批准摆放
            </button>
            <button class="btn btn-danger" :disabled="isBusy(`craft:${c.craft_id}`)" @click="onReviewCraft(c.craft_id, 'reject')">
              <Ban :size="14" /> 驳回
            </button>
          </div>
        </div>
      </template>

      <!-- 4. 新发现地点审批 (P3) -->
      <template v-else-if="store.approvalTab === 'venues'">
        <div v-if="!pendingVenueList.length" class="muted">暂无居民外出探索发现的待审新地点。</div>
        <div v-for="v in pendingVenueList" :key="v.venue_id" class="card">
          <div class="card-top">
            <span class="tag venue-tag">{{ v.scene_template || 'outdoor_park' }}</span>
            <span class="card-title-inline">{{ v.name }}</span>
          </div>
          <div v-if="v.description" class="body">{{ v.description }}</div>
          <div v-if="v.theme_palette && Object.keys(v.theme_palette).length" class="palette-row">
            <span class="meta">主题色板：</span>
            <span
              v-for="(hex, key) in v.theme_palette"
              :key="key"
              class="palette-chip"
              :title="`${key}: ${hex}`"
            >
              <i class="swatch-dot" :style="{ background: hex }"></i>
              {{ key }}
            </span>
          </div>
          <input
            v-model="feedbackById[v.venue_id]"
            type="text"
            class="feedback-input"
            placeholder="批准备注（可选）"
          />
          <div class="actions two">
            <button class="btn btn-primary" :disabled="isBusy(`venue:${v.venue_id}`)" @click="onReviewVenue(v.venue_id, 'approve')">
              <Check :size="14" /> 批准解锁
            </button>
            <button class="btn btn-danger" :disabled="isBusy(`venue:${v.venue_id}`)" @click="onReviewVenue(v.venue_id, 'reject')">
              <Ban :size="14" /> 驳回
            </button>
          </div>
        </div>
      </template>

      <!-- 商店 (v2.6) -->
      <ShopPanel v-else-if="store.approvalTab === 'shop'" />
    </div>
  </aside>
</template>

<style scoped>
.approval-drawer {
  width: 440px;
}
.title {
  font-size: 15px;
  font-weight: 700;
}
.sub {
  font-size: 12px;
  color: var(--text-muted);
}
.tabs {
  display: flex;
  gap: 2px;
  padding: 0 8px;
  border-bottom: 1px solid var(--border-subtle);
  overflow-x: auto;
}
.tab-btn {
  flex: 1 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 9px 6px;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  cursor: pointer;
}
.tab-btn.active {
  color: var(--accent-teal);
  border-bottom-color: var(--accent-teal);
}
.tab-badge {
  background: #ef4444;
  color: #fff;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  font-weight: 700;
}
.status-banner {
  margin: 8px 12px 0;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgba(15, 118, 110, 0.12);
  color: #0f766e;
  font-size: 12px;
  font-weight: 600;
}
.stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.card {
  padding: 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.card-top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.card-title {
  font-size: 13.5px;
  font-weight: 700;
}
.card-title-inline {
  font-size: 13.5px;
  font-weight: 700;
}
.tag {
  background: #0f766e;
  color: #fff;
  padding: 2px 7px;
  border-radius: 6px;
  font-weight: 700;
  font-size: 11px;
}
.wish-tag {
  background: #db2777;
}
.venue-tag {
  background: #2563eb;
}
.author {
  font-weight: 700;
  margin-left: auto;
}
.status {
  font-weight: 600;
  color: #d97706;
}
.status.approved {
  color: #16a34a;
}
.status.rejected {
  color: #dc2626;
}
.status.published {
  color: #15803d;
}
.qq-tag {
  background: #0284c7;
}
.auto-badge {
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  background: #fee2e2;
  color: #b91c1c;
}
.chip.warn {
  background: #fef3c7;
  color: #92400e;
}
.published-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pub-badge {
  font-size: 11.5px;
  font-weight: 700;
  padding: 1px 8px;
  border-radius: 999px;
  background: #dcfce7;
  color: #15803d;
}
.pub-link {
  font-size: 12px;
  color: #2563eb;
}
.btn.dim {
  opacity: 0.6;
}
.actions.one {
  grid-template-columns: 1fr;
}
.meta {
  font-size: 12px;
  color: var(--text-muted);
}
.meta-row,
.palette-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.chip,
.palette-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  padding: 2px 7px;
  border-radius: 999px;
  background: #f1f5f9;
  color: #334155;
}
.swatch-dot {
  display: inline-block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid rgba(15, 23, 42, 0.2);
  flex-shrink: 0;
}
.body {
  font-size: 13px;
  line-height: 1.45;
  background: #f8fafc;
  padding: 8px;
  border-radius: 8px;
}
.reason {
  font-size: 12px;
  color: #475569;
}
.feedback-input {
  width: 100%;
  padding: 6px 9px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  font-size: 12px;
  background: #fff;
}
.actions {
  display: grid;
  gap: 6px;
  margin-top: 2px;
}
.actions.two {
  grid-template-columns: 1fr 1fr;
}
.actions.three {
  grid-template-columns: 1fr 1fr 1fr;
}
.muted {
  color: var(--text-muted);
  font-size: 13px;
}
</style>
