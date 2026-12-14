/**
 * Offline outfit-part segmentation of the shipped avatar sheets (see docs plan: in-place outfit looks).
 *
 *   npm.cmd run parts:avatars                      all characters, all clips, writes sheets/<clip>.parts.webp
 *   npm.cmd run parts:avatars -- --only=idle,walk  subset of clips
 *   npm.cmd run parts:avatars -- --char=claude     one character config (scripts/outfit-parts/<char>.json)
 *   npm.cmd run parts:avatars -- --review          also writes tmp/parts-review/<resident>-<clip>.png
 *   npm.cmd run parts:avatars -- --dry             review only, nothing written into public/
 *
 * Per frame: line-art bounded regions (scripts/lib/region-seg.mjs). Key frames (with seeds in the config) are
 * labelled by geodesic diffusion from the seed points ("lazy brush"). Every other frame copies labels from the
 * previous frame and from the clip's first frame by colour + position matching (window search, aligned by the
 * head anchor), votes per region, then diffuses into the rest. Line-art pixels are stored as `line` with their
 * owner part kept separately (used when a look removes a part).
 *
 * Parts sheet encoding (lossless webp, same grid as the colour sheet): R = part index + 1 (0 = transparent),
 * G = owner part index + 1, B = 0.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { LINE, MIN_REGION, diffuseLabels, frameLab, rgbToLab, segmentFrame } from './lib/region-seg.mjs';
import { stringifyManifest } from './lib/sprite-tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RES_DIR = path.join(ROOT, 'public/assets/residents');
const CFG_DIR = path.join(ROOT, 'scripts/outfit-parts');
const REVIEW_DIR = path.join(ROOT, 'tmp/parts-review');

/** Parts every character has; never recoloured by looks (line art, skin, eyes, held props, effects). */
export const COMMON_PARTS = ['line', 'skin', 'eye', 'prop', 'fx', 'other'];

/** Window search: max colour distance (Delta E) + px distance weight for a label copy */
const MATCH_MAX = 12;
const DIST_W = 0.8;
const RADIUS_PREV = 4;
const RADIUS_KEY = 6;
/** a region takes its majority label when at least this share of its matched pixels agree */
const REGION_MAJORITY = 0.6;
/** correction seeds: relabel a whole region up to this size, else a disk of this radius around the point */
const FIX_REGION_MAX = 400;
const FIX_DISK = 2;
/** correction points first clear the transferred labels within this radius (re-diffused edge-aware) */
const FIX_CLEAR = 8;

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);
const onlyClips = typeof args.only === 'string' ? new Set(args.only.split(',')) : null;
const onlyChar = typeof args.char === 'string' ? args.char : null;
const REVIEW = !!args.review || !!args.dry;
const DRY = !!args.dry;

function partNames(cfg) {
  return [...COMMON_PARTS, ...cfg.parts];
}

/**
 * Seeds of one key frame -> Int16Array of part indices (-1 = none). Each seed point marks its 3x3 fill pixels;
 * edge-aware diffusion spreads them (never whole regions: same-coloured hair and dress can share a region).
 */
function keySeeds(fr, seg, seedsByPart, names) {
  const { w, h } = fr;
  const seed = new Int16Array(w * h).fill(-1);
  for (const [part, pts] of Object.entries(seedsByPart)) {
    const idx = names.indexOf(part);
    if (idx < 0) throw new Error(`unknown part "${part}"`);
    for (const [x, y] of pts) {
      if (!fr.opaque[y * w + x]) {
        console.warn(`  seed ${part} (${x},${y}) is transparent, skipped`);
        continue;
      }
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const i = yy * w + xx;
          if (fr.opaque[i] && seg.reg[i] !== LINE) seed[i] = idx;
        }
      }
    }
  }
  return seed;
}

/**
 * Copies labels into `fr` from reference frames (`refs`: { fr, owner, dx, dy, radius }), where (dx, dy) maps a
 * target pixel to the reference (head-anchor alignment). Returns seeds for diffusion.
 */
