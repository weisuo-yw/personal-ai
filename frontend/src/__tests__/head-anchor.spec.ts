import { describe, expect, it } from 'vitest';
import type { ResidentAvatarManifest } from '@/scene/avatar/types';

/**
 * Shipped manifests (default outfit + imported outfit packs) carry per-frame head anchors for accessories.
 * Regenerate with `npm.cmd run anchors:avatars` after tuning scripts/lib/head-anchor.mjs.
 */
const FILES = import.meta.glob<ResidentAvatarManifest>('../../public/assets/residents/**/manifest.json', {
  eager: true,
  import: 'default',
});

function manifests(): Array<{ name: string; m: ResidentAvatarManifest }> {
  return Object.entries(FILES)
    .map(([file, m]) => ({ name: file.replace(/^.*\/residents\//, '').replace(/\/manifest\.json$/, ''), m }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

describe('head anchors in the shipped avatar manifests', () => {
  const all = manifests();

  it('finds the four residents', () => {
    expect(all.map((x) => x.name)).toEqual(expect.arrayContaining(['claude-a', 'claude-b', 'gemini-c', 'deepseek-d']));
  });

  for (const { name, m } of all) {
    it(`${name}: every accessory clip has a stable anchor inside the frame for every frame`, () => {
      let shown = 0;
      for (const [clip, spec] of Object.entries(m.actions)) {
        if (!spec) continue;
        expect(spec.head, `${name}.${clip} head`).toBeTruthy();
        expect(['show', 'hide']).toContain(spec.accessoryMode);
        if (spec.accessoryMode === 'hide') continue;
        shown++;
        const h = spec.head!;
        for (const key of ['top', 'cx', 'w', 'r'] as const) expect(h[key].length, `${name}.${clip}.${key}`).toBe(spec.frames);
        const x0 = spec.cropX ?? 0;
        const x1 = x0 + (spec.cropW ?? spec.frameW);
        const y0 = spec.cropY ?? 0;
        const y1 = y0 + (spec.cropH ?? spec.frameH);
        let lying = 0;
        for (let f = 0; f < spec.frames; f++) {
          // w = 0: she lies / tumbles on this frame, no accessory is drawn
          if (h.w[f] === 0) {
            lying++;
            continue;
          }
          // anchor sits on the body, inside the clip's crop
          expect(h.cx[f]).toBeGreaterThanOrEqual(x0);
          expect(h.cx[f]).toBeLessThanOrEqual(x1);
          expect(h.top[f]).toBeGreaterThanOrEqual(y0);
          expect(h.top[f]).toBeLessThan(y1);
          // head width is a chibi head, not the whole card or a speck
          expect(h.w[f]).toBeGreaterThan(spec.frameW * 0.12);
          expect(h.w[f]).toBeLessThan(spec.frameW * 0.6);
          expect(Math.abs(h.r[f])).toBeLessThanOrEqual(12);
          if (f > 0 && h.w[f - 1] > 0) {
            // no jitter: frame-to-frame jump stays under a quarter of the head width
            const jump = Math.hypot(h.cx[f] - h.cx[f - 1], h.top[f] - h.top[f - 1]);
            expect(jump, `${name}.${clip} frame ${f}`).toBeLessThanOrEqual(0.25 * Math.max(h.w[f], h.w[f - 1]) + 1);
          }
        }
        // a clip that is mostly lying down hides accessories as a whole
        expect(lying, `${name}.${clip} lying frames`).toBeLessThanOrEqual(spec.frames * 0.3);
      }
      // standing / walking / talking clips must wear accessories
      expect(shown).toBeGreaterThanOrEqual(3);
      for (const core of ['idle', 'walk', 'speak'] as const) {
        if (m.actions[core]) expect(m.actions[core]!.accessoryMode, `${name}.${core}`).toBe('show');
      }
    });
  }

  it('umbrella clips hide head accessories', () => {
    for (const { name, m } of all) {
      if (m.actions.rain) expect(m.actions.rain.accessoryMode, name).toBe('hide');
    }
  });
});
