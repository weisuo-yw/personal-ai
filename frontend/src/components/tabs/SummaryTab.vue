<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { BookOpen, Smartphone, Unlock } from 'lucide-vue-next';
import type { AuditEntry, ResidentId, RoomId } from '@/api/types';
import { useWorldStore } from '@/stores/world';
import { formatBeijingTime, RESIDENT_META, ROOM_NAME_MAP } from '@/utils/event-format';

const store = useWorldStore();
const auditList = ref<AuditEntry[]>([]);
const loadingAudit = ref(false);

onMounted(async () => {
  loadingAudit.value = true;
  try {
    auditList.value = await store.fetchAudit();
  } catch {
    auditList.value = [];
  } finally {
    loadingAudit.value = false;
  }
});

const portraitOf = (id: ResidentId) => RESIDENT_META[id]?.portraitUrl || '';
const roomNameOf = (id: RoomId) => ROOM_NAME_MAP[id] || id;
const residentNameOf = (id: string | null) =>
  id ? store.residents.find((r) => r.resident_id === id)?.name || RESIDENT_META[id as ResidentId]?.name || id : '空闲';

function occupantCount(roomId: RoomId): number {
  return store.residents.filter((r) => r.enabled && r.room_id === roomId).length;
}
</script>

<template>
  <div class="ui-stack">
    <div class="ui-sec-title">4 位居民实况（点击查看详情）</div>
    <div class="resident-grid">
      <button
        v-for="r in store.residents"
        :key="r.resident_id"
        class="res-card"
        :class="{ disabled: !r.enabled }"
        @click="store.openDrawer('resident', r.resident_id)"
      >
        <div class="res-top">
          <img :src="portraitOf(r.resident_id)" :alt="r.name" class="res-avatar" :class="{ 'hue-b': r.resident_id === 'claude-b' }" />
          <div class="res-meta">
            <div class="res-name">{{ r.name }}</div>
            <div class="res-loc">{{ roomNameOf(r.room_id) }} · {{ r.activity }}</div>
          </div>
        </div>
        <div class="mini-bars">
          <span>精 {{ Math.round(r.energy) }}</span>
          <span>饱 {{ Math.round(r.hunger) }}</span>
          <span>心 {{ Math.round(r.mood) }}</span>
          <span v-if="typeof r.dopamine === 'number'" :title="r.dopamine_label || '多巴胺'">劲 {{ Math.round(r.dopamine) }}</span>
        </div>
        <div class="quota-line">
          <template v-if="r.quota?.provider === 'claude_bridge'">
            5h 窗口 {{ r.quota.window_5h_pct ?? 0 }}%
            <span v-if="r.quota.limit">({{ r.quota.count ?? 0 }}/{{ r.quota.limit }})</span>
          </template>
          <template v-else-if="r.quota?.official_balance_text">余额 {{ r.quota.official_balance_text }}</template>
          <template v-else-if="r.quota">
            今日 ${{ (r.quota.daily_spent_usd ?? 0).toFixed(3) }}
            <template v-if="store.quotaUnlimitedNow">· 限制已暂停</template>
            <template v-else>/ ${{ (r.quota.daily_limit_usd ?? 0).toFixed(2) }}</template>
          </template>
        </div>
      </button>
    </div>

    <div class="ui-sec-title">公用设备占机状态</div>
    <div class="ui-stack-sm">
      <div v-for="dev in store.devices" :key="dev.device_id" class="device-row">
        <Smartphone :size="15" />
        <div class="dev-info">
          <div class="dev-name">{{ dev.name }}</div>
          <div class="dev-sub">
            持机：<strong>{{ residentNameOf(dev.holder_id) }}</strong>
            <span v-if="dev.queue_ids.length"> · 排队 {{ dev.queue_ids.map(residentNameOf).join(' → ') }}</span>
          </div>
        </div>
        <button v-if="dev.holder_id && !store.isViewer" class="btn btn-danger btn-xs" @click="store.releaseDevice(dev.device_id)">
          <Unlock :size="12" /> 释放
        </button>
      </div>
    </div>

    <div class="ui-sec-title">8 间房间整洁度（点击查看隔音流水）</div>
    <div class="room-grid">
      <button v-for="s in store.spaces" :key="s.room_id" class="room-card" @click="store.openDrawer('room', s.room_id)">
        <div class="room-head">
          <span>{{ s.name }}</span>
          <span class="occ">{{ occupantCount(s.room_id) }}人</span>
        </div>
        <div class="ui-track">
          <div class="ui-fill" :style="{ width: `${s.cleanliness}%`, background: s.cleanliness < 45 ? '#ef4444' : '#10b981' }"></div>
        </div>
        <div class="room-foot">整洁 {{ Math.round(s.cleanliness) }}%</div>
      </button>
    </div>

    <div class="ui-sec-title"><BookOpen :size="13" /> QQ 共用号执笔审计</div>
    <div v-if="loadingAudit" class="ui-muted">正在加载审计记录...</div>
    <div v-else-if="!auditList.length" class="ui-muted">暂无 QQ 共用号外发审计记录。</div>
    <div v-for="a in auditList.slice(0, 12)" :key="a.id" class="ui-card">
      <div class="audit-head">
        <strong>{{ residentNameOf(a.author_resident_id) }}</strong>
        <span>{{ formatBeijingTime(a.created_at).text }}</span>
      </div>
      <div>{{ a.content_summary }}</div>
    </div>
  </div>
</template>

<style scoped>
.resident-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}
.res-card {
  min-width: 0;
  text-align: left;
  padding: 10px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid var(--border-subtle);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: transform 0.1s ease, border-color 0.15s ease;
}
.res-card:hover {
  border-color: var(--accent-teal);
  transform: translateY(-1px);
}
.res-card.disabled {
  opacity: 0.55;
}
.res-top {
  display: flex;
  align-items: center;
  gap: 8px;
}
.res-avatar {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  object-fit: cover;
  object-position: top center;
  border: 1px solid var(--border-subtle);
}
.res-avatar.hue-b {
  filter: saturate(0.85) brightness(0.97);
}
.res-meta {
  min-width: 0;
}
.res-name {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-main);
}
.res-loc {
  font-size: 11px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mini-bars {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  font-weight: 600;
  color: #334155;
}
.quota-line {
  font-size: 11px;
  color: var(--accent-teal);
  font-weight: 600;
}
.device-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid var(--border-subtle);
  font-size: 12.5px;
}
.dev-info {
  flex: 1;
  min-width: 0;
}
.dev-name {
  font-weight: 700;
}
.dev-sub {
  font-size: 11.5px;
  color: var(--text-muted);
}
.btn-xs {
  min-height: 28px;
  padding: 3px 8px;
  font-size: 11.5px;
}
.room-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.room-card {
  min-width: 0;
  text-align: left;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid var(--border-subtle);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.room-card:hover {
  border-color: var(--accent-teal);
}
.room-head {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
  font-weight: 700;
}
.occ {
  color: var(--accent-teal);
}
.room-foot {
  font-size: 11px;
  color: var(--text-muted);
}
.audit-head {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--text-muted);
  margin-bottom: 3px;
}
</style>