function transferSeeds(fr, seg, refs) {
  const { w, h, lab, opaque } = fr;
  const seed = new Int16Array(w * h).fill(-1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const q = y * w + x;
      if (!opaque[q] || seg.reg[q] === LINE) continue;
      let best = MATCH_MAX,
        bestLabel = -1;
      const L = lab[q * 3],
        A = lab[q * 3 + 1],
        B = lab[q * 3 + 2];
      for (const ref of refs) {
        const cx = x + ref.dx,
          cy = y + ref.dy,
          r = ref.radius;
        for (let yy = Math.max(0, cy - r); yy <= Math.min(h - 1, cy + r); yy++) {
          for (let xx = Math.max(0, cx - r); xx <= Math.min(w - 1, cx + r); xx++) {
            const p = yy * w + xx;
            if (!ref.fr.opaque[p] || ref.line[p]) continue;
            const d = Math.hypot(ref.fr.lab[p * 3] - L, ref.fr.lab[p * 3 + 1] - A, ref.fr.lab[p * 3 + 2] - B) + DIST_W * Math.hypot(xx - cx, yy - cy);
            if (d < best) {
              best = d;
              bestLabel = ref.owner[p];
            }
          }
        }
      }
      seed[q] = bestLabel;
    }
  }
  // region vote: a clean region takes its majority label everywhere (kills salt-and-pepper mismatches)
  const votes = new Map();
  for (let i = 0; i < w * h; i++) {
    const r = seg.reg[i];
    if (r < 0 || seed[i] < 0 || seg.regions[r].n < MIN_REGION) continue;
    if (!votes.has(r)) votes.set(r, new Map());
    const m = votes.get(r);
    m.set(seed[i], (m.get(seed[i]) ?? 0) + 1);
  }
  const winner = new Map();
  for (const [r, m] of votes) {
    let total = 0,
      bestN = 0,
      bestL = -1;
    for (const [l, n] of m) {
      total += n;
      if (n > bestN) (bestN = n), (bestL = l);
    }
    if (bestN >= REGION_MAJORITY * total) winner.set(r, bestL);
  }
  for (let i = 0; i < w * h; i++) {
    const r = seg.reg[i];
    if (r >= 0 && winner.has(r)) seed[i] = winner.get(r);
  }
  return seed;
}

/**
 * Correction seeds (config `fixes`) on top of the transferred labels. A point [x, y] clears the labels around it
 * and seeds its region (when small) + a tiny disk, so diffusion redraws the boundary; a box [x0, y0, x1, y1] forces
 * every fill pixel inside. Later frames of the clip inherit the fix (it becomes the anchor reference).
 */
function applyFixes(fr, seg, seed, fixes, names) {
  const { w, h } = fr;
  const fill = (x, y, r, v) => {
    for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++)
      for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++)
        if ((xx - x) ** 2 + (yy - y) ** 2 <= r * r && fr.opaque[yy * w + xx] && seg.reg[yy * w + xx] !== LINE) seed[yy * w + xx] = v;
  };
  const entries = Object.entries(fixes).map(([part, pts]) => {
    const idx = names.indexOf(part);
    if (idx < 0) throw new Error(`unknown part "${part}"`);
    return [idx, pts];
  });
  // 1) points: forget the transferred labels around them, so diffusion re-decides the area edge-aware
  for (const [, pts] of entries) for (const pt of pts) if (pt.length === 2) fill(pt[0], pt[1], FIX_CLEAR, -1);
  // 2) paint
  for (const [idx, pts] of entries) {
    for (const pt of pts) {
      if (pt.length === 4) {
        // [x0, y0, x1, y1]: every fill pixel in the box (a pile of props, a whole sleeve)
        const [x0, y0, x1, y1] = pt;
        for (let yy = Math.max(0, y0); yy <= Math.min(h - 1, y1); yy++)
          for (let xx = Math.max(0, x0); xx <= Math.min(w - 1, x1); xx++) if (fr.opaque[yy * w + xx] && seg.reg[yy * w + xx] !== LINE) seed[yy * w + xx] = idx;
        continue;
      }
      const [x, y] = pt;
      const r = seg.reg[y * w + x];
      if (r >= 0 && seg.regions[r].n >= MIN_REGION && seg.regions[r].n <= FIX_REGION_MAX) {
        for (let i = 0; i < w * h; i++) if (seg.reg[i] === r) seed[i] = idx;
      }
      fill(x, y, FIX_DISK, idx);
    }
  }
}

