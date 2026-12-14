import { describe, expect, it } from 'vitest';
import { Live2DParamDriver, SPEECH_SHAPES, buildSpeechTimeline } from '@/live2d/driver';
import { Live2DManager } from '@/live2d/manager';
import { getModelEntry, parseLive2DManifest, parseLive2DMotion, type FetchLike } from '@/live2d/manifest';
import { DEFAULT_LIVE2D_MOTION, type Live2DModelHandle, type Live2DRuntime } from '@/live2d/types';
import repoManifest from '../../public/assets/live2d/manifest.json';

/** run the driver long enough for the smoothed gaze to settle on its target */
function settle(d: Live2DParamDriver, seconds = 6) {
  let f = d.step(0.016);
  for (let t = 0; t < seconds; t += 0.05) f = d.step(0.05);
  return f;
}

describe('per-model motion range (manifest motion)', () => {
  it('parseLive2DMotion: absent / empty / junk -> null; missing keys take the defaults; values are clamped', () => {
    expect(parseLive2DMotion(undefined)).toBeNull();
    expect(parseLive2DMotion('small')).toBeNull();
    expect(parseLive2DMotion({})).toBeNull();
    expect(parseLive2DMotion({ angleX: 'x', foo: 3 })).toBeNull();
    expect(parseLive2DMotion({ angleX: 12 })).toEqual({ ...DEFAULT_LIVE2D_MOTION, angleX: 12 });
    expect(parseLive2DMotion({ angleX: 90, angleY: -5, angleZ: 40, bodyX: 50, eyeBall: 3, gazeSpeed: 0 })).toEqual({
      angleX: 30,
      angleY: 0,
      angleZ: 30,
      bodyX: 10,
      eyeBall: 1,
      gazeSpeed: 0.1,
      speechShapes: false,
      mouthIdle: false,
    });
  });

  it('the manifest keeps motion only on entries that declare it', () => {
    const m = parseLive2DManifest({
      characters: {
        'claude-b': { portrait: { model: 'b/p.model3.json', ready: true, motion: { angleX: 12, angleZ: 5 } } },
        qwen: { portrait: { model: 'q/p.model3.json', ready: true, motion: 'calm' } },
      },
    });
    expect(m.characters['claude-b']?.portrait?.motion).toEqual({ ...DEFAULT_LIVE2D_MOTION, angleX: 12, angleZ: 5 });
    expect(m.characters.qwen?.portrait).toEqual({ model: 'q/p.model3.json', ready: true });
  });

  it('the shipped manifest gives 阿砚 (claude-b portrait) half-range motion', () => {
    const e = getModelEntry(parseLive2DManifest(repoManifest), 'claude-b', 'portrait');
    expect(e?.motion).toMatchObject({ angleX: 12, angleY: 12, angleZ: 5, bodyX: 4 });
    expect(e?.motion?.gazeSpeed).toBeLessThan(1);
  });

  it('a driver without motion keeps the original range (±30 head, ±8 tilt / body, ±1 eyes)', () => {
    const d = new Live2DParamDriver({ random: () => 0.5 });
    d.lookAt(1, -1);
    const f = settle(d);
    expect(f.angleX).toBeCloseTo(30, 1);
    expect(f.angleY).toBeCloseTo(-30, 1);
    expect(f.angleZ).toBeCloseTo(-8, 1);
    expect(f.bodyAngleX).toBeCloseTo(8, 1);
    expect(f.eyeBallX).toBeCloseTo(1, 1);
  });

  it('a driver with motion caps head / tilt / body and keeps the eyes free', () => {
    const d = new Live2DParamDriver({ random: () => 0.5, motion: { angleX: 12, angleY: 12, angleZ: 5, bodyX: 4, eyeBall: 1, gazeSpeed: 0.5 } });
    d.lookAt(-1, 1);
    const f = settle(d);
    expect(f.angleX).toBeCloseTo(-12, 1);
    expect(f.angleY).toBeCloseTo(12, 1);
    expect(f.angleZ).toBeCloseTo(5, 1);
    expect(f.bodyAngleX).toBeCloseTo(-4, 1);
    expect(f.eyeBallX).toBeCloseTo(-1, 1);
    expect(f.eyeBallY).toBeCloseTo(1, 1);
  });

  it('gazeSpeed < 1 follows the pointer more slowly; setMotion(null) restores the defaults', () => {
    const fast = new Live2DParamDriver({ random: () => 0.5 });
    const slow = new Live2DParamDriver({ random: () => 0.5, motion: { ...DEFAULT_LIVE2D_MOTION, gazeSpeed: 0.5 } });
    fast.lookAt(1, 0);
    slow.lookAt(1, 0);
    const a = fast.step(0.1).angleX / 30;
    const b = slow.step(0.1).angleX / 30;
    expect(b).toBeGreaterThan(0);
    expect(b).toBeLessThan(a);
    slow.setMotion(null);
    expect(settle(slow).angleX).toBeCloseTo(30, 1);
  });

  it('the manager applies the entry motion to the session driver (and leaves others at the default)', async () => {
    const handle = (): Live2DModelHandle => ({ canvas: null, update() {}, render() {}, setExpression() {}, dispose() {} });
    const runtime: Live2DRuntime = { name: 'spy', isSupported: () => true, load: async () => handle() };
    const manifest = {
      version: 1,
      root: 'assets/live2d/',
      characters: {
        'claude-b': { portrait: { model: 'b/p.model3.json', ready: true, motion: { angleX: 12, angleY: 12, angleZ: 5, bodyX: 4 } } },
        qwen: { portrait: { model: 'q/p.model3.json', ready: true } },
      },
    };
    const fetchImpl: FetchLike = async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(manifest) });
    const manager = new Live2DManager({ runtime, fetchImpl });

    const b = await manager.acquire('claude-b', 'portrait');
    expect(b.kind).toBe('live2d');
    if (b.kind !== 'live2d') return;
    const driverB = (b.session as unknown as { driver: Live2DParamDriver }).driver;
    driverB.lookAt(1, 1);
    const fb = settle(driverB);
    expect(fb.angleX).toBeCloseTo(12, 1);
    expect(fb.angleZ).toBeCloseTo(-5, 1);
    b.session.release();

    const q = await manager.acquire('qwen', 'portrait');
    expect(q.kind).toBe('live2d');
    if (q.kind !== 'live2d') return;
    const driverQ = (q.session as unknown as { driver: Live2DParamDriver }).driver;
    driverQ.lookAt(1, 1);
    expect(settle(driverQ).angleX).toBeCloseTo(30, 1);
    manager.dispose();
  });
});

