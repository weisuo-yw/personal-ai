<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { BookOpen, Disc3, Headphones, Star, Trophy, Volume2, VolumeX } from 'lucide-vue-next';
import PublishModeBadge from '@/components/PublishModeBadge.vue';
import { formatClock } from '@/audio/music-logic';
import { qualityStars } from '@/scene/decor/poster-art';
import { elapsedAt, isFeedBlocked, levelProgress, MUSIC_ROOM_LABEL, MUSIC_ROOMS } from '@/stores/music-learning';
import { useMusicStore } from '@/stores/music';
import { useWorldStore } from '@/stores/world';
import { RESIDENT_META } from '@/utils/event-format';

/** Overview tab "音乐学习": what is playing, taste / learning levels, recent notes, feed status. */
const store = useWorldStore();
const music = useMusicStore();

const now = ref(Date.now());
let timer = 0;
onMounted(() => {
  timer = window.setInterval(() => {
    now.value = Date.now();
  }, 1000);
});
onUnmounted(() => window.clearInterval(timer));

const nameOf = (id: string, fallback = '') =>
  store.residents.find((r) => r.resident_id === id)?.name || RESIDENT_META[id as keyof typeof RESIDENT_META]?.name || fallback || id;

const rooms = computed(() =>
  MUSIC_ROOMS.map((room) => {
    const st = store.music?.rooms[room];
    const playing = !!st?.playing && !!st.track;
    const elapsed = st && playing ? elapsedAt(st, now.value) : 0;
    const dur = st?.track?.duration_ms ?? 0;
    return {
      room,
      label: MUSIC_ROOM_LABEL[room],
      st,
      playing,
      elapsed,
      dur,
      pct: dur > 0 ? Math.min(100, Math.round((elapsed / dur) * 100)) : 0,
      sounding: music.status.sounding.includes(room),
      failed: music.status.failed.includes(room),
    };
  }).filter((r) => r.st),
);

const taste = computed(() =>
  [...(store.music?.taste || [])].sort((a, b) => b.level - a.level || b.score - a.score).map((t) => ({
    ...t,
    progress: levelProgress(t.score, store.music?.taste_level_score),
  })),
);
const axisLabel = (key: string) => store.music?.axes.find((a) => a.key === key)?.label || key;

const learners = computed(() =>
  [...(store.learning?.residents || [])].sort((a, b) => b.level - a.level || b.xp - a.xp).map((r) => ({
    ...r,
    progress: levelProgress(r.xp, store.learning?.level_xp),
  })),
);
const cap = computed(() => store.learning?.note_daily_cap ?? 6);
const notes = computed(() => (store.learning?.recent_notes || []).slice(0, 8));
const plaque = computed(() => store.learning?.honor_plaque ?? null);

const feeds = computed(() => store.feedsStatus);
const platforms = computed(() => {
  const f = feeds.value;
  if (!f) return [];
  return (
    [
      ['douyin', '抖音', f.douyin],
      ['tieba', '贴吧', f.tieba],
    ] as const
  ).map(([key, label, p]) => ({ key, label, blocked: isFeedBlocked(p, now.value), until: p.blocked_until, last: p.last_load_at }));
});