function lineMask(seg) {
  const m = new Uint8Array(seg.reg.length);
  for (let i = 0; i < m.length; i++) if (seg.reg[i] === LINE) m[i] = 1;
  return m;
}

function headAt(spec, f, fallback) {
  const h = spec.head;
  if (h && h.w[f] > 0) return { cx: h.cx[f], top: h.top[f] };
  return fallback;
}

async function loadSheet(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { raw: data, width: info.width, height: info.height };
}

function frameOrigin(spec, f) {
  return [(f % spec.cols) * spec.frameW, Math.floor(f / spec.cols) * spec.frameH];
}

/** Segments one clip. Returns per-frame { owner (Int16), line (Uint8) }. */
function segmentClip(sheet, spec, clip, cfg, names, keyRef, log) {
  const out = [];
  let first = null;
  let prev = null;
  const defaultHead = headAt(spec, 0, { cx: spec.frameW / 2, top: spec.frameH * 0.2 });
  for (let f = 0; f < spec.frames; f++) {
    const [ox, oy] = frameOrigin(spec, f);
    const fr = frameLab(sheet.raw, sheet.width, ox, oy, spec.frameW, spec.frameH);
    const seg = segmentFrame(fr);
    const line = lineMask(seg);
    const seeds = cfg.seeds?.[`${clip}:${f}`];
    const fixes = cfg.fixes?.[`${clip}:${f}`];
    let seed;
    if (seeds) {
      seed = keySeeds(fr, seg, seeds, names);
    } else {
      const head = headAt(spec, f, prev?.head ?? defaultHead);
      const refs = [];
      if (prev) refs.push({ ...prev, dx: prev.head.cx - head.cx, dy: prev.head.top - head.top, radius: RADIUS_PREV });
      const key = first ?? keyRef;
      if (key && key !== prev) refs.push({ ...key, dx: key.head.cx - head.cx, dy: key.head.top - head.top, radius: RADIUS_KEY });
      if (!refs.length) throw new Error(`${clip}: frame ${f} has no seeds and no reference frame`);
      seed = transferSeeds(fr, seg, refs);
    }
    if (fixes) applyFixes(fr, seg, seed, fixes, names);
    const owner = diffuseLabels(fr, seg.reg, seed);
    // still unlabelled (an island with no seed / match at all) -> other
    const other = names.indexOf('other');
    for (let i = 0; i < owner.length; i++) if (fr.opaque[i] && owner[i] < 0) owner[i] = other;
    const head = headAt(spec, f, prev?.head ?? defaultHead);
    const cur = { fr, owner, line, head };
    // the clip's anchor reference: frame 0, then the latest key / corrected frame (a prop that appears
    // mid-clip must not be pulled back to what frame 0 had there)
    if (f === 0 || seeds || fixes) first = cur;
    prev = cur;
    out.push({ owner, line, opaque: fr.opaque });
  }
  log(`  ${clip}: ${spec.frames} frames`);
  return { frames: out, first };
}

/** Part-area jump between consecutive frames (share of opaque pixels whose label changed, aligned 1:1). */
function qaJumps(frames) {
  const jumps = [];
  for (let f = 1; f < frames.length; f++) {
    const a = frames[f - 1],
      b = frames[f];
    const countA = new Map(),
      countB = new Map();
    let total = 0;
    for (let i = 0; i < a.owner.length; i++) {
      if (a.opaque[i]) countA.set(a.owner[i], (countA.get(a.owner[i]) ?? 0) + 1);
      if (b.opaque[i]) (countB.set(b.owner[i], (countB.get(b.owner[i]) ?? 0) + 1), total++);
    }
    let diff = 0;
    for (const k of new Set([...countA.keys(), ...countB.keys()])) diff += Math.abs((countA.get(k) ?? 0) - (countB.get(k) ?? 0));
    jumps.push(total ? diff / (2 * total) : 0);
  }
  return jumps;
}

