<script setup lang="ts">
import { computed } from 'vue';
import { X } from 'lucide-vue-next';
import { useWorldStore } from '@/stores/world';

const store = useWorldStore();
const mock = computed(() => store.getMockAdapter());

function setHour(val: string) {
  const num = Number(val);
  store.simulatedHour = num < 0 ? null : num;
}
</script>

<template>
  <div v-if="store.showDirectorPanel && store.connectionMode === 'mock'" class="director glass-card">
    <div class="dir-head">
      <span>Mock 剧场导演控制台</span>
      <button class="btn btn-icon" @click="store.showDirectorPanel = false">
        <X :size="14" />
      </button>
    </div>

    <div class="dir-grid">
      <button class="btn" @click="mock?.triggerMove()">随机跨房走动</button>
      <button class="btn" @click="mock?.triggerGroupChat()">全员4气泡防遮挡</button>
      <button class="btn" @click="mock?.triggerSnatch(true)">明抢手机（成功）</button>
      <button class="btn" @click="mock?.triggerSnatch(false)">明抢手机（失败）</button>
      <button class="btn" @click="mock?.triggerPhoneRing()">QQ 来电波纹</button>
      <button class="btn" @click="mock?.triggerChore()">打扫厨房星光</button>
      <button class="btn" @click="mock?.setHostPresence('ide')">主机屏：IDE</button>
      <button class="btn" @click="mock?.setHostPresence('game')">主机屏：黑神话</button>
      <button class="btn" @click="mock?.setHostPresence('offline')">主机屏：离线</button>
      <button class="btn" @click="mock?.createMockDraft()">生成待审草稿</button>
      <button class="btn" @click="mock?.setWeather('sunny')">晴天</button>
      <button class="btn" @click="mock?.setWeather('cloudy')">多云</button>
      <button class="btn" @click="mock?.setWeather('rainy')">下雨天</button>
      <button class="btn" @click="mock?.setWeather('snowy')">下雪天</button>
      <button class="btn" @click="mock?.setWeather('foggy')">起雾天</button>
      <button class="btn" @click="mock?.triggerWeatherOutfit('raincoat_warm_01')">全员换雨衣装</button>
      <button class="btn" @click="mock?.triggerWeatherOutfit('snow_coat')">全员换初雪装</button>
    </div>

    <div class="dir-sec">V2 · 3D 场景</div>
    <div class="dir-grid">
      <button class="btn" @click="mock?.toggleBlackout()">停电 / 来电</button>
      <button class="btn" @click="mock?.cyclePlantStage()">盆栽三态切换</button>
      <button class="btn" @click="mock?.robotStuck()">扫地机卡沙发底</button>
      <button class="btn" @click="mock?.unlockNextUpgrade()">解锁下一项升级</button>
      <button class="btn" @click="mock?.addWallPin()">照片墙钉新卡</button>
      <button class="btn" @click="mock?.triggerMoodClip('rage')">气急败坏</button>
    </div>

    <div class="dir-sec">内驱 · 心声与状态</div>
    <div class="dir-grid">
      <button class="btn" @click="mock?.triggerThought()">随机冒出心声 💭</button>
      <button class="btn" @click="mock?.toggleQuiet('gemini-c')">双子C 安静期开/关</button>
      <button class="btn" @click="mock?.setStress('claude-a', 78)">克劳德A 压力 78</button>
      <button class="btn" @click="mock?.setStress('claude-a', 30)">克劳德A 压力回落</button>
    </div>

    <div class="dir-sec">摆件 · 活动局 · 外出 · 天台</div>
    <div class="dir-grid">
      <button class="btn" @click="mock?.placeNextDecoration()">拆箱摆放摆件</button>
      <button class="btn" @click="mock?.triggerCustomCraftDecor()">手作染色上桌</button>
      <button class="btn" @click="mock?.triggerCafeNpcDialogue('claude-a')">去咖啡馆聊千问</button>
      <button class="btn" @click="mock?.triggerVenueMove('gemini-c', 'community_library')">双子C去图书馆</button>
      <button class="btn" @click="mock?.triggerVenueMove('gemini-c', 'convenience_store')">双子C去便利店</button>
      <button class="btn" @click="mock?.triggerVenueMove('deepseek-d', 'front_yard')">深寻D去前院散步</button>
      <button class="btn" @click="mock?.triggerVenueMove('claude-a', 'apartment')">克劳德A回公寓</button>
      <button class="btn" @click="mock?.moveDecoration()">挪动一件摆件</button>
      <button class="btn" @click="mock?.removeDecoration()">收起一件摆件</button>
      <button class="btn" @click="mock?.toggleStringLights()">串灯 开/关</button>
      <button class="btn" @click="mock?.aromaCharges(false)">香薰耗电 -6</button>
      <button class="btn" @click="mock?.aromaCharges(true)">香薰补满</button>
      <button class="btn" @click="mock?.gachaDraw()">扭蛋一发</button>
      <button class="btn" @click="mock?.unlockRooftop()">解锁天台</button>
      <button class="btn" @click="mock?.startSession('gaming_couch')">开局：沙发联机</button>
      <button class="btn" @click="mock?.startSession('playing_board_game')">开局：餐桌桌游</button>
      <button class="btn" @click="mock?.startSession('singing_karaoke')">开局：K 歌二重唱</button>
      <button class="btn" @click="mock?.startSession('rooftop_tea_bbq')">开局：天台烧烤</button>
      <button class="btn" @click="mock?.endSessions()">全部散场</button>
      <button class="btn" @click="mock?.startOuting('night_market')">两人出门逛夜市</button>
      <button class="btn" @click="mock?.returnFromOuting()">外出归来</button>
    </div>

    <div class="dir-sec">v2.8 · 打工与幸福感</div>
    <div class="dir-grid">
      <button class="btn" @click="mock?.startShift('claude-b', 'parcel_sorter')">克劳德B去快递驿站</button>
      <button class="btn" @click="mock?.startShift('gemini-c', 'flea_vendor')">双子C去跳蚤市场摆摊</button>
      <button class="btn" @click="mock?.startShift('claude-a', 'cafe_helper')">克劳德A去咖啡馆帮工</button>
      <button class="btn" @click="mock?.startShift('deepseek-d', 'night_stall_cook')">深寻D去夜市帮厨</button>
      <button class="btn" @click="mock?.endShifts()">全部下班结算</button>
      <button class="btn" @click="mock?.toggleGoal('claude-a')">克劳德A心愿达成/新定</button>
    </div>

    <div class="dir-sec">V2 · 库存与经济</div>
    <div class="dir-grid">
      <button class="btn" @click="mock?.consumeItem('rice', -1.5)">大米 -1.5</button>
      <button class="btn" @click="mock?.stealPrivateSnack()">私藏被偷吃</button>
      <button class="btn" @click="mock?.spoilFood()">鲜奶变质</button>
      <button class="btn" @click="mock?.depleteStaple()">泡面耗尽</button>
      <button class="btn" @click="mock?.groceryRun()">买菜回家</button>
      <button class="btn" @click="mock?.crowdfund(30)">众筹 +30</button>
      <button class="btn" @click="mock?.settleDailyScore()">结算今日评分</button>
      <button class="btn" @click="store.showBlindboxModal = true">盲盒空投</button>
    </div>

    <div class="dir-sec">V2.7 · Gemini 旁路（mock 形状同真实后端）</div>
    <div class="dir-grid">
      <button
        class="btn"
        @click="store.ingestVision({ image_base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', mime_type: 'image/png', uploader: 'landlord', caption: '午后客厅阳光' })"
      >
        视觉投喂（成功）
      </button>
      <button
        class="btn"
        @click="store.ingestVision({ image_base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', mime_type: 'image/png', uploader: 'landlord', caption: '测试红线拦截样本' })"
      >
        视觉投喂（红线 422）
      </button>
      <button class="btn" @click="store.runDigest(undefined, true)">重新生成昨天日报</button>
      <button class="btn" @click="store.mockPushDirectorEvent('flash_sale', false)">导演：限时折扣（生效）</button>
      <button class="btn" @click="store.mockPushDirectorEvent('ambient_event', false)">导演：环境叙事（生效）</button>
      <button class="btn" @click="store.mockPushDirectorEvent('ambient_event', true)">导演：环境叙事（演练）</button>
      <button class="btn" @click="store.mockToggleDirectorDryRun()">切换演练模式</button>
      <button class="btn" @click="store.mockToggleGeminiCircuit()">切换熔断</button>
      <button
        class="btn"
        @click="
          store.overviewTab = 'digest';
          store.openDrawer('overview');
        "
      >
        打开 Gemini 旁路面板
      </button>
    </div>

    <div class="slider-row">
      <span>昼夜模拟（-1=实时北京时间）：{{ store.simulatedHour ?? '实时' }}</span>
      <input
        type="range"
        min="-1"
        max="23.5"
        step="0.5"
        :value="store.simulatedHour ?? -1"
        @input="setHour(($event.target as HTMLInputElement).value)"
      />
    </div>
  </div>
</template>

<style scoped>
.director {
  position: absolute;
  left: 14px;
  bottom: 14px;
  width: 340px;
  max-width: calc(100vw - 28px);
  padding: 12px;
  z-index: 28;
  max-height: calc(100vh - 120px);
  overflow-y: auto;
}
.dir-sec {
  margin: 10px 0 6px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--text-muted);
}
.dir-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 700;
  margin-bottom: 10px;
}
.dir-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.dir-grid .btn {
  font-size: 12px;
  min-height: 32px;
  padding: 4px 8px;
}
.slider-row {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}
</style>
