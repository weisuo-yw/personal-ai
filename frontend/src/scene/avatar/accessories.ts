import type { AccessorySlot } from '@/api/types';
import { assetUrl } from '@/utils/asset-url';

/**
 * Head accessories drawn straight into the avatar's sprite canvas (so they flip, cast the silhouette
 * shadow and alpha-test exactly like the body).
 *
 * Local frame of every draw(): origin = head top centre (per-frame anchor from the manifest), +y down,
 * 1 unit = head width. Extents are in the same units and size the extra canvas headroom.
 */
export interface AccessoryDef {
  id: string;
  name: string;
  slot: AccessorySlot;
  /** short label for the wardrobe chips */
  emoji: string;
  /** drawn behind the body (destination-over), e.g. a halo */
  behind?: boolean;
  /** how far above the head top / beside the head centre it reaches (head widths) */
  extentUp: number;
  extentSide: number;
  /** vector art in head-width units (ctx already scaled so 1 = head width) */
  draw?: (ctx: CanvasRenderingContext2D) => void;
  /** or a PNG under public/assets/accessories/, centred at (dx, dy) and `size` head widths wide */
  png?: { url: string; dx: number; dy: number; size: number };
}

const OUTLINE = 'rgba(74, 46, 38, 0.92)';
const LINE = 0.024;

