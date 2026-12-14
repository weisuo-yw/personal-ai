import { describe, expect, it } from 'vitest';
import {
  ClipClock,
  CLIP_TRANSITION_SEC,
  isOneShotClip,
  isSleepActivity,
  resolveActionClip,
  resolveExpression,
  walkPlaybackRate,
} from '@/scene/avatar/expression';

describe('expression & action resolution', () => {
  it('prioritizes transient snatch events over activity and vitals', () => {
    const now = 100_000;
    const base = { activity: 'sleeping', energy: 10, hunger: 10, mood: -30 };

    expect(resolveExpression(base, { kind: 'snatch_won', triggeredAt: now - 1000 }, now)).toBe('smug');
    expect(resolveExpression(base, { kind: 'snatch_lost', triggeredAt: now - 500 }, now)).toBe('panic');
    expect(resolveExpression(base, { kind: 'snatch_lost', triggeredAt: now - 3000 }, now)).toBe('annoyed');
    // Expires after 8s -> falls back to sleeping -> sleepy
    expect(resolveExpression(base, { kind: 'snatch_won', triggeredAt: now - 9000 }, now)).toBe('sleepy');
  });

  it('maps activity and vitals thresholds cleanly', () => {
    expect(resolveExpression({ activity: 'drinking_coffee', energy: 80, hunger: 80, mood: 0 }, null)).toBe('happy');
    expect(resolveExpression({ activity: 'idle', energy: 20, hunger: 80, mood: 10 }, null)).toBe('sleepy');
    expect(resolveExpression({ activity: 'idle', energy: 80, hunger: 20, mood: 10 }, null)).toBe('panic');
    expect(resolveExpression({ activity: 'idle', energy: 80, hunger: 80, mood: -20 }, null)).toBe('annoyed');
    expect(resolveExpression({ activity: 'idle', energy: 80, hunger: 80, mood: 0 }, null)).toBe('neutral');
  });

  it('chooses walk clip when moving regardless of mood', () => {
    expect(
      resolveActionClip({
        moving: true,
        pose: 'stand',
        face: 'annoyed',
        activity: 'idle',
        transient: null,
      }),
    ).toBe('walk');
  });

  const still = { moving: false, pose: 'stand' as const, face: 'neutral' as const, transient: null };

  it('derives phone from holding the shared phone or a phone-ish activity', () => {
    expect(resolveActionClip({ ...still, activity: 'chatting', holdingPhone: true })).toBe('phone');
    expect(resolveActionClip({ ...still, activity: 'qq_chat' })).toBe('phone');
    expect(resolveActionClip({ ...still, activity: '刷手机' })).toBe('phone');
    // Walking still wins
    expect(resolveActionClip({ ...still, moving: true, activity: 'qq_chat', holdingPhone: true })).toBe('walk');
  });

  it('plays clicked for 1.5s and stretch for 1.2s, then falls back', () => {
    const now = 50_000;
    const clicked = { kind: 'clicked' as const, triggeredAt: now - 1000 };
    expect(resolveActionClip({ ...still, activity: 'idle', transient: clicked, now })).toBe('clicked');
    expect(resolveActionClip({ ...still, activity: 'idle', transient: clicked, now: now + 600 })).toBe('idle');
    const stretch = { kind: 'stretch' as const, triggeredAt: now - 1000 };
    expect(resolveActionClip({ ...still, activity: 'reading', transient: stretch, now })).toBe('stretch');
    expect(resolveActionClip({ ...still, activity: 'reading', transient: stretch, now: now + 300 })).not.toBe('stretch');
    expect(resolveActionClip({ ...still, activity: 'morning_stretch' })).toBe('stretch');
  });

  it('maps wallet moods and keywords to sigh / rich', () => {
    const now = 10_000;
    expect(resolveActionClip({ ...still, activity: 'idle', transient: { kind: 'sigh', triggeredAt: now - 500 }, now })).toBe('sigh');
    expect(resolveActionClip({ ...still, activity: 'idle', transient: { kind: 'rich', triggeredAt: now - 500 }, now })).toBe('rich');
    expect(resolveActionClip({ ...still, activity: 'working_overtime' })).toBe('sigh');
    expect(resolveActionClip({ ...still, activity: 'got_red_packet 红包' })).toBe('rich');
    expect(resolveActionClip({ ...still, activity: 'payday' })).toBe('rich');
  });

  it('uses the rain clip only on a rainy balcony', () => {
    expect(resolveActionClip({ ...still, activity: 'watering_plants', weather: 'rainy', roomId: 'balcony' })).toBe('rain');
    expect(resolveActionClip({ ...still, activity: 'watering_plants', weather: 'sunny', roomId: 'balcony' })).not.toBe('rain');
    expect(resolveActionClip({ ...still, activity: 'idle', weather: 'rainy', roomId: 'living_room' })).toBe('idle');
  });

  it('rewinds one-shot clips to frame 0 but keeps loop phase', () => {
    for (const c of ['clicked', 'panic', 'shamed', 'rage', 'speak', 'stretch', 'smug'] as const) {
      expect(isOneShotClip(c)).toBe(true);
    }
    expect(isOneShotClip('idle')).toBe(false);
    expect(isOneShotClip('walk')).toBe(false);

    const clock = new ClipClock('idle', 3.7);
    clock.tick(0.5);
    expect(clock.setClip('walk')).toBe(true);
    expect(clock.time).toBeCloseTo(4.2); // loop: phase continues
    clock.tick(1);
    clock.setClip('clicked');
    expect(clock.time).toBe(0); // one-shot: starts at frame 0
    expect(clock.frameIndex(12, 120)).toBe(0);
    clock.tick(0.25);
    expect(clock.frameIndex(12, 120)).toBe(3);
    expect(clock.setClip('clicked')).toBe(false); // same clip doesn't rewind
  });

  it('plays a 110ms jelly on every clip switch', () => {
    const clock = new ClipClock('idle');
    expect(clock.jellyScale()).toEqual([1, 1]);
    clock.setClip('walk');
    const [sx, sy] = clock.jellyScale();
    expect(sx).toBeCloseTo(1.06);
    expect(sy).toBeCloseTo(0.94);
    clock.tick(CLIP_TRANSITION_SEC / 2);
    const mid = clock.jellyScale();
    expect(mid[0]).toBeGreaterThan(1);
    expect(mid[0]).toBeLessThan(1.06);
    clock.tick(CLIP_TRANSITION_SEC);
    expect(clock.jellyScale()).toEqual([1, 1]);
  });

  it('scales walk cadence with ground speed: 1.0x stroll, 1.45x sprint', () => {
    expect(walkPlaybackRate(1.25)).toBeCloseTo(1.0);
    expect(walkPlaybackRate(2.2)).toBeCloseTo(1.45);
    const clock = new ClipClock('walk', 0);
    clock.rate = walkPlaybackRate(2.2);
    clock.tick(1);
    expect(clock.time).toBeCloseTo(1.45);
  });

  it('understands free-form Chinese Live activities', () => {
    expect(isSleepActivity('抱着橘色螃蟹玩偶缩在被窝里继续安静睡觉')).toBe(true);
    expect(isSleepActivity('刚睡醒，揉着眼睛起床')).toBe(false);
    expect(resolveActionClip({ ...still, activity: '缩在被窝里睡觉' })).toBe('sleep');
    expect(resolveActionClip({ ...still, activity: '窝沙发刷手机看群聊' })).toBe('phone');
    expect(resolveActionClip({ ...still, activity: '在厨房手冲咖啡' })).toBe('coffee');
    expect(resolveActionClip({ ...still, activity: '去厨房找点吃的' })).toBe('eat');
  });
});