function encodeSheet(frames, spec, sheetW, sheetH, names) {
  const buf = Buffer.alloc(sheetW * sheetH * 3);
  const lineIdx = names.indexOf('line');
  frames.forEach((fr, f) => {
    const [ox, oy] = frameOrigin(spec, f);
    for (let y = 0; y < spec.frameH; y++) {
      for (let x = 0; x < spec.frameW; x++) {
        const i = y * spec.frameW + x;
        if (!fr.opaque[i]) continue;
        const o = ((oy + y) * sheetW + ox + x) * 3;
        buf[o] = (fr.line[i] ? lineIdx : fr.owner[i]) + 1;
        buf[o + 1] = fr.owner[i] + 1;
      }
    }
  });
  return buf;
}

/** Distinct false colours for the review sheets */
function partColour(idx) {
  if (idx === 0) return [20, 20, 20];
  const h = (idx * 137.508 + 20) % 360,
    s = 0.75,
    l = 0.6;
  const c = (1 - Math.abs(2 * l - 1)) * s,
    X = c * (1 - Math.abs(((h / 60) % 2) - 1)),
    m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, X, 0] : h < 120 ? [X, c, 0] : h < 180 ? [0, c, X] : h < 240 ? [0, X, c] : h < 300 ? [X, 0, c] : [c, 0, X];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

async function writeReview(resident, clip, sheet, spec, frames, names) {
  fs.mkdirSync(REVIEW_DIR, { recursive: true });
  const pick = [...new Set([0, 1, 2, 3, 4, 5, 6, 7].map((k) => Math.round((k * (spec.frames - 1)) / 7)))];
  const x0 = spec.cropX ?? 0,
    y0 = spec.cropY ?? 0,
    cw = spec.cropW ?? spec.frameW,
    ch = spec.cropH ?? spec.frameH;
  const S = 2;
  const tiles = [];
  for (const [col, f] of pick.entries()) {
    const [ox, oy] = frameOrigin(spec, f);
    const a = Buffer.alloc(cw * ch * 4),
      b = Buffer.alloc(cw * ch * 4);
    const fr = frames[f];
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const s = ((oy + y0 + y) * sheet.width + ox + x0 + x) * 4,
          o = (y * cw + x) * 4,
          i = (y0 + y) * spec.frameW + x0 + x;
        for (let k = 0; k < 4; k++) a[o + k] = sheet.raw[s + k];
        if (!fr.opaque[i]) continue;
        const [r, g, bb] = partColour(fr.line[i] ? 0 : fr.owner[i]);
        b[o] = r;
        b[o + 1] = g;
        b[o + 2] = bb;
        b[o + 3] = 255;
      }
    }
    for (const [row, buf, bg] of [
      [0, a, '#d8d8d8'],
      [1, b, '#ffffff'],
    ]) {
      tiles.push({
        input: await sharp(buf, { raw: { width: cw, height: ch, channels: 4 } }).resize(cw * S, ch * S, { kernel: 'nearest' }).flatten({ background: bg }).png().toBuffer(),
        left: col * cw * S,
        top: row * ch * S,
      });
    }
  }
  // legend
  const legend = names
    .map((n, i) => {
      const [r, g, b] = partColour(i);
      return `<rect x="${8 + (i % 8) * 120}" y="${8 + Math.floor(i / 8) * 22}" width="14" height="14" fill="rgb(${r},${g},${b})"/><text x="${26 + (i % 8) * 120}" y="${20 + Math.floor(i / 8) * 22}" font-size="13" font-family="Arial">${n}</text>`;
    })
    .join('');
  const legendH = 12 + Math.ceil(names.length / 8) * 22;
  const W = Math.max(pick.length * cw * S, 970);
  const svg = Buffer.from(`<svg width="${W}" height="${legendH}" xmlns="http://www.w3.org/2000/svg">${legend}</svg>`);
  tiles.push({ input: svg, left: 0, top: 2 * ch * S });
  await sharp({ create: { width: W, height: 2 * ch * S + legendH, channels: 3, background: '#ffffff' } })
    .composite(tiles)
    .png()
    .toFile(path.join(REVIEW_DIR, `${resident}-${clip}.png`));
}

