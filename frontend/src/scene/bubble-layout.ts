export interface BubbleBoxInput {
  id: string;
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
}

export interface BubbleBoxOutput extends BubbleBoxInput {
  x: number;
  y: number;
}

/**
 * Pure screen-space 3-pass AABB repulsion solver so simultaneous speech bubbles
 * never occlude one another while staying inside viewport margins.
 */
export function resolveBubbleOverlaps(
  bubbles: BubbleBoxInput[],
  viewportWidth: number,
  viewportHeight: number,
  margin = 14,
  gap = 10,
): BubbleBoxOutput[] {
  const placed: BubbleBoxOutput[] = bubbles.map((b) => ({
    ...b,
    x: b.anchorX - b.width / 2,
    y: b.anchorY - b.height - 14,
  }));

  // Clamp initial positions into viewport
  const clamp = (item: BubbleBoxOutput) => {
    item.x = Math.max(margin, Math.min(viewportWidth - item.width - margin, item.x));
    item.y = Math.max(margin + 54, Math.min(viewportHeight - item.height - margin, item.y));
  };
  placed.forEach(clamp);

  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];

        const ax2 = a.x + a.width + gap;
        const ay2 = a.y + a.height + gap;
        const bx2 = b.x + b.width + gap;
        const by2 = b.y + b.height + gap;

        const overlapX = Math.min(ax2, bx2) - Math.max(a.x, b.x);
        const overlapY = Math.min(ay2, by2) - Math.max(a.y, b.y);

        if (overlapX > 0 && overlapY > 0) {
          // Prefer lifting upper bubble upward; if near top edge, push horizontally
          if (overlapY <= overlapX * 1.15) {
            const upper = a.y <= b.y ? a : b;
            const lower = a.y <= b.y ? b : a;
            if (upper.y - overlapY >= margin + 54) {
              upper.y -= overlapY;
            } else {
              lower.y += overlapY;
            }
          } else {
            const left = a.x <= b.x ? a : b;
            const right = a.x <= b.x ? b : a;
            const shift = overlapX / 2;
            left.x -= shift;
            right.x += shift;
          }
          clamp(a);
          clamp(b);
        }
      }
    }
  }

  return placed;
}
