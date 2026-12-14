/**
 * Per-frame head anchors for accessory overlays (hats, cat ears, hair clips, halos).
 *
 * Works on a raw RGBA sprite sheet (any frame size). For every frame we look only at the body island
 * (largest connected alpha component, so floating props / effects are ignored) and measure:
 *   top: first row (from the top) that is mostly head, i.e. whose longest solid run is >= 35% of the head
 *        width, so a raised hand / ahoge / falling leaf above the head is skipped;
 *   cx:  centroid of the longest run per row over the upper head band (hands beside the head are other runs);
 *   w:   head width (widest longest-run in the band);
 *   r:   tilt (deg) from the left/right silhouette top heights, relative to the resident's idle baseline.
 * Values are median-filtered over 3 frames (clips loop) and stored as integers in *frame* pixels.
 */

const ALPHA_ON = 24;
/** Longest-run width (fraction of head width) that counts as "the head has started" */
const HEAD_ROW_FRACTION = 0.5;
/** The head band is the top `HEAD_BAND` of the head width, measured from the head top */
const HEAD_BAND = 0.55;
const MAX_TILT_DEG = 12;
/** body bbox wider than this x its height = lying down: no accessory on that frame */
const LYING_ASPECT = 1.45;
/** a clip with more than this share of lying frames hides accessories entirely */
const MAX_LYING_SHARE = 0.3;

/** Largest connected component (4-neighbour) of one frame, as a Uint8Array mask (frameW*frameH). */
function bodyMask(raw, sheetW, frameW, frameH, ox, oy) {
  const n = frameW * frameH;
  const solid = new Uint8Array(n);
  for (let y = 0; y < frameH; y++) {
    const row = (oy + y) * sheetW + ox;
    for (let x = 0; x < frameW; x++) {
      if (raw[(row + x) * 4 + 3] > ALPHA_ON) solid[y * frameW + x] = 1;
    }
  }
  const label = new Int32Array(n);
  const stack = new Int32Array(n);
  let next = 0;
  let best = 0;
  let bestArea = 0;
  for (let start = 0; start < n; start++) {
    if (!solid[start] || label[start]) continue;
    next++;
    let sp = 0;
    stack[sp++] = start;
    label[start] = next;
    let area = 0;
    while (sp > 0) {
      const i = stack[--sp];
      area++;
      const x = i % frameW;
      if (x > 0 && solid[i - 1] && !label[i - 1]) (label[i - 1] = next), (stack[sp++] = i - 1);
      if (x < frameW - 1 && solid[i + 1] && !label[i + 1]) (label[i + 1] = next), (stack[sp++] = i + 1);
      if (i >= frameW && solid[i - frameW] && !label[i - frameW]) (label[i - frameW] = next), (stack[sp++] = i - frameW);
      if (i < n - frameW && solid[i + frameW] && !label[i + frameW]) (label[i + frameW] = next), (stack[sp++] = i + frameW);
    }
    if (area > bestArea) {
      bestArea = area;
      best = next;
    }
  }
  if (!best) return null;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (label[i] === best) mask[i] = 1;
  return mask;
}

/** Longest solid run of one mask row: [start, end] inclusive, or null. */
function longestRun(mask, frameW, y) {
  let bestS = -1;
  let bestE = -2;
  let s = -1;
  const base = y * frameW;
  for (let x = 0; x <= frameW; x++) {
    const on = x < frameW && mask[base + x];
    if (on && s < 0) s = x;
    if (!on && s >= 0) {
      if (x - 1 - s > bestE - bestS) {
        bestS = s;
        bestE = x - 1;
      }
      s = -1;
    }
  }
  return bestS < 0 ? null : [bestS, bestE];
}