function stroke(ctx: CanvasRenderingContext2D, width = LINE): void {
  ctx.lineWidth = width;
  ctx.strokeStyle = OUTLINE;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

function flower(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, petal: string, heart: string, petals = 5, notch = false): void {
  ctx.save();
  ctx.translate(x, y);
  for (let i = 0; i < petals; i++) {
    ctx.save();
    ctx.rotate((i / petals) * Math.PI * 2);
    ctx.beginPath();
    if (notch) {
      // sakura petal: rounded with a small notch at the tip
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-r * 0.75, -r * 0.35, -r * 0.55, -r * 1.05, -r * 0.12, -r * 1.0);
      ctx.lineTo(0, -r * 0.82);
      ctx.lineTo(r * 0.12, -r * 1.0);
      ctx.bezierCurveTo(r * 0.55, -r * 1.05, r * 0.75, -r * 0.35, 0, 0);
    } else {
      ctx.ellipse(0, -r * 0.55, r * 0.42, r * 0.55, 0, 0, Math.PI * 2);
    }
    ctx.fillStyle = petal;
    ctx.fill();
    stroke(ctx, LINE * 0.7);
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
  ctx.fillStyle = heart;
  ctx.fill();
  ctx.restore();
}

export const ACCESSORIES: AccessoryDef[] = [
  {
    id: 'cat_ears',
    name: '猫耳发箍',
    slot: 'head_top',
    emoji: '🐱',
    extentUp: 0.26,
    extentSide: 0.5,
    draw(ctx) {
      // thin band peeking out of the hair, two soft ears
      ctx.beginPath();
      ctx.ellipse(0, 0.13, 0.42, 0.1, 0, Math.PI * 1.08, Math.PI * 1.92);
      stroke(ctx, 0.04);
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(s * 0.27, 0.07);
        ctx.rotate(s * 0.32);
        ctx.beginPath();
        ctx.moveTo(-0.13, 0.06);
        ctx.quadraticCurveTo(-0.1, -0.12, 0, -0.24);
        ctx.quadraticCurveTo(0.1, -0.12, 0.13, 0.06);
        ctx.closePath();
        ctx.fillStyle = '#3b3346';
        ctx.fill();
        stroke(ctx);
        ctx.beginPath();
        ctx.moveTo(-0.065, 0.03);
        ctx.quadraticCurveTo(-0.05, -0.08, 0, -0.16);
        ctx.quadraticCurveTo(0.05, -0.08, 0.065, 0.03);
        ctx.closePath();
        ctx.fillStyle = '#f6a7bd';
        ctx.fill();
        ctx.restore();
      }
    },
  },
  {
    id: 'straw_hat',
    name: '小草帽',
    slot: 'head_top',
    emoji: '👒',
    extentUp: 0.26,
    extentSide: 0.68,
    draw(ctx) {
      // crown
      ctx.beginPath();
      ctx.moveTo(-0.31, 0.08);
      ctx.bezierCurveTo(-0.33, -0.2, 0.33, -0.2, 0.31, 0.08);
      ctx.closePath();
      ctx.fillStyle = '#f3d38b';
      ctx.fill();
      stroke(ctx);
      // ribbon
      ctx.beginPath();
      ctx.moveTo(-0.315, 0.02);
      ctx.bezierCurveTo(-0.2, 0.05, 0.2, 0.05, 0.315, 0.02);
      ctx.lineTo(0.31, 0.085);
      ctx.bezierCurveTo(0.2, 0.11, -0.2, 0.11, -0.31, 0.085);
      ctx.closePath();
      ctx.fillStyle = '#ef6f7c';
      ctx.fill();
      // brim
      ctx.beginPath();
      ctx.ellipse(0, 0.1, 0.66, 0.12, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#f7dc9c';
      ctx.fill();
      stroke(ctx);
      ctx.beginPath();
      ctx.ellipse(0, 0.08, 0.32, 0.05, 0, 0, Math.PI);
      ctx.strokeStyle = 'rgba(180, 130, 60, 0.6)';
      ctx.lineWidth = LINE * 0.8;
      ctx.stroke();
      // little flower on the band
      flower(ctx, 0.2, 0.05, 0.07, '#ffffff', '#f7c548');
    },
  },
  {
    id: 'santa_hat',
    name: '圣诞帽',
    slot: 'head_top',
    emoji: '🎅',
    extentUp: 0.44,
    extentSide: 0.6,
    draw(ctx) {
      ctx.beginPath();
      ctx.moveTo(-0.36, 0.08);
      ctx.bezierCurveTo(-0.3, -0.24, 0.05, -0.36, 0.42, -0.3);
      ctx.bezierCurveTo(0.28, -0.18, 0.3, -0.05, 0.36, 0.08);
      ctx.closePath();
      ctx.fillStyle = '#e04a4a';
      ctx.fill();
      stroke(ctx);
      ctx.beginPath();
      ctx.roundRect(-0.42, 0.02, 0.84, 0.13, 0.065);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      stroke(ctx);
      ctx.beginPath();
      ctx.arc(0.44, -0.3, 0.085, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      stroke(ctx);
    },
  },
  {
    id: 'flower_crown',
    name: '小花环',
    slot: 'head_top',
    emoji: '🌼',
    extentUp: 0.12,
    extentSide: 0.56,
    draw(ctx) {
      const pts: Array<[number, number, string]> = [
        [-0.44, 0.15, '#ffd1dc'],
        [-0.3, 0.08, '#fff3b0'],
        [-0.15, 0.05, '#cde7ff'],
        [0, 0.04, '#ffd1dc'],
        [0.15, 0.05, '#fff3b0'],
        [0.3, 0.08, '#cde7ff'],
        [0.44, 0.15, '#ffd1dc'],
      ];
      ctx.beginPath();
      ctx.moveTo(-0.46, 0.16);
      ctx.quadraticCurveTo(0, -0.02, 0.46, 0.16);
      stroke(ctx, 0.05);
      ctx.strokeStyle = '#7cbf6b';
      ctx.lineWidth = 0.03;
      ctx.stroke();
      pts.forEach(([x, y, c], i) => {
        if (i % 2) {
          ctx.beginPath();
          ctx.ellipse(x - 0.06, y + 0.03, 0.045, 0.022, -0.5, 0, Math.PI * 2);
          ctx.fillStyle = '#7cbf6b';
          ctx.fill();
        }
        flower(ctx, x, y, 0.07, c, '#f7b733');
      });
    },
  },
  {
    id: 'mini_crown',
    name: '小皇冠',
    slot: 'head_top',
    emoji: '👑',
    extentUp: 0.24,
    extentSide: 0.36,
    draw(ctx) {
      ctx.save();
      ctx.translate(0.1, 0.02);
      ctx.rotate(0.16);
      ctx.beginPath();
      ctx.moveTo(-0.18, 0.06);
      ctx.lineTo(-0.2, -0.12);
      ctx.lineTo(-0.09, -0.03);
      ctx.lineTo(0, -0.17);
      ctx.lineTo(0.09, -0.03);
      ctx.lineTo(0.2, -0.12);
      ctx.lineTo(0.18, 0.06);
      ctx.closePath();
      ctx.fillStyle = '#f9c74f';
      ctx.fill();
      stroke(ctx);
      ctx.beginPath();
      ctx.roundRect(-0.19, 0.03, 0.38, 0.06, 0.02);
      ctx.fillStyle = '#f4a93a';
      ctx.fill();
      stroke(ctx, LINE * 0.8);
      for (const [x, y, c] of [[-0.2, -0.13, '#ff7aa2'], [0, -0.18, '#6ec6ff'], [0.2, -0.13, '#ff7aa2']] as const) {
        ctx.beginPath();
        ctx.arc(x, y, 0.03, 0, Math.PI * 2);
        ctx.fillStyle = c;
        ctx.fill();
      }
      ctx.restore();
    },
  },
  {
    id: 'ribbon_bow',
    name: '蝴蝶结发卡',
    slot: 'hair_side',
    emoji: '🎀',
    extentUp: 0.05,
    extentSide: 0.56,
    draw(ctx) {
      ctx.save();
      ctx.translate(0.36, 0.14);
      ctx.rotate(0.35);
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(s * 0.1, -0.13, s * 0.2, -0.1, s * 0.19, 0);
        ctx.bezierCurveTo(s * 0.2, 0.1, s * 0.1, 0.13, 0, 0);
        ctx.fillStyle = '#ff6f91';
        ctx.fill();
        stroke(ctx);
        ctx.beginPath();
        ctx.moveTo(0, 0.02);
        ctx.lineTo(s * 0.07, 0.15);
        ctx.lineTo(s * 0.03, 0.14);
        ctx.closePath();
        ctx.fillStyle = '#ff6f91';
        ctx.fill();
        stroke(ctx, LINE * 0.8);
      }
      ctx.beginPath();
      ctx.arc(0, 0, 0.045, 0, Math.PI * 2);
      ctx.fillStyle = '#e94f78';
      ctx.fill();
      stroke(ctx);
      ctx.restore();
    },
  },
  {
    id: 'sakura_clip',
    name: '樱花发夹',
    slot: 'hair_side',
    emoji: '🌸',
    extentUp: 0.02,
    extentSide: 0.5,
    draw(ctx) {
      flower(ctx, 0.37, 0.17, 0.085, '#ffc2d4', '#ff8fb1', 5, true);
      flower(ctx, 0.29, 0.27, 0.06, '#ffd9e4', '#ff8fb1', 5, true);
    },
  },
  {
    id: 'angel_halo',
    name: '天使光环',
    slot: 'back_halo',
    emoji: '😇',
    behind: true,
    extentUp: 0.26,
    extentSide: 0.38,
    draw(ctx) {
      ctx.save();
      ctx.translate(0, -0.13);
      ctx.beginPath();
      ctx.ellipse(0, 0, 0.3, 0.075, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 214, 102, 0.55)';
      ctx.lineWidth = 0.09;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, 0.3, 0.075, 0, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 0.045;
      ctx.stroke();
      ctx.restore();
    },
  },
];

const BY_ID = new Map(ACCESSORIES.map((a) => [a.id, a]));

export function getAccessory(id: string | undefined | null): AccessoryDef | undefined {
  return id ? BY_ID.get(id) : undefined;
}

export function accessoriesForSlot(slot: AccessorySlot): AccessoryDef[] {
  return ACCESSORIES.filter((a) => a.slot === slot);
}

const pngCache = new Map<string, HTMLImageElement | null>();

/**
 * Draws one accessory with its anchor at (x, y) px, `w` px head width, `r` degrees tilt.
 * PNG accessories draw once their image has loaded (returns false while loading -> caller redraws later).
 */
export function drawAccessory(ctx: CanvasRenderingContext2D, def: AccessoryDef, x: number, y: number, w: number, r: number): boolean {
  ctx.save();
  if (def.behind) ctx.globalCompositeOperation = 'destination-over';
  ctx.translate(x, y);
  ctx.rotate((r * Math.PI) / 180);
  ctx.scale(w, w);
  let done = true;
  if (def.draw) {
    def.draw(ctx);
  } else if (def.png) {
    const url = assetUrl(def.png.url);
    if (!pngCache.has(url)) {
      pngCache.set(url, null);
      const img = new Image();
      img.onload = () => pngCache.set(url, img);
      img.src = url;
    }
    const img = pngCache.get(url);
    if (img) {
      const s = def.png.size;
      ctx.drawImage(img, def.png.dx - s / 2, def.png.dy - (s * img.height) / img.width / 2, s, (s * img.height) / img.width);
    } else {
      done = false;
    }
  }
  ctx.restore();
  return done;
}
