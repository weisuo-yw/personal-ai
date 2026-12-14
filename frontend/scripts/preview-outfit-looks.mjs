/**
 * Renders before/after sheets of the in-place outfit looks (src/scene/avatar/looks.ts) on the shipped sprites:
 * rows = default + every look of the resident, columns = sample frames of idle / walk.
 *
 *   node --experimental-strip-types scripts/preview-outfit-looks.mjs [--out=tmp/looks-preview]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { applyLook, compileLook } from '../src/scene/avatar/recolor.ts';
import { looksFor } from '../src/scene/avatar/looks.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RES_DIR = path.join(ROOT, 'public/assets/residents');
const outArg = process.argv.find((a) => a.startsWith('--out='));
const OUT = path.resolve(ROOT, outArg ? outArg.slice(6) : 'tmp/looks-preview');
const SAMPLES = [
  ['idle', 0],
  ['idle', 60],
  ['walk', 0],
  ['walk', 90],
];
const S = 3;

async function rgba(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width };
}

function cut(sheet, spec, f, x0, y0, w, h) {
  const ox = (f % spec.cols) * spec.frameW + x0,
    oy = Math.floor(f / spec.cols) * spec.frameH + y0;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(sheet.data.subarray(((oy + y) * sheet.width + ox) * 4, ((oy + y) * sheet.width + ox + w) * 4), y * w * 4);
  return out;
}

fs.mkdirSync(OUT, { recursive: true });
for (const resident of ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d']) {
  const manifest = JSON.parse(fs.readFileSync(path.join(RES_DIR, resident, 'manifest.json'), 'utf8'));
  if (!manifest.parts) {
    console.warn(`${resident}: no parts yet (run parts:avatars)`);
    continue;
  }
  const looks = [null, ...looksFor(resident)];
  // one crop box for all samples so the row stays aligned
  const box = { x0: 1e9, y0: 1e9, x1: 0, y1: 0 };
  for (const [clip] of SAMPLES) {
    const s = manifest.actions[clip];
    box.x0 = Math.min(box.x0, s.cropX);
    box.y0 = Math.min(box.y0, s.cropY);
    box.x1 = Math.max(box.x1, s.cropX + s.cropW);
    box.y1 = Math.max(box.y1, s.cropY + s.cropH);
  }
  const w = box.x1 - box.x0,
    h = box.y1 - box.y0;
  const tiles = [];
  const sheets = {};
  for (const [clip] of SAMPLES) {
    if (sheets[clip]) continue;
    const dir = path.join(RES_DIR, resident, 'sheets');
    sheets[clip] = { color: await rgba(path.join(dir, `${clip}.webp`)), parts: await rgba(path.join(dir, `${clip}.parts.webp`)) };
  }
  for (const [row, look] of looks.entries()) {
    const compiled = look ? compileLook(look.parts, manifest.parts, manifest.partStats) : null;
    for (const [col, [clip, f]] of SAMPLES.entries()) {
      const spec = manifest.actions[clip];
      const px = cut(sheets[clip].color, spec, f, box.x0, box.y0, w, h);
      if (compiled) {
        const parts = cut(sheets[clip].parts, spec, f, box.x0, box.y0, w, h);
        // same anchor as the runtime (look-painter.ts): cell centre on the ground line
        applyLook(px, parts, w, h, compiled, { ox: spec.frameW / 2 - box.x0, oy: spec.frameH * spec.footBottomRatio - box.y0, unit: manifest.headWidthRef ?? 90, seed: f });
      }
      tiles.push({
        input: await sharp(Buffer.from(px.buffer), { raw: { width: w, height: h, channels: 4 } }).resize(w * S, h * S, { kernel: 'nearest' }).flatten({ background: '#dcdcdc' }).png().toBuffer(),
        left: 110 + col * w * S,
        top: row * h * S,
      });
    }
    const label = look ? look.name : '原版';
    tiles.push({
      input: Buffer.from(`<svg width="110" height="${h * S}" xmlns="http://www.w3.org/2000/svg"><text x="8" y="${(h * S) / 2}" font-size="20" font-family="Microsoft YaHei, SimHei, sans-serif">${label}</text></svg>`),
      left: 0,
      top: row * h * S,
    });
  }
  const file = path.join(OUT, `${resident}.png`);
  await sharp({ create: { width: 110 + SAMPLES.length * w * S, height: looks.length * h * S, channels: 3, background: '#dcdcdc' } })
    .composite(tiles)
    .png()
    .toFile(file);
  console.log(`${resident}: ${looks.length - 1} looks -> ${path.relative(ROOT, file)}`);
}
