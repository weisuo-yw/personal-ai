<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Eye } from 'lucide-vue-next';
import BlindboxModal from '@/components/BlindboxModal.vue';
import BottomRightControls from '@/components/BottomRightControls.vue';
import ContractsModal from '@/components/ContractsModal.vue';
import DeepObserveBar from '@/components/DeepObserveBar.vue';
import DecorHoverTip from '@/components/DecorHoverTip.vue';
import DecorSlotModal from '@/components/DecorSlotModal.vue';
import QqGroupWindow from '@/components/QqGroupWindow.vue';
import DraftApprovalDrawer from '@/components/DraftApprovalDrawer.vue';
import MockDirectorPanel from '@/components/MockDirectorPanel.vue';
import OverviewDrawer from '@/components/OverviewDrawer.vue';
import ResidentDrawer from '@/components/ResidentDrawer.vue';
import RoomDrawer from '@/components/RoomDrawer.vue';
import SpeechBubbleOverlay from '@/components/SpeechBubbleOverlay.vue';
import TokenGateModal from '@/components/TokenGateModal.vue';
import TopStatusBar from '@/components/TopStatusBar.vue';
import TownOverlay from '@/components/TownOverlay.vue';
import WallpaperHud from '@/components/WallpaperHud.vue';
import type { ResidentId } from '@/api/types';
import { TerrariumSceneEngine, type BubbleProjection, type NpcProjection, type TownHoverInfo } from '@/scene/engine';
import { useMusicStore } from '@/stores/music';
import { useWorldStore } from '@/stores/world';
import {
  DEFAULT_WALLPAPER_SETTINGS,
  installWallpaperBridge,
  type WallpaperSettings,
} from '@/wallpaper/bridge';

const store = useWorldStore();
const music = useMusicStore();
const isAdmin = computed(() => store.appMode === 'admin');
const isDesk = computed(() => store.appMode === 'desk');
const isWallpaper = computed(() => store.appMode === 'wallpaper');
const wpSettings = ref<WallpaperSettings>({ ...DEFAULT_WALLPAPER_SETTINGS });
const hud = ref<InstanceType<typeof WallpaperHud> | null>(null);
let disposeBridge: (() => void) | null = null;

/** WE properties -> engine framing / budget, and (session-only) backend connection */
function applyWallpaperSettings(s: WallpaperSettings, changed: Array<keyof WallpaperSettings>) {
  wpSettings.value = s;
  engine?.setViewSettings({
    camOffsetX: s.camOffsetX,
    camOffsetY: s.camOffsetY,
    parallaxDeg: s.parallaxDeg,
    fpsCap: s.fpsCap,
    renderScale: s.renderScale,
    audioReactive: s.audioReactive,
    defaultView: s.defaultView,
    directorAutoCam: s.directorAutoCam,
  });
  music.setWallpaperAudioEnabled(s.enableAudio);
  if (changed.includes('defaultView') || store.activeViewLevel !== (s.defaultView === 'L0_HUB' ? 'L0_HUB' : 'L1_VENUE')) {
    if (s.defaultView === 'L0_HUB') {
      store.activeViewLevel = 'L0_HUB';
    } else {
      store.activeViewLevel = 'L1_VENUE';
      store.activeVenueId = s.defaultView;
    }
  }
  const connChanged = changed.includes('serverUrl') || changed.includes('accessToken');
  if (connChanged && s.serverUrl && s.accessToken) {
    store.configureConnection(
      { mode: 'direct', baseUrl: s.serverUrl, token: s.accessToken, perfProfile: store.perfProfile },
      { persist: false },
    );
  }
}
const canvasHost = ref<HTMLElement | null>(null);
const bubbleProjections = ref<BubbleProjection[]>([]);
const townHover = ref<TownHoverInfo | null>(null);
const npcProjections = ref<NpcProjection[]>([]);
let engine: TerrariumSceneEngine | null = null;

