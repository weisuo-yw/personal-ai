<script setup lang="ts">
import { ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import { getLive2DManager } from '@/live2d/manager';
import { loadLive2DPrefs, saveLive2DPrefs } from '@/live2d/prefs';
import type { AvatarMode, Live2DQuality } from '@/live2d/types';
import { useWorldStore, type ConnectionMode, type FpsCap, type PerfProfile, type PixelRatioCap } from '@/stores/world';

const store = useWorldStore();
const mode = ref<ConnectionMode>(store.connectionMode);
const baseUrl = ref(store.serverUrl);
const token = ref(store.token);
const perfProfile = ref<PerfProfile>(store.perfProfile);
const fpsCap = ref<FpsCap>(store.fpsCap);
const pixelRatioCap = ref<PixelRatioCap>(store.pixelRatioCap);
const weatherCity = ref<string>(store.worldWeather.city || 'Hangzhou');
const weatherLat = ref<string>('');
const weatherLon = ref<string>('');
const weatherMode = ref<'auto' | 'manual'>('auto');
const weatherDirty = ref(false);
const live2dAvatarMode = ref<AvatarMode>('billboard');
const live2dQuality = ref<Live2DQuality>('standard');
const live2dStatic = ref<boolean>(false);

function syncLive2DFromStorage() {
  const storage = typeof localStorage !== 'undefined' ? localStorage : null;
  const search = typeof window !== 'undefined' ? window.location.search : '';
  const p = loadLive2DPrefs(storage, search);
  live2dAvatarMode.value = p.avatarMode;
  live2dQuality.value = p.quality;
  live2dStatic.value = p.staticMode;
}

watch(
  () => store.showTokenModal,
  (open) => {
    if (open) {
      mode.value = store.connectionMode;
      baseUrl.value = store.serverUrl;
      token.value = store.token;
      perfProfile.value = store.perfProfile;
      fpsCap.value = store.fpsCap;
      pixelRatioCap.value = store.pixelRatioCap;
      weatherCity.value = store.worldWeather.city || 'Hangzhou';
      weatherLat.value = '';
      weatherLon.value = '';
      weatherDirty.value = false;
      syncLive2DFromStorage();
    }
  },
);

async function applyWeatherNow() {
  const city = weatherCity.value.trim();
  if (!city) return;
  const lat = weatherLat.value.trim() ? Number(weatherLat.value) : null;
  const lon = weatherLon.value.trim() ? Number(weatherLon.value) : null;
  const res = await store.updateWeatherSettings({
    city,
    lat: lat !== null && Number.isFinite(lat) ? lat : null,
    lon: lon !== null && Number.isFinite(lon) ? lon : null,
    mode: weatherMode.value,
  });
  store.showToast(res.message);
  if (res.ok) weatherDirty.value = false;
}

async function save() {
  store.configureConnection({
    mode: mode.value,
    baseUrl: baseUrl.value.trim(),
    token: token.value.trim(),
    perfProfile: perfProfile.value,
    fpsCap: fpsCap.value,
    pixelRatioCap: pixelRatioCap.value,
  });
  const nextPrefs = {
    avatarMode: live2dAvatarMode.value,
    quality: live2dQuality.value,
    staticMode: live2dStatic.value,
  };
  saveLive2DPrefs(typeof localStorage !== 'undefined' ? localStorage : null, nextPrefs);
  getLive2DManager().setPolicy(nextPrefs);

  const cityChanged = weatherCity.value.trim() && weatherCity.value.trim() !== store.worldWeather.city;
  if (weatherDirty.value || cityChanged) {
    void applyWeatherNow();
  }
  store.showTokenModal = false;
}
</script>

<template>
  <div v-if="store.showTokenModal" class="modal-backdrop" @click.self="store.showTokenModal = false">
    <div class="modal-panel glass-card">
      <div class="drawer-header">
        <div class="title">连接模式、鉴权与显卡性能档位</div>
        <button class="btn btn-icon" @click="store.showTokenModal = false">
          <X :size="16" />
        </button>
      </div>

      <div class="drawer-body form">
        <label class="field">
          <span>数据源模式</span>
          <select v-model="mode" class="input">
            <option value="mock">Mock 本地独立模拟（无需连笔记本）</option>
            <option value="direct">直连后端 (http://localhost:3456)</option>
            <option value="proxy">通过本机 Vite 同源代理 (/api & /ws)</option>
          </select>
        </label>

        <label v-if="mode === 'direct'" class="field">
          <span>后端 Base URL</span>
          <input v-model="baseUrl" class="input" placeholder="http://localhost:3456" />
        </label>

        <label v-if="mode !== 'mock'" class="field">
          <span>X-Terrarium-Token</span>
          <input v-model="token" type="password" class="input" placeholder="输入后端鉴权 Token" />
        </label>

        <label class="field">
          <span>RTX 4080 帧率预算档位</span>
          <select v-model="perfProfile" class="input">
            <option value="standard">标准（交互流畅 / 闲置 30fps / 后台暂停）</option>
            <option value="gaming">游戏共存（交互 ≤45fps / 闲置 24fps / 后台零占用）</option>
            <option value="eco">桌搭省电（恒定 15fps / DPR 1.0）</option>
          </select>
        </label>

        <label class="field">
          <span>帧率上限</span>
          <select v-model.number="fpsCap" class="input">
            <option :value="30">锁 30 FPS（省电，闲置也是 30）</option>
            <option :value="60">60 FPS（交互 60 / 闲置 30）</option>
            <option :value="120">120 FPS（高刷屏，闲置不降帧）</option>
            <option :value="144">144 FPS（高刷屏，闲置不降帧）</option>
            <option :value="0">跟随显示器刷新率（默认，不限帧，垂直同步）</option>
          </select>
        </label>

        <label class="field">
          <span>渲染清晰度（像素比上限）</span>
          <select v-model.number="pixelRatioCap" class="input">
            <option :value="1">1.0（最快，高分屏略糊）</option>
            <option :value="1.25">1.25</option>
            <option :value="1.5">1.5（默认，清晰与帧率平衡）</option>
            <option :value="2">2.0（最清晰，4K 屏更吃显卡）</option>
          </select>
        </label>

        <label class="field">
          <span>小镇实时天气城市（P0 / P3）</span>
          <div style="display:grid;grid-template-columns:1fr 96px auto;gap:8px">
            <input v-model="weatherCity" class="input" placeholder="如：Hangzhou / London" @input="weatherDirty = true" />
            <select v-model="weatherMode" class="input" aria-label="天气模式" @change="weatherDirty = true">
              <option value="auto">自动</option>
              <option value="manual">手动</option>
            </select>
            <button type="button" class="btn" @click="applyWeatherNow">立即更新</button>
          </div>
        </label>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <label class="field">
            <span>纬度（可选）</span>
            <input v-model="weatherLat" class="input" placeholder="30.27" @input="weatherDirty = true" />
          </label>
          <label class="field">
            <span>经度（可选）</span>
            <input v-model="weatherLon" class="input" placeholder="120.15" @input="weatherDirty = true" />
          </label>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <label class="field">
            <span>3D 角色形态（Live2D 就绪时生效）</span>
            <select v-model="live2dAvatarMode" class="input">
              <option value="billboard">2D 纸片立牌（默认）</option>
              <option value="live2d_chibi">Live2D Q 版动态渲染</option>
            </select>
          </label>
          <label class="field">
            <span>Live2D 渲染质量</span>
            <select v-model="live2dQuality" class="input">
              <option value="standard">标准（默认）</option>
              <option value="high">高清（512px）</option>
              <option value="eco">省电（384px / 壁纸降档）</option>
            </select>
          </label>
        </div>

        <label class="check-row">
          <input v-model="live2dStatic" type="checkbox" />
          <span>纯静态省电模式（始终使用静态 WebP 立绘与纸片立牌）</span>
        </label>

        <div class="actions">
          <button class="btn" @click="store.showTokenModal = false">取消</button>
          <button class="btn btn-primary" @click="save">保存并应用</button>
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
.form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
}
.input {
  padding: 9px 11px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: #ffffff;
  font-size: 13px;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}
.check-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--text-muted);
  cursor: pointer;
}
</style>