async function run() {
  const cfgFiles = fs.readdirSync(CFG_DIR).filter((f) => f.endsWith('.json'));
  for (const file of cfgFiles) {
    const cfg = JSON.parse(fs.readFileSync(path.join(CFG_DIR, file), 'utf8'));
    if (onlyChar && cfg.character !== onlyChar) continue;
    const names = partNames(cfg);
    const srcManifestFile = path.join(RES_DIR, cfg.source, 'manifest.json');
    const srcManifest = JSON.parse(fs.readFileSync(srcManifestFile, 'utf8'));
    console.log(`${cfg.character} (${cfg.source}) parts: ${names.join(', ')}`);
    const keyClip = Object.keys(cfg.seeds)[0].split(':')[0];
    const clips = Object.keys(srcManifest.actions).filter((c) => !onlyClips || onlyClips.has(c) || c === keyClip);
    // key clip first so other clips can borrow its first frame as reference
    clips.sort((a, b) => (a === keyClip ? -1 : b === keyClip ? 1 : 0));
    let keyRef = null;
    const results = {};
    for (const clip of clips) {
      const spec = srcManifest.actions[clip];
      const sheetFile = path.join(RES_DIR, cfg.source, 'sheets', `${clip}.webp`);
      const sheet = await loadSheet(sheetFile);
      const { frames, first } = segmentClip(sheet, spec, clip, cfg, names, keyRef, console.log);
      if (clip === keyClip) keyRef = { fr: first.fr, owner: first.owner, line: first.line, head: first.head };
      const jumps = qaJumps(frames);
      const maxJump = Math.max(0, ...jumps);
      const bad = jumps.map((j, i) => [i + 1, j]).filter(([, j]) => j > 0.08);
      console.log(`    max part-area jump ${(maxJump * 100).toFixed(1)}%${bad.length ? `, frames over 8%: ${bad.map(([f]) => f).join(' ')}` : ''}`);
      results[clip] = { frames, sheet, spec, jumps };
      if (REVIEW && (!onlyClips || onlyClips.has(clip))) await writeReview(cfg.source, clip, sheet, spec, frames, names);
    }
    if (DRY) continue;
    // stats per part: median L of its fill pixels over the key clip (reference lightness for recolouring)
    const partStats = partLightness(results[keyClip], names);
    for (const resident of cfg.residents) {
      const manifestFile = path.join(RES_DIR, resident, 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
      for (const [clip, r] of Object.entries(results)) {
        if (!manifest.actions[clip]) continue;
        const dst = path.join(RES_DIR, resident, 'sheets', `${clip}.parts.webp`);
        const buf = encodeSheet(r.frames, r.spec, r.sheet.width, r.sheet.height, names);
        await sharp(buf, { raw: { width: r.sheet.width, height: r.sheet.height, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(dst);
        const base = manifest.actions[clip].url.replace(/\.webp$/, '.parts.webp');
        manifest.actions[clip].partsUrl = base;
        manifest.actions[clip].partsQA = Math.round(Math.max(0, ...r.jumps) * 1000) / 1000;
      }
      manifest.parts = names;
      manifest.partStats = partStats;
      fs.writeFileSync(manifestFile, stringifyManifest(manifest) + '\n');
      console.log(`  wrote ${resident}: ${Object.keys(results).length} parts sheets`);
    }
  }
}

function partLightness(result, names) {
  const samples = names.map(() => []);
  const { frames, sheet, spec } = result;
  frames.forEach((fr, f) => {
    if (f % 4) return;
    const [ox, oy] = frameOrigin(spec, f);
    for (let y = 0; y < spec.frameH; y++) {
      for (let x = 0; x < spec.frameW; x++) {
        const i = y * spec.frameW + x;
        if (!fr.opaque[i] || fr.line[i]) continue;
        const s = ((oy + y) * sheet.width + ox + x) * 4;
        samples[fr.owner[i]].push(rgbToLab(sheet.raw[s], sheet.raw[s + 1], sheet.raw[s + 2]));
      }
    }
  });
  // CIE Lab medians per part: the recolouring reference (its shading is measured against L)
  const stats = {};
  names.forEach((n, i) => {
    const v = samples[i];
    if (!v.length) return;
    const med = (k) => {
      const a = v.map((p) => p[k]).sort((x, y) => x - y);
      return Math.round(a[a.length >> 1] * 10) / 10;
    };
    stats[n] = { L: med(0), a: med(1), b: med(2) };
  });
  return stats;
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