/** Raw (unfiltered) anchor of one frame, or null when the frame is empty. */
export function measureHead(raw, sheetW, frameW, frameH, cols, frameIdx) {
  const ox = (frameIdx % cols) * frameW;
  const oy = Math.floor(frameIdx / cols) * frameH;
  const mask = bodyMask(raw, sheetW, frameW, frameH, ox, oy);
  if (!mask) return null;

  let y0 = -1;
  let y1 = -1;
  let bx0 = frameW;
  let bx1 = -1;
  const runs = new Array(frameH);
  for (let y = 0; y < frameH; y++) {
    runs[y] = longestRun(mask, frameW, y);
    if (runs[y]) {
      if (y0 < 0) y0 = y;
      y1 = y;
      for (let x = 0; x < frameW; x++) {
        if (mask[y * frameW + x]) {
          if (x < bx0) bx0 = x;
          break;
        }
      }
      for (let x = frameW - 1; x >= 0; x--) {
        if (mask[y * frameW + x]) {
          if (x > bx1) bx1 = x;
          break;
        }
      }
    }
  }
  if (y0 < 0) return null;
  const bodyH = y1 - y0 + 1;
  const bodyW = bx1 - bx0 + 1;

  // Head width estimate: widest run in the upper half of the body (chibi heads are the widest part there)
  let headW = 0;
  for (let y = y0; y < y0 + bodyH * 0.5; y++) if (runs[y]) headW = Math.max(headW, runs[y][1] - runs[y][0] + 1);
  if (headW < 4) return null;

  const runLen = (y) => (runs[y] ? runs[y][1] - runs[y][0] + 1 : 0);
  const findTop = (from) => {
    let y = from;
    while (y < y1 && runLen(y) < headW * HEAD_ROW_FRACTION) y++;
    return y;
  };
  let top = findTop(y0);
  // An effect touching the head (heart, "!" mark, lightbulb) joins the body island through a thin pinch:
  // a short blob (< half a head) on top, a neck, then a head-wide run right after it.
  for (let y = top + 1; y <= Math.min(y1, top + headW * 0.5); y++) {
    if (runLen(y) >= headW * 0.3) continue;
    const after = findTop(y);
    if (after - y <= headW * 0.25) top = after;
    break;
  }

  const bandEnd = Math.min(y1, Math.round(top + headW * HEAD_BAND));
  let sx = 0;
  let sn = 0;
  let w = 0;
  for (let y = top; y <= bandEnd; y++) {
    const r = runs[y];
    if (!r) continue;
    const len = r[1] - r[0] + 1;
    sx += ((r[0] + r[1]) / 2) * len;
    sn += len;
    w = Math.max(w, len);
  }
  // Centre from the crown rows only: hair streaming sideways (running) starts lower than the crown
  const crownEnd = Math.min(bandEnd, top + Math.max(2, Math.round(headW * 0.14)));
  let cxSum = 0;
  let cxN = 0;
  for (let y = top; y <= crownEnd; y++) {
    if (!runs[y]) continue;
    cxSum += (runs[y][0] + runs[y][1]) / 2;
    cxN++;
  }
  const cx = cxN ? cxSum / cxN : sn ? sx / sn : (runs[top][0] + runs[top][1]) / 2;

  // Tilt: compare where the silhouette starts in two columns either side of the centre
  const probe = Math.max(2, Math.round(w * 0.28));
  const colTop = (x) => {
    const xi = Math.round(x);
    if (xi < 0 || xi >= frameW) return null;
    for (let y = top; y <= bandEnd; y++) if (mask[y * frameW + xi]) return y;
    return null;
  };
  const yl = colTop(cx - probe);
  const yr = colTop(cx + probe);
  const tilt = yl != null && yr != null ? (Math.atan2(yr - yl, probe * 2) * 180) / Math.PI : 0;

  // Lying / crawling / tumbling: the body is much wider than tall, "top" is her back, not her head
  const valid = bodyW <= bodyH * LYING_ASPECT && w >= frameW * 0.12;
  return { top, cx, w, r: tilt, bodyTop: y0, bodyBottom: y1, valid };
}

/** Median of a frame and its valid neighbours (clips loop, so the ends wrap). */
function median3(arr, valid, i) {
  const n = arr.length;
  const vals = [arr[i]];
  const p = (i - 1 + n) % n;
  const q = (i + 1) % n;
  if (valid[p]) vals.push(arr[p]);
  if (valid[q]) vals.push(arr[q]);
  vals.sort((a, b) => a - b);
  return vals.length === 2 ? (vals[0] + vals[1]) / 2 : vals[Math.floor(vals.length / 2)];
}

