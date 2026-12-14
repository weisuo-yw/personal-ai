import fs from 'node:fs/promises';
import sharp from 'sharp';

/** Pixels with alpha above this count as "character" when measuring bounding boxes */
export const ALPHA_ON = 24;
/** Uniformly sampled frames per sheet (first + last always included), plus the motion-extreme frames */
const SAMPLE_FRAMES = 14;
/** Safety margin around the union bbox, in output pixels (frame is 320x180) */
const CROP_MARGIN = 4;
export const MAX_ROWS = 15;
export const TARGET_SCALE = 0.5;

/**
 * claude-b: same rig as claude-a, but only the saturated orange hair (and orange trims) is moved to a cool
 * lavender-violet. Skin (very light), the cream dress (low saturation) and dark outlines keep their colour.
 */
export const CLAUDE_B_RECOLOR = {
  sourceHue: 18,
  hueHalfWidth: 18,
  hueFeather: 12,
  targetHue: 262,
  satMul: 0.66,
  lightLift: 0.035,
  minSat: [0.28, 0.42],
  minLight: [0.08, 0.16],
  maxLight: [0.7, 0.8],
};

/** Per-frame alpha bbox. `step` > 1 gives a cheap coarse scan used to locate motion-extreme frames. */
function frameBBox(raw, sheetW, frameW, frameH, cols, frameIdx, step = 1) {
  const ox = (frameIdx % cols) * frameW;
  const oy = Math.floor(frameIdx / cols) * frameH;
  let x0 = frameW;
  let y0 = frameH;
  let x1 = -1;
  let y1 = -1;
  let footY = -1;
  for (let y = 0; y < frameH; y += step) {
    const row = (oy + y) * sheetW;
    let count = 0;
    for (let x = 0; x < frameW; x += step) {
      if (raw[(row + ox + x) * 4 + 3] > ALPHA_ON) {
        count++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }
    if (count > 0) {
      if (y < y0) y0 = y;
      y1 = y;
    }
    // A foot row needs a few solid pixels, so a stray speck doesn't drag the anchor down
    if (count >= 3) footY = y;
  }
  if (x1 < 0) return null;
  return { x0, y0, x1, y1, footY: footY >= 0 ? footY : y1 };
}

/** Ignore alpha islands smaller than this (stray specks, far-flung crumbs) when measuring the crop */
const MIN_ISLAND_PX = 12;

/**
 * Full-resolution frame analysis via connected components: bbox of every island big enough to matter
 * (hands, props, effects) and the bbox of the largest island (the body), whose bottom is the ground line.
 */
function frameIslands(raw, sheetW, frameW, frameH, cols, frameIdx) {
  const ox = (frameIdx % cols) * frameW;
  const oy = Math.floor(frameIdx / cols) * frameH;
  const n = frameW * frameH;
  const label = new Int32Array(n);
  const solid = (i) => raw[((oy + Math.floor(i / frameW)) * sheetW + ox + (i % frameW)) * 4 + 3] > ALPHA_ON;
  const stack = new Int32Array(n);
  let next = 0;
  const all = { x0: frameW, y0: frameH, x1: -1, y1: -1 };
  let body = null;
  for (let start = 0; start < n; start++) {
    if (label[start] || !solid(start)) continue;
    next++;
    let sp = 0;
    stack[sp++] = start;
    label[start] = next;
    let area = 0;
    let x0 = frameW;
    let y0 = frameH;
    let x1 = -1;
    let y1 = -1;
    while (sp > 0) {
      const i = stack[--sp];
      const x = i % frameW;
      const y = (i - x) / frameW;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const nb = [x > 0 ? i - 1 : -1, x < frameW - 1 ? i + 1 : -1, y > 0 ? i - frameW : -1, y < frameH - 1 ? i + frameW : -1];
      for (const j of nb) {
        if (j >= 0 && !label[j] && solid(j)) {
          label[j] = next;
          stack[sp++] = j;
        }
      }
    }
    if (area >= MIN_ISLAND_PX) {
      all.x0 = Math.min(all.x0, x0);
      all.y0 = Math.min(all.y0, y0);
      all.x1 = Math.max(all.x1, x1);
      all.y1 = Math.max(all.y1, y1);
    }
    if (!body || area > body.area) body = { area, x0, y0, x1, y1 };
  }
  if (all.x1 < 0 || !body) return null;
  return { ...all, body };
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[idx];
}

/**
 * Union alpha bbox over 12-16 frames: SAMPLE_FRAMES uniform frames (incl. first + last) plus the frames
 * where the motion reaches furthest left / right / up / down (found by a coarse scan of every frame).
 */
export function analyzeSheet(raw, sheetW, { cols, frames, frameW, frameH }) {
  const picked = new Set();
  for (let i = 0; i < SAMPLE_FRAMES; i++) {
    picked.add(Math.round((i * (frames - 1)) / (SAMPLE_FRAMES - 1)));
  }
  const extremes = { minX: [Infinity, 0], maxX: [-Infinity, 0], minY: [Infinity, 0], maxY: [-Infinity, 0] };
  for (let f = 0; f < frames; f++) {
    const b = frameBBox(raw, sheetW, frameW, frameH, cols, f, 2);
    if (!b) continue;
    if (b.x0 < extremes.minX[0]) extremes.minX = [b.x0, f];
    if (b.x1 > extremes.maxX[0]) extremes.maxX = [b.x1, f];
    if (b.y0 < extremes.minY[0]) extremes.minY = [b.y0, f];
    if (b.y1 > extremes.maxY[0]) extremes.maxY = [b.y1, f];
  }
  for (const [, f] of Object.values(extremes)) picked.add(f);

  let ux0 = frameW;
  let uy0 = frameH;
  let ux1 = 0;
  let uy1 = 0;
  const feet = [];
  for (const f of picked) {
    const b = frameIslands(raw, sheetW, frameW, frameH, cols, f);
    if (!b) continue;
    ux0 = Math.min(ux0, b.x0);
    uy0 = Math.min(uy0, b.y0);
    ux1 = Math.max(ux1, b.x1);
    uy1 = Math.max(uy1, b.y1);
    feet.push(b.body.y1);
  }
  if (!feet.length) {
    return { cropX: 0, cropY: 0, cropW: frameW, cropH: frameH, footBottomRatio: 0.9, effectiveHeightPx: frameH, sampled: 0 };
  }
  // Every clip opens on the neutral standing pose: frame 0's body is the stance used for scale matching
  const first = frameIslands(raw, sheetW, frameW, frameH, cols, 0);

  const cropX = Math.max(0, ux0 - CROP_MARGIN);
  const cropY = Math.max(0, uy0 - CROP_MARGIN);
  const cropW = Math.min(frameW, ux1 + 1 + CROP_MARGIN) - cropX;
  const cropH = Math.min(frameH, uy1 + 1 + CROP_MARGIN) - cropY;
  // Ground line from the body island only (props / crumbs on the floor don't count); median over samples
  const footRow = percentile(feet, 0.5);
  return {
    cropX,
    cropY,
    cropW,
    cropH,
    footBottomRatio: Number(((footRow + 1) / frameH).toFixed(4)),
    effectiveHeightPx: first ? first.body.y1 - first.body.y0 + 1 : frameH,
    sampled: picked.size,
  };
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function rgbToHsl(r, g, b) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, Math.min(1, s), l];
}