describe('mouth shapes and idle mouth moves (motion.speechShapes / mouthIdle)', () => {
  const run = (d: Live2DParamDriver, seconds: number, dt = 1 / 60) => {
    const out: { open: number; form: number }[] = [];
    for (let t = 0; t < seconds; t += dt) {
      const f = d.step(dt);
      out.push({ open: f.mouthOpenY, form: f.mouthForm });
    }
    return out;
  };

  it('parses the two switches (only a literal true turns them on); they alone make a motion entry', () => {
    expect(parseLive2DMotion({ speechShapes: true })).toEqual({ ...DEFAULT_LIVE2D_MOTION, speechShapes: true });
    expect(parseLive2DMotion({ mouthIdle: true, angleX: 12 })).toEqual({ ...DEFAULT_LIVE2D_MOTION, angleX: 12, mouthIdle: true });
    expect(parseLive2DMotion({ speechShapes: 'yes', mouthIdle: 1 })).toBeNull();
    expect(DEFAULT_LIVE2D_MOTION.speechShapes).toBe(false);
    expect(DEFAULT_LIVE2D_MOTION.mouthIdle).toBe(false);
  });

  it('the shipped manifest turns both on for 阿砚 only', () => {
    const m = parseLive2DManifest(repoManifest);
    expect(getModelEntry(m, 'claude-b', 'portrait')?.motion).toMatchObject({ speechShapes: true, mouthIdle: true });
    for (const [id, c] of Object.entries(m.characters)) {
      if (id === 'claude-b') continue;
      for (const e of [c?.portrait, c?.chibi]) {
        expect(e?.motion?.speechShapes ?? false).toBe(false);
        expect(e?.motion?.mouthIdle ?? false).toBe(false);
      }
    }
  });

  it('without shapes the timeline is unchanged (no form, the old amplitudes)', () => {
    const plain = buildSpeechTimeline('你好，世界。');
    expect(plain).toHaveLength(4);
    expect(plain.every((s) => s.form === undefined)).toBe(true);
    expect(buildSpeechTimeline('你好，世界。', false)).toEqual(plain);
  });

  it('with shapes every syllable gets a wide / round / small shape, and a clause closes down at its end', () => {
    const text = '哈哈，我先抢到QQ手机啦！让我看看群里在聊什么。';
    const segs = buildSpeechTimeline(text, true);
    const allowed: number[] = [SPEECH_SHAPES.wide.form, SPEECH_SHAPES.round.form, SPEECH_SHAPES.small.form];
    const forms = new Set(segs.map((s) => s.form));
    expect([...forms].every((f) => allowed.includes(f as number))).toBe(true);
    expect(forms.size).toBe(3);
    // the syllable before a punctuation mark ends its clause: at most 0.6 of its shape's widest opening
    for (const s of [segs[1], segs[segs.length - 1]]) {
      const shape = Object.values(SPEECH_SHAPES).find((x) => x.form === s.form)!;
      expect(s.amp).toBeLessThanOrEqual(shape.amp[1] * 0.6 + 1e-9);
    }
    // same rhythm as the plain timeline
    expect(segs.map((s) => s.start)).toEqual(buildSpeechTimeline(text).map((s) => s.start));
  });

  it('speaking with shapes moves MouthForm through several shapes and returns to the face form', () => {
    const d = new Live2DParamDriver({ random: () => 0.5, motion: { speechShapes: true } });
    d.setFace('neutral');
    const rest = d.step(0.016).mouthForm;
    d.speak('哈哈，我先抢到QQ手机啦！让我看看群里在聊什么。');
    const talk = run(d, 4);
    expect(Math.min(...talk.map((f) => f.form))).toBeLessThan(-0.6);
    expect(Math.max(...talk.map((f) => f.form))).toBeGreaterThan(0.6);
    expect(Math.max(...talk.map((f) => f.open))).toBeGreaterThan(0.3);
    const after = run(d, 2);
    expect(after[after.length - 1].open).toBe(0);
    expect(after[after.length - 1].form).toBeCloseTo(rest, 5);
  });

  it('a driver without speechShapes keeps the old form while talking (face form, +0.1 while open)', () => {
    const d = new Live2DParamDriver({ random: () => 0.5 });
    d.setFace('neutral');
    const rest = +d.step(0.016).mouthForm.toFixed(3);
    d.speak('哈哈，我先抢到QQ手机啦！');
    const forms = new Set(run(d, 2).map((f) => +f.form.toFixed(3)));
    expect([...forms].every((f) => f === rest || f === +(rest + 0.1).toFixed(3))).toBe(true);
  });

  it('mouthIdle: a small corner move every 8-15 s while silent, nothing without it', () => {
    const on = new Live2DParamDriver({ random: () => 0.3, motion: { mouthIdle: true } });
    const off = new Live2DParamDriver({ random: () => 0.3 });
    on.setFace('neutral');
    off.setFace('neutral');
    const a = run(on, 40);
    const b = run(off, 40);
    const rest = b[0].form;
    expect(b.every((f) => f.form === rest && f.open === 0)).toBe(true);
    expect(a.some((f) => Math.abs(f.form - rest) > 0.1)).toBe(true);
    expect(Math.max(...a.map((f) => Math.abs(f.form - rest)))).toBeLessThanOrEqual(0.55 + 1e-9);
    expect(a.every((f) => f.open === 0)).toBe(true); // no yawn unless sleepy
    const first = a.findIndex((f) => Math.abs(f.form - rest) > 0.01);
    expect(first / 60).toBeGreaterThanOrEqual(8);
  });

  it('mouthIdle + sleepy: a small round yawn (MouthForm -1, opening <= 0.45) that closes again', () => {
    const d = new Live2DParamDriver({ random: () => 0.1, motion: { mouthIdle: true } });
    d.setFace('sleepy');
    const a = run(d, 18); // first yawn 8.7-11.1 s, the next starts at 19.8 s
    const peak = Math.max(...a.map((f) => f.open));
    expect(peak).toBeGreaterThan(0.4);
    expect(peak).toBeLessThanOrEqual(0.45 + 1e-9);
    expect(a.filter((f) => f.open > 0.1).every((f) => f.form === -1)).toBe(true);
    expect(a[a.length - 1].open).toBe(0);
  });

  it('talking cancels an idle move', () => {
    const d = new Live2DParamDriver({ random: () => 0.1, motion: { mouthIdle: true } });
    d.setFace('sleepy');
    run(d, 9.5); // inside the first yawn (starts at 8.7 s)
    expect(d.step(1 / 60).mouthOpenY).toBeGreaterThan(0.1);
    d.speak('嗯。');
    const f = run(d, 1.5);
    expect(f[f.length - 1].open).toBe(0);
  });
});