function onKeyDown(e: KeyboardEvent) {
  if (isWallpaper.value) return;
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
    return;
  }
  if (e.key === 'Escape') {
    if (store.selectedDecorId) {
      store.selectedDecorId = null;
    } else if (store.selectedVenueDrawer) {
      store.selectedVenueDrawer = null;
    } else if (store.activeViewLevel !== 'L0_HUB') {
      store.enterTownHub();
    }
  } else if (e.key === 'h' || e.key === 'H') {
    store.pureMode = !store.pureMode;
  } else if (e.key === 'o' || e.key === 'O') {
    store.openDrawer(store.showOverviewDrawer ? null : 'overview');
  } else if (e.key === 'r' || e.key === 'R') {
    engine?.resetCamera();
  }
}

onMounted(() => {
  store.startRuntime();
  music.start();
  if (canvasHost.value) {
    engine = new TerrariumSceneEngine(
      canvasHost.value,
      store,
      (proj) => {
        bubbleProjections.value = proj;
      },
      {
        mode: store.appMode,
        onResidentTap: (id: ResidentId, x: number, y: number) => hud.value?.showRoast(id, x, y),
        onTownHover: (h) => {
          townHover.value = h;
        },
        onNpcProjections: (p) => {
          npcProjections.value = p;
        },
      },
    );
    store.registerSceneCapturer(() => engine?.captureSceneJpeg() ?? null);
  }
  if (isWallpaper.value) {
    disposeBridge = installWallpaperBridge({
      onSettings: applyWallpaperSettings,
      onPaused: (paused) => engine?.setPaused(paused),
      onAudio: (level) => engine?.setAudioLevel(level),
    });
  }
  window.addEventListener('keydown', onKeyDown);
});

// QQ group-mate view: frame the living room where the shared phone lives
watch(
  () => store.viewMode,
  (mode) => {
    if (mode === 'qq') engine?.flyToRoom('living_room');
    else engine?.resetCamera();
  },
);

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown);
  disposeBridge?.();
  music.stop();
  store.registerSceneCapturer(null);
  engine?.dispose();
  store.stopRuntime();
});
</script>

<template>
  <main class="viewport-root" :class="{ 'is-wallpaper': isWallpaper }">
    <div ref="canvasHost" class="canvas-host"></div>

    <SpeechBubbleOverlay
      :projections="bubbleProjections"
      :duration-ms="isWallpaper ? wpSettings.bubbleSec * 1000 : undefined"
    />

    <!-- Wallpaper Engine: no panels, just a vignette, a tiny status capsule and tap cards -->
    <WallpaperHud
      v-if="isWallpaper"
      ref="hud"
      :vignette="wpSettings.leftVignette"
      :admin-url="wpSettings.adminUrl"
    />

    <template v-else-if="!store.pureMode && isAdmin">
      <TopStatusBar />
      <TownOverlay :hover="townHover" :npc-projections="npcProjections" />
      <OverviewDrawer />
      <ResidentDrawer />
      <RoomDrawer />
      <DraftApprovalDrawer v-if="!store.isViewer" />
      <ContractsModal />
      <TokenGateModal v-if="!store.isViewer" />
      <MockDirectorPanel v-if="!store.isViewer" />
      <QqGroupWindow v-if="store.viewMode === 'qq'" />
      <DeepObserveBar />
      <BottomRightControls />
      <BlindboxModal v-if="!store.isViewer" />
      <DecorSlotModal v-if="!store.isViewer" />
      <DecorHoverTip />
    </template>

    <!-- Desk companion: slim bar + draft badge; drawers only when asked for -->
    <template v-else-if="!store.pureMode && isDesk">
      <TopStatusBar />
      <TownOverlay :hover="townHover" :npc-projections="npcProjections" />
      <ResidentDrawer />
      <DraftApprovalDrawer v-if="!store.isViewer" />
      <TokenGateModal v-if="!store.isViewer" />
    </template>

    <button
      v-else
      class="btn glass-pill pure-exit-fab"
      title="退出纯净模式 (H)"
      @click="store.pureMode = false"
    >
      <Eye :size="15" /> 显示 HUD (H)
    </button>
  </main>
</template>
