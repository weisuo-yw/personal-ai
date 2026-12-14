<script setup lang="ts">
import { ShieldAlert, Unlock, X } from 'lucide-vue-next';
import { useWorldStore } from '@/stores/world';

const store = useWorldStore();
const nameOf = (id: string | null) =>
  id ? store.residents.find((r) => r.resident_id === id)?.name || id : '空闲';
</script>

<template>
  <div v-if="store.showContractsModal" class="modal-backdrop" @click.self="store.showContractsModal = false">
    <div class="modal-panel glass-card">
      <div class="drawer-header">
        <div class="title">客厅白板 · 设备锁、公约与契约墙</div>
        <button class="btn btn-icon" @click="store.showContractsModal = false">
          <X :size="16" />
        </button>
      </div>

      <div class="drawer-body stack">
        <div class="sec">公用设备调度</div>
        <div v-for="dev in store.devices" :key="dev.device_id" class="row-card">
          <div>
            <div class="bold">{{ dev.name }}</div>
            <div class="sub">
              当前持机：{{ nameOf(dev.holder_id) }} · 排队：
              {{ dev.queue_ids.length ? dev.queue_ids.map(nameOf).join(' → ') : '无' }}
            </div>
          </div>
          <button
            v-if="dev.holder_id && !store.isViewer"
            class="btn btn-danger"
            @click="store.releaseDevice(dev.device_id)"
          >
            <Unlock :size="14" /> 强制释放
          </button>
        </div>

        <div class="sec">合租屋公约</div>
        <div v-for="r in store.houseRules" :key="r.id" class="row-card">
          <div>
            <div>{{ r.title }}</div>
            <div class="sub">起草人：{{ nameOf(r.created_by) }}</div>
          </div>
        </div>

        <div class="sec">条件交换与欠条契约</div>
        <div v-for="c in store.contracts" :key="c.id" class="row-card">
          <div>
            <div class="bold">{{ nameOf(c.from_id) }} → {{ nameOf(c.to_id) }}</div>
            <div>{{ c.description }}</div>
          </div>
          <span class="tag">{{ c.status === 'active' ? '生效中' : c.status }}</span>
        </div>

        <div class="hint">
          <ShieldAlert :size="14" /> 提示：点击 3D 客厅里的白板即可随时打开本面板。
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.title {
  font-size: 15px;
  font-weight: 700;
}
.stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sec {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-muted);
  margin-top: 4px;
}
.row-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.8);
  border: 1px solid var(--border-subtle);
  font-size: 13px;
}
.bold {
  font-weight: 700;
}
.sub {
  font-size: 12px;
  color: var(--text-muted);
}
.tag {
  font-size: 12px;
  font-weight: 700;
  color: var(--accent-teal);
}
.hint {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-muted);
}
</style>
