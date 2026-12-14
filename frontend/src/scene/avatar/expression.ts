import type { ActionClipName, FaceType, PoseType, ResidentState, RoomId, WeatherType } from '@/api/types';
import { activityClip } from '../activities';

export interface TransientMoodEvent {
  kind:
    | 'snatch_won'
    | 'snatch_lost'
    | 'snatch_failed'
    | 'qq_sent'
    | 'chore'
    | 'speak'
    /** caught raiding someone's private fridge stash -> shamed clip */
    | 'caught_stealing'
    /** lost a game / failed snatch spiral -> rage clip */
    | 'rage'
    /** tapped in the scene -> shy / startled reaction */
    | 'clicked'
    /** waking up: stretch in place before leaving the bed */
    | 'stretch'
    /** wallet jumped up (tip, crowdfund refund, payday) */
    | 'rich'
    /** wallet ran dry / bad news */
    | 'sigh';
  triggeredAt: number;
}

/** How long a transient drives the action clip (ms); the face override lasts up to 8s. */
export const TRANSIENT_CLIP_MS: Record<TransientMoodEvent['kind'], number> = {
  snatch_won: 5000,
  snatch_lost: 5000,
  snatch_failed: 5000,
  qq_sent: 5000,
  chore: 5000,
  speak: 5000,
  caught_stealing: 5000,
  rage: 5000,
  clicked: 1500,
  stretch: 1200,
  rich: 4000,
  sigh: 4000,
};

/**
 * Wind-up clips with a beginning: entering one rewinds to frame 0 so the gesture reads from the start.
 * Everything else is a seamless loop that keeps its running phase.
 */
export const ONE_SHOT_CLIPS: ReadonlySet<ActionClipName> = new Set<ActionClipName>([
  'clicked',
  'panic',
  'shamed',
  'rage',
  'speak',
  'stretch',
  'smug',
]);

export function isOneShotClip(clip: ActionClipName): boolean {
  return ONE_SHOT_CLIPS.has(clip);
}

/** Jelly blend played on every clip switch: scale starts at [1.06, 0.94] and settles to [1, 1]. */
export const CLIP_TRANSITION_SEC = 0.11;
const JELLY_START: [number, number] = [1.06, 0.94];

/**
 * Per-avatar clip playhead: rewinds one-shot clips, scales playback (walk cadence), and drives the
 * switch jelly. Pure (no three / DOM) so it can be unit tested.
 */
export class ClipClock {
  clip: ActionClipName;
  time: number;
  rate = 1;
  private transition = 0;

  constructor(clip: ActionClipName = 'idle', startTime = 0) {
    this.clip = clip;
    this.time = startTime;
  }

  /** Returns true when the clip actually changed. */
  setClip(clip: ActionClipName): boolean {
    if (clip === this.clip) return false;
    this.clip = clip;
    if (isOneShotClip(clip)) this.time = 0;
    this.transition = CLIP_TRANSITION_SEC;
    return true;
  }

  /** Replays the switch jelly without changing the clip (outfit / accessory change). */
  pulse(): void {
    this.transition = CLIP_TRANSITION_SEC;
  }

  tick(dt: number): void {
    this.time += dt * this.rate;
    this.transition = Math.max(0, this.transition - dt);
  }

  frameIndex(fps: number, frames: number): number {
    return Math.floor(this.time * (fps || 12)) % Math.max(1, frames);
  }

  /** Current [sx, sy] multiplier of the switch jelly (ease-out back to 1). */
  jellyScale(): [number, number] {
    if (this.transition <= 0) return [1, 1];
    const k = this.transition / CLIP_TRANSITION_SEC; // 1 -> 0
    const e = k * k;
    return [1 + (JELLY_START[0] - 1) * e, 1 + (JELLY_START[1] - 1) * e];
  }
}

/** Standard stroll speed used by the path follower (m/s) */
export const WALK_SPEED = 1.25;
/** Phone-snatch sprint speed (m/s) */
export const SPRINT_SPEED = 2.2;

/** Walk-cycle playback multiplier from the real ground speed: 1.0x at a stroll, 1.45x at a sprint. */
export function walkPlaybackRate(speed: number): number {
  const k = (1.45 - 1) / (SPRINT_SPEED - WALK_SPEED);
  return Math.min(1.6, Math.max(0.7, 1 + (speed - WALK_SPEED) * k));
}

const SIGH_RE = /sigh|叹气|broke|debt|overtime|加班|tired|exhaust|累/;
const RICH_RE = /rich|payday|salary|bonus|红包|发工资|tip|打赏|jackpot|count_money|数钱/;
const PHONE_RE = /phone|qq|douyin|抖音|刷手机|手机|群聊|scroll|tiktok/;
/** Live activities are free-form Chinese sentences, mock ones English snake_case: match both */
const SLEEP_RE = /sleep|nap|睡觉|入睡|熟睡|午睡|小憩|打盹|被窝|睡着|继续睡|躺下睡/;
const WAKE_RE = /wake|醒|起床/;
const COFFEE_RE = /coffee|咖啡|泡茶|喝茶/;
const EAT_RE = /eat|snack|meal|吃|零食|饭|面包|泡面/;
const CLEAN_RE = /clean|chore|打扫|擦|洗碗|拖地|收拾|整理/;
const WORK_RE = /brows|work|tieba|read|写代码|工作|贴吧|上网|看书|阅读|学习|写作/;

