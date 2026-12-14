import { describe, expect, it } from 'vitest';
import { resolveBubbleOverlaps } from '@/scene/bubble-layout';

describe('resolveBubbleOverlaps', () => {
  it('separates 4 overlapping bubbles inside viewport bounds', () => {
    const inputs = [
      { id: '1', anchorX: 640, anchorY: 360, width: 180, height: 60 },
      { id: '2', anchorX: 650, anchorY: 365, width: 180, height: 60 },
      { id: '3', anchorX: 645, anchorY: 355, width: 180, height: 60 },
      { id: '4', anchorX: 655, anchorY: 370, width: 180, height: 60 },
    ];

    const out = resolveBubbleOverlaps(inputs, 1280, 720);
    expect(out).toHaveLength(4);

    for (let i = 0; i < out.length; i++) {
      expect(out[i].x).toBeGreaterThanOrEqual(14);
      expect(out[i].x + out[i].width).toBeLessThanOrEqual(1280 - 14);
      expect(out[i].y).toBeGreaterThanOrEqual(68);
      expect(out[i].y + out[i].height).toBeLessThanOrEqual(720 - 14);

      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(overlapX > 0 && overlapY > 0).toBe(false);
      }
    }
  });
});