function clockTime(ms: number | null): string {
  if (!ms) return '—';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const platformName = (p: string) => (p === 'douyin' ? '抖音' : p === 'tieba' ? '贴吧' : p);
const empty = computed(() => !store.music && !store.learning && !store.feedsStatus);
</script>

<template>
  <div class="ui-stack" data-testid="culture-tab">
    <div v-if="empty" class="ui-muted">后端还没有提供音乐 / 学习数据（需要新版后端的 music / learning 快照块）。</div>

    <!-- Now playing -->
    <template v-if="store.music">
      <div class="ui-sec-title">
        <Headphones :size="13" /> 正在播放
        <span class="ui-sec-extra ui-muted">曲库 {{ store.music.library.count }} 首</span>
      </div>

      <div v-if="!store.music.enabled" class="ui-card ui-muted">后端已关闭房间音乐。</div>
      <div v-for="r in rooms" :key="r.room" class="ui-card room-card" :data-room="r.room">
        <div class="ui-row head">
          <Disc3 :size="14" :class="{ spin: r.playing }" />
          <strong>{{ r.label }}</strong>
          <span v-if="r.playing && r.st?.mode === 'request'" class="ui-tag gold">点歌</span>
          <span v-if="r.playing" class="ui-tag" :class="r.sounding ? 'good' : 'info'">{{ r.sounding ? '已出声' : music.muted ? '已静音' : music.status.blocked ? '等待点击' : '未出声' }}</span>
          <span v-if="r.failed" class="ui-tag warn">曲目不可用</span>
        </div>
        <template v-if="r.playing && r.st?.track">
          <div class="song-title">{{ r.st.track.title }}</div>
          <div class="ui-muted">
            {{ r.st.track.artist || '未知艺人' }}<template v-if="r.st.track.album"> · {{ r.st.track.album }}</template>
            <span v-if="r.st.track.axis_label" class="ui-tag info axis">{{ r.st.track.axis_label }}</span>
          </div>
          <div class="ui-row progress">
            <span class="ui-num ui-muted">{{ formatClock(r.elapsed) }}</span>
            <div class="ui-track grow"><div class="ui-fill" :style="{ width: `${r.pct}%`, background: '#0f766e' }"></div></div>
            <span class="ui-num ui-muted">{{ formatClock(r.dur) }}</span>
          </div>
          <div class="ui-muted">
            <template v-if="r.st.picked_by">{{ nameOf(r.st.picked_by) }} {{ r.st.mode === 'request' ? '点的歌' : '选的歌' }}</template>
            <template v-if="r.st.listeners.length"> · 在听：{{ r.st.listeners.map((id) => nameOf(id)).join('、') }}</template>
            <template v-else> · 暂时没人在听</template>
            <template v-if="r.st.queue.length"> · 排队 {{ r.st.queue.length }} 首</template>
          </div>
        </template>
        <div v-else class="ui-muted">安静中，没有曲目在播。</div>
      </div>

      <!-- Audio controls -->
      <div class="ui-card ctrl">
        <div class="ui-row">
          <button type="button" class="ui-chip-btn" :class="{ active: !music.muted }" @click="music.toggleMuted()">
            <VolumeX v-if="music.muted" :size="13" />
            <Volume2 v-else :size="13" />
            {{ music.muted ? '已静音' : '声音开' }}
          </button>
          <input
            class="vol"
            type="range"
            min="0"
            max="100"
            step="1"
            aria-label="音量"
            :value="Math.round(music.volume * 100)"
            @input="music.setVolume(Number(($event.target as HTMLInputElement).value) / 100)"
          />
          <span class="ui-num ui-muted vol-num">{{ Math.round(music.volume * 100) }}</span>
        </div>
        <div class="ui-row wrap">
          <button
            v-for="room in MUSIC_ROOMS"
            :key="room"
            type="button"
            class="ui-chip-btn"
            :class="{ active: music.roomOn[room] }"
            @click="music.toggleRoom(room)"
          >
            听{{ MUSIC_ROOM_LABEL[room] }}
          </button>
        </div>
        <div v-if="!music.allowed" class="ui-muted">
          {{ store.connectionMode === 'mock' ? 'Mock 模式没有真实音频，只展示数据。' : store.dataSource !== 'live' ? '当前是离线缓存画面，连上后端后才会出声。' : '当前模式不播放声音。' }}
        </div>
        <div v-else-if="music.status.blocked" class="ui-muted warn-line">浏览器拦截了自动播放：在页面上点一下就会出声。</div>
      </div>

      <!-- Taste -->
      <template v-if="taste.length">
        <div class="ui-sec-title"><Disc3 :size="13" /> 音乐品味</div>
        <div v-for="t in taste" :key="t.resident_id" class="ui-card row-card">
          <div class="ui-row">
            <strong>{{ nameOf(t.resident_id, t.name) }}</strong>
            <span class="ui-tag gold">Lv.{{ t.level }}</span>
            <span class="ui-muted ui-sec-extra">今日听了 {{ t.listens_today }} 首</span>
          </div>
          <div v-if="t.progress" class="ui-row">
            <div class="ui-track grow"><div class="ui-fill" :style="{ width: `${t.progress.pct}%`, background: '#b45309' }"></div></div>
            <span class="ui-num ui-muted">{{ t.progress.maxed ? '满级' : `${Math.round(t.score)}/${t.progress.next}` }}</span>
          </div>
          <div v-if="t.top_axes.length" class="ui-row wrap">
            <span v-for="a in t.top_axes" :key="a" class="ui-tag">{{ axisLabel(a) }}</span>
          </div>
        </div>
      </template>
    </template>

    <!-- Learning -->
    <template v-if="store.learning">
      <div class="ui-sec-title"><BookOpen :size="13" /> 学习等级 <span class="ui-sec-extra ui-muted">每日最多 {{ cap }} 篇笔记</span></div>
      <div v-for="r in learners" :key="r.resident_id" class="ui-card row-card">
        <div class="ui-row">
          <strong>{{ nameOf(r.resident_id, r.name) }}</strong>
          <span class="ui-tag good">Lv.{{ r.level }}</span>
          <span v-if="r.streak > 1" class="ui-tag warn">连续 {{ r.streak }} 天</span>
          <span class="ui-muted ui-sec-extra ui-num">今日 {{ r.notes_today }}/{{ cap }} 篇 · +{{ r.xp_today }} XP</span>
        </div>
        <div v-if="r.progress" class="ui-row">
          <div class="ui-track grow"><div class="ui-fill" :style="{ width: `${r.progress.pct}%`, background: '#0f766e' }"></div></div>
          <span class="ui-num ui-muted">{{ r.progress.maxed ? '满级' : `${Math.round(r.xp)}/${r.progress.next} XP` }}</span>
        </div>
        <div v-else class="ui-muted ui-num">{{ r.xp }} XP · 共 {{ r.notes_total }} 篇</div>
      </div>

      <div v-if="plaque" class="ui-card plaque" data-testid="honor-plaque">
        <div class="ui-row"><Trophy :size="14" /> <strong>{{ plaque.title }}</strong></div>
        <div class="plaque-name">{{ nameOf(plaque.winner_id, plaque.winner_name) }}</div>
        <div class="ui-muted ui-num">笔记 {{ plaque.notes }} 篇 · 积分 {{ Math.round(plaque.score * 10) / 10 }}<template v-if="plaque.week"> · {{ plaque.week }}</template></div>
      </div>

      <div class="ui-sec-title"><Star :size="13" /> 最近笔记</div>
      <div v-if="!notes.length" class="ui-muted">还没有人发布学习笔记。</div>
      <div v-for="n in notes" :key="n.note_id" class="ui-card note-card">
        <div class="ui-row">
          <strong class="note-title">{{ n.title || '（无题）' }}</strong>
          <span v-if="qualityStars(n.quality)" class="stars" :title="`质量 ${n.quality}`">{{ '★'.repeat(qualityStars(n.quality)) }}</span>
        </div>
        <div v-if="n.body" class="note-body">{{ n.body }}</div>
        <div class="ui-muted note-meta">
          {{ nameOf(n.resident_id) }}<template v-if="n.platform"> · {{ platformName(n.platform) }}</template><template v-if="n.topic"> · #{{ n.topic }}</template>
          <template v-if="n.xp"> · +{{ n.xp }} XP</template><template v-if="n.reactions"> · ♥ {{ n.reactions }}</template>
          <template v-if="n.decor_id !== null"> · 已贴上书房墙</template>
        </div>
      </div>
    </template>

    <!-- Feeds -->
    <template v-if="feeds">
      <div class="ui-sec-title">信息流</div>
      <div class="ui-card feeds">
        <PublishModeBadge v-if="!store.isViewer" />
        <div class="ui-row wrap">
          <span class="ui-tag" :class="feeds.enabled ? 'good' : ''">{{ feeds.enabled ? '已开启' : '未开启' }}</span>
          <span class="ui-tag" :class="feeds.browser_available ? 'good' : 'warn'">{{ feeds.browser_available ? '浏览器可用' : '浏览器不可用' }}</span>
          <span class="ui-tag" :class="feeds.publish_enabled ? 'info' : ''">{{ feeds.publish_enabled ? '可发布' : '只读' }}</span>
          <span class="ui-muted ui-sec-extra ui-num">今日加载 {{ feeds.loads_today }}/{{ feeds.daily_cap }}</span>
        </div>
        <div v-for="p in platforms" :key="p.key" class="ui-row plat">
          <span>{{ p.label }}</span>
          <span class="ui-tag" :class="p.blocked ? 'bad' : 'good'">{{ p.blocked ? `受限至 ${clockTime(p.until)}` : '正常' }}</span>
          <span class="ui-muted ui-sec-extra">上次加载 {{ clockTime(p.last) }}</span>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.head {
  margin-bottom: 2px;
}

.song-title {
  font-size: 14px;
  font-weight: 700;
  margin: 2px 0;
}

.axis {
  margin-left: 6px;
}

.progress {
  margin: 5px 0 3px;
}

.grow {
  flex: 1;
}

.wrap {
  flex-wrap: wrap;
}

.row-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.vol {
  flex: 1;
  accent-color: var(--accent-teal);
}

.vol-num {
  width: 26px;
  text-align: right;
}

.ctrl {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.warn-line {
  color: #b45309;
}

.spin {
  animation: culture-spin 3.2s linear infinite;
  color: var(--accent-teal);
}

@keyframes culture-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}

.plaque {
  background: #fef9e7;
  border-color: #f4d98a;
}

.plaque-name {
  font-size: 16px;
  font-weight: 800;
  color: #7c4a03;
  margin: 3px 0;
}

.note-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.note-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.stars {
  color: #d97706;
  font-size: 11px;
  letter-spacing: 1px;
}

.note-body {
  color: var(--text-main);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  white-space: pre-line;
}

.note-meta {
  font-size: 11.5px;
}

.feeds {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.plat {
  font-size: 12px;
}
</style>
