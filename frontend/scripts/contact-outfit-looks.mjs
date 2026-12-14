/**
 * QA contact sheet: one look applied to frames of every clip of a resident (to spot mis-segmented parts).
 *
 *   node --experimental-strip-types scripts/contact-outfit-looks.mjs --resident=deepseek-d --look=plaid_academy [--frames=0,60]
 *
 * Writes tmp/looks-contact/<resident>-<look>.png: per clip, original and look side by side for each frame.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { applyLook, compileLook } from '../src/scene/avatar/recolor.ts';
import { getLook } from '../src/scene/avatar/looks.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const resident = args.resident ?? 'claude-a';
const look = getLook(resident, args.look);
if (!look) throw new Error(`unknown look ${args.look} for ${resident}`);
const FRAMES = (args.frames ?? '0,60').split(',').map(Number);
const S = Number(args.scale ?? 1);
const clipsArg = args.clips ? new Set(args.clips.split(',')) : null;
const dir = path.join(ROOT, 'public/assets/residents', resident);
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const compiled = compileLook(look.parts, manifest.parts, manifest.partStats);

async function raw(file) {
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

const tiles = [];
const CELL_W = 220,
  CELL_H = 180;
const clips = Object.entries(manifest.actions).filter(([c, s]) => s.partsUrl && (!clipsArg || clipsArg.has(c)));
const perRow = Math.max(1, Math.floor(1800 / (CELL_W * S * FRAMES.length * 2)));
let i = 0;
for (const [clip, spec] of clips) {
  const color = await raw(path.join(dir, 'sheets', `${clip}.webp`));
  const parts = await raw(path.join(dir, 'sheets', `${clip}.parts.webp`));
  const w = Math.min(spec.cropW, CELL_W),
    h = Math.min(spec.cropH, CELL_H);
  const x0 = spec.cropX + Math.max(0, (spec.cropW - w) >> 1),
    y0 = spec.cropY;
  const col = i % perRow,
    row = Math.floor(i / perRow);
  FRAMES.forEach((f0, k) => {
    const f = Math.min(f0, spec.frames - 1);
    const a = cut(color, spec, f, x0, y0, w, h);
    const b = a.slice();
    applyLook(b, cut(parts, spec, f, x0, y0, w, h), w, h, compiled, { ox: spec.frameW / 2 - x0, oy: spec.frameH * spec.footBottomRatio - y0, unit: manifest.headWidthRef ?? 90, seed: f });
    for (const [j, buf] of [a, b].entries()) {
      tiles.push({
        buf,
        w,
        h,
        left: (col * FRAMES.length * 2 + k * 2 + j) * CELL_W * S,
        top: row * (CELL_H + 16) * S + 16,
      });
    }
  });
  tiles.push({ label: `${clip} (qa ${spec.partsQA})`, left: col * FRAMES.length * 2 * CELL_W * S + 4, top: row * (CELL_H + 16) * S });
  i++;
}
const rows = Math.ceil(clips.length / perRow);
const W = perRow * FRAMES.length * 2 * CELL_W * S,
  H = rows * (CELL_H + 16) * S + 16;
const comps = [];
for (const t of tiles) {
  if (t.label) {
    comps.push({ input: Buffer.from(`<svg width="400" height="16" xmlns="http://www.w3.org/2000/svg"><text x="0" y="13" font-size="13" font-family="Arial">${t.label}</text></svg>`), left: t.left, top: t.top });
    continue;
  }
  comps.push({
    input: await sharp(Buffer.from(t.buf.buffer), { raw: { width: t.w, height: t.h, channels: 4 } }).resize(t.w * S, t.h * S, { kernel: 'nearest' }).flatten({ background: '#d4d4d4' }).png().toBuffer(),
    left: t.left,
    top: t.top,
  });
}
const out = path.join(ROOT, 'tmp/looks-contact');
fs.mkdirSync(out, { recursive: true });
const file = path.join(out, `${resident}-${look.id}.png`);
await sharp({ create: { width: W, height: H, channels: 3, background: '#ffffff' } }).composite(comps).png().toFile(file);
console.log(path.relative(ROOT, file));