/**
 * Anchors for every frame of a sheet + whether accessories should be hidden for this clip.
 * Frames where she lies / tumbles get w = 0 (the runtime skips accessories on them).
 * `tiltBaseline` (deg) is subtracted from r: pass the idle clip's median tilt so asymmetric hair
 * (side buns, ahoge) does not tilt every hat.
 * `widthRef` = the resident's idle head width (px): clamps the per-frame width (flying hair) and flags
 * too-narrow frames (effects on the head) for interpolation.
 * Returns { head: {top, cx, w, r}, accessoryMode, tiltMedian, widthMedian, jumpRatio, lyingShare }.
 */
export function analyzeHeadAnchors(
  raw,
  sheetW,
  { cols, frames, frameW, frameH },
  { tiltBaseline = 0, forceHide = false, widthRef = null } = {},
) {
  const meas = [];
  for (let f = 0; f < frames; f++) meas.push(measureHead(raw, sheetW, frameW, frameH, cols, f));
  const valid = meas.map((m) => !!m?.valid);
  // Reference head width: the resident's idle head (passed in), else this clip's median
  const validW = meas.filter((m, i) => valid[i]).map((m) => m.w).sort((a, b) => a - b);
  const ref = widthRef || validW[Math.floor(validW.length / 2)] || frameW / 4;
  // Too-narrow "heads" are effects stuck on top (heart, "!"): interpolate those frames from good neighbours
  const good = meas.map((m, i) => valid[i] && m.w >= ref * 0.7);
  const goodIdx = good.map((g, i) => (g ? i : -1)).filter((i) => i >= 0);
  for (let i = 0; i < frames; i++) {
    if (!valid[i] || good[i] || !goodIdx.length) continue;
    const prev = [...goodIdx].reverse().find((j) => j < i) ?? goodIdx[goodIdx.length - 1];
    const next = goodIdx.find((j) => j > i) ?? goodIdx[0];
    const span = (next - prev + frames) % frames || 1;
    const t = ((i - prev + frames) % frames) / span;
    const a = meas[prev];
    const b = meas[next];
    meas[i] = { ...meas[i], top: a.top + (b.top - a.top) * t, cx: a.cx + (b.cx - a.cx) * t, w: a.w + (b.w - a.w) * t, r: a.r + (b.r - a.r) * t };
  }
  // Long hair flying sideways widens the measured head: keep the hat at head size
  for (const m of meas) if (m) m.w = Math.max(ref * 0.85, Math.min(ref * 1.15, m.w));
  // Invalid frames borrow the nearest previous valid measurement (values unused at runtime, keeps arrays dense)
  let last = meas.find((m) => m?.valid) || meas.find(Boolean) || { top: 0, cx: frameW / 2, w: frameW / 4, r: 0 };
  const filled = meas.map((m, f) => {
    if (valid[f]) last = m;
    return valid[f] ? m : last;
  });
  const keys = ['top', 'cx', 'w', 'r'];
  const head = {};
  for (const k of keys) {
    const series = filled.map((m) => m[k]);
    head[k] = series.map((_, i) => median3(series, valid, i));
  }
  const validTilts = head.r.filter((_, f) => valid[f]).sort((a, b) => a - b);
  const tiltMedian = validTilts[Math.floor(validTilts.length / 2)] || 0;
  head.r = head.r.map((r) => Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, r - tiltBaseline)));

  // Stability: share of consecutive valid frames whose anchor jumps by more than 40% of the head width
  let jumps = 0;
  let pairs = 0;
  for (let f = 1; f < frames; f++) {
    if (!valid[f] || !valid[f - 1]) continue;
    pairs++;
    const d = Math.hypot(head.cx[f] - head.cx[f - 1], head.top[f] - head.top[f - 1]);
    if (d > 0.4 * Math.max(head.w[f], head.w[f - 1])) jumps++;
  }
  const jumpRatio = pairs ? jumps / pairs : 0;
  const lyingShare = frames ? valid.filter((v) => !v).length / frames : 0;
  const hide = forceHide || jumpRatio > 0.1 || lyingShare > MAX_LYING_SHARE;

  const out = Object.fromEntries(keys.map((k) => [k, head[k].map((v) => (k === 'r' ? Math.round(v * 10) / 10 : Math.round(v)))]));
  out.w = out.w.map((w, f) => (valid[f] ? w : 0));
  return {
    head: out,
    accessoryMode: hide ? 'hide' : 'show',
    tiltMedian,
    widthMedian: ref,
    jumpRatio,
    lyingShare,
  };
}