export function isSleepActivity(activity: string): boolean {
  const act = (activity || '').toLowerCase();
  return SLEEP_RE.test(act) && !WAKE_RE.test(act);
}

/**
 * 4-tier priority face resolver (0 extra LLM tokens).
 */
export function resolveExpression(
  resident: Pick<ResidentState, 'activity' | 'energy' | 'hunger' | 'mood'>,
  transient: TransientMoodEvent | null,
  now = Date.now(),
): FaceType {
  // Tier 1: Transient event override (8s)
  if (transient && now - transient.triggeredAt < 8000) {
    const elapsed = now - transient.triggeredAt;
    if (transient.kind === 'snatch_won') return 'smug';
    if (transient.kind === 'snatch_lost') {
      return elapsed < 2000 ? 'panic' : 'annoyed';
    }
    // Bounced off the grace shield: brief panic, then a full tantrum
    if (transient.kind === 'snatch_failed') return elapsed < 2000 ? 'panic' : 'rage';
    if (transient.kind === 'caught_stealing') return 'shamed';
    if (transient.kind === 'rage') return 'rage';
    if (transient.kind === 'qq_sent') return 'focused';
    if (transient.kind === 'chore') return 'happy';
    if (transient.kind === 'rich') return 'smug';
    if (transient.kind === 'sigh') return 'annoyed';
    if (transient.kind === 'clicked' && elapsed < TRANSIENT_CLIP_MS.clicked) return 'happy';
    if (transient.kind === 'stretch' && elapsed < TRANSIENT_CLIP_MS.stretch) return 'sleepy';
  }

  // Tier 2: Activity state
  const act = (resident.activity || '').toLowerCase();
  if (isSleepActivity(act)) return 'sleepy';
  if (act.includes('steal') || act.includes('偷吃')) return 'shamed';
  if ((act.includes('game') || act.includes('游戏')) && resident.mood <= -10) return 'rage';
  if (WORK_RE.test(act)) {
    return 'focused';
  }
  if (EAT_RE.test(act) || COFFEE_RE.test(act) || act.includes('plant') || act.includes('浇花')) {
    return 'happy';
  }

  // Tier 3: Vitals thresholds
  if (resident.energy < 25) return 'sleepy';
  if (resident.hunger < 30) return 'panic';
  if (resident.mood <= -15) return 'annoyed';
  if (resident.mood >= 20) return 'happy';

  // Tier 4: Fallback
  return 'neutral';
}

export function resolveActionClip(options: {
  moving: boolean;
  pose: PoseType;
  face: FaceType;
  activity: string;
  transient: TransientMoodEvent | null;
  now?: number;
  /** Holding the shared QQ phone or the douyin pad */
  holdingPhone?: boolean;
  weather?: WeatherType;
  roomId?: RoomId;
}): ActionClipName {
  const { moving, pose, face, activity, transient, now = Date.now() } = options;
  if (moving) return 'walk';

  if (transient && now - transient.triggeredAt < TRANSIENT_CLIP_MS[transient.kind]) {
    const elapsed = now - transient.triggeredAt;
    if (transient.kind === 'snatch_won') return 'smug';
    if (transient.kind === 'snatch_lost') {
      return elapsed < 1800 ? 'panic' : 'annoyed';
    }
    if (transient.kind === 'snatch_failed') return elapsed < 1800 ? 'panic' : 'rage';
    if (transient.kind === 'caught_stealing') return 'shamed';
    if (transient.kind === 'rage') return 'rage';
    if (transient.kind === 'chore') return 'clean';
    if (transient.kind === 'speak') return 'speak';
    if (transient.kind === 'clicked') return 'clicked';
    if (transient.kind === 'stretch') return 'stretch';
    if (transient.kind === 'rich') return 'rich';
    if (transient.kind === 'sigh') return 'sigh';
  }

  const act = activity.toLowerCase();
  if (pose === 'sleep' || isSleepActivity(act)) return 'sleep';
  if (face === 'shamed') return 'shamed';
  if (face === 'rage') return 'rage';
  if (options.holdingPhone || PHONE_RE.test(act)) return 'phone';
  if (options.weather === 'rainy' && options.roomId === 'balcony') return 'rain';
  // Decoration / session activity enums (gaming_couch, singing_karaoke, rooftop_tea_bbq ...)
  const mapped = activityClip(act);
  if (mapped) return mapped;
  if (act.includes('stretch') || act.includes('伸懒腰') || act.includes('wake')) return 'stretch';
  if (SIGH_RE.test(act)) return 'sigh';
  if (RICH_RE.test(act)) return 'rich';
  if (CLEAN_RE.test(act)) return 'clean';
  if (COFFEE_RE.test(act)) return 'coffee';
  if (EAT_RE.test(act)) return 'eat';
  if (WORK_RE.test(act) && !act.includes('read') && !act.includes('看书') && !act.includes('阅读')) return 'work';

  if (face === 'smug') return 'smug';
  if (face === 'annoyed') return 'annoyed';
  if (face === 'panic') return 'panic';
  if (face === 'sleepy') return 'sleepy';
  if (face === 'happy') return 'happy';
  if (face === 'focused') return 'focused';
  return 'idle';
}