function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const k = Math.floor(h / 60) % 6;
  const [r, g, b] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][k];
  return [r + m, g + m, b + m];
}

/** Selective HSL hue swap of the hair band, feathered so there are no hard mask edges. Mutates `raw`. */
export function recolorHair(raw, cfg = CLAUDE_B_RECOLOR) {
  const shift = cfg.targetHue - cfg.sourceHue;
  for (let i = 0; i < raw.length; i += 4) {
    if (raw[i + 3] < 8) continue;
    const [h, s, l] = rgbToHsl(raw[i] / 255, raw[i + 1] / 255, raw[i + 2] / 255);
    const hd = Math.min(Math.abs(h - cfg.sourceHue), 360 - Math.abs(h - cfg.sourceHue));
    const w =
      (1 - smooth(cfg.hueHalfWidth, cfg.hueHalfWidth + cfg.hueFeather, hd)) *
      smooth(cfg.minSat[0], cfg.minSat[1], s) *
      smooth(cfg.minLight[0], cfg.minLight[1], l) *
      (1 - smooth(cfg.maxLight[0], cfg.maxLight[1], l));
    if (w <= 0.001) continue;
    const [r, g, b] = hslToRgb((h + shift + 360) % 360, Math.min(1, s * cfg.satMul), Math.min(1, l + cfg.lightLift));
    raw[i] = Math.round(raw[i] * (1 - w) + r * 255 * w);
    raw[i + 1] = Math.round(raw[i + 1] * (1 - w) + g * 255 * w);
    raw[i + 2] = Math.round(raw[i + 2] * (1 - w) + b * 255 * w);
  }
}

/**
 * Loads a source sheet (full path + its spriteMeta), resizes to TARGET_SCALE and caps at MAX_ROWS.
 * Returns the raw RGBA plus layout info (nothing written yet).
 */
export async function loadSheetFile(srcFull, meta) {
  const cols = meta.cols;
  const rows = Math.min(meta.rows, MAX_ROWS);
  const frames = Math.min(meta.frames, cols * rows);
  const frameW = Math.round(meta.frameW * TARGET_SCALE);
  const frameH = Math.round(meta.frameH * TARGET_SCALE);

  let pipeline = sharp(srcFull, { limitInputPixels: false });
  if (meta.rows > MAX_ROWS) {
    pipeline = pipeline.extract({ left: 0, top: 0, width: cols * meta.frameW, height: rows * meta.frameH });
  }
  const { data, info } = await pipeline
    .resize(cols * frameW, rows * frameH, { kernel: sharp.kernel.lanczos3 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return {
    raw: data,
    info,
    layout: { cols, rows, frames, fps: meta.fps || 12, frameW, frameH },
    packId: meta.packId || '',
  };
}

export async function writeWebp(raw, info, dstFile) {
  const buf = await sharp(raw, { raw: { width: info.width, height: info.height, channels: 4 } })
    .webp({ quality: 82, effort: 4, alphaQuality: 90 })
    .toBuffer();
  await fs.writeFile(dstFile, buf);
}

/** Pretty JSON, but numeric arrays (per-frame head anchors) stay on one line */
export function stringifyManifest(obj) {
  return JSON.stringify(obj, null, 2).replace(/\[\s*(-?[\d.]+(?:,\s*-?[\d.]+)*)\s*\]/g, (_, body) => `[${body.replace(/\s+/g, '')}]`);
}
