/**
 * Imports full outfit packs (alternate-clothes sprite sheets) for the AI residents.
 *
 *   npm.cmd run import:outfits                 import every pack under OUTFITS_DIR
 *   npm.cmd run import:outfits -- --fixture    build + import the dev-only "test-tint" pack (pipeline check)
 *   npm.cmd run import:outfits -- --remove=id  delete an imported outfit (all residents) + update the indexes
 *
 * Source layout (see docs/outfit-pack-spec.md):
 *   <OUTFITS_DIR>/<角色>/<outfitId>/outfit.json   { id, name, character, hides?, tags? }
 *   <OUTFITS_DIR>/<角色>/<outfitId>/<action>.webp  8 columns x N rows of 640x360 frames, 12 fps, transparent
 *   <OUTFITS_DIR>/<角色>/<outfitId>/portrait.webp  optional
 *
 * Output: public/assets/residents/<residentId>/outfits/<outfitId>/{manifest.json, sheets/*.webp, portrait.webp}
 * and public/assets/residents/<residentId>/outfits/index.json.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { analyzeHeadAnchors } from './lib/head-anchor.mjs';
import {
  CLAUDE_B_RECOLOR,
  analyzeSheet,
  loadSheetFile,
  recolorHair,
  stringifyManifest,
  writeWebp,
} from './lib/sprite-tools.mjs';

const OUTFITS_DIR = process.env.OUTFITS_DIR || './assets-source/outfits';
const LIBRARY_DIR = process.env.VIDEOCLIPS_ASSETS_DIR || './assets-source';
const OUT_ROOT = path.resolve('public/assets/residents');
const arg = (name) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const FIXTURE = Boolean(arg('fixture'));
const REMOVE = arg('remove')?.split('=')[1] || null;

/** Source frame format every pack must use (matches the aigengtu desktop-pet sheets) */
const SRC_COLS = 8;
const SRC_FRAME_W = 640;
const SRC_FRAME_H = 360;
const SRC_FPS = 12;
/** Share of semi-transparent edge pixels that must be chroma green before the despill kicks in */
const SPILL_RATIO = 0.08;

const CORE_ACTIONS = ['idle', 'walk', 'speak', 'sleep', 'work'];
/** Mirrors CLIP_FALLBACK in src/scene/avatar/wardrobe.ts (outfit packs are no longer used by the runtime) */
const ACTION_FALLBACK = {
  focused: 'work', phone: 'work', clean: 'work', coffee: 'idle', eat: 'idle', sleepy: 'sleep', happy: 'speak',
  smug: 'speak', rich: 'speak', clicked: 'speak', annoyed: 'idle', panic: 'idle', shamed: 'idle', rage: 'idle',
  sigh: 'idle', stretch: 'idle', rain: 'idle',
};
const KNOWN_ACTIONS = new Set([...CORE_ACTIONS, ...Object.keys(ACTION_FALLBACK)]);
const ACCESSORY_FORCE_HIDE = new Set(['rain']);
const SLOTS = new Set(['head_top', 'hair_side', 'back_halo']);

/** Character folder / outfit.json `character` -> residents wearing that art (claude-b = hair recolour) */
const CHARACTER_RESIDENTS = {
  'Claude娘': ['claude-a', 'claude-b'],
  claude: ['claude-a', 'claude-b'],
  'Gemini娘': ['gemini-c'],
  gemini: ['gemini-c'],
  'DeepSeek娘': ['deepseek-d'],
  deepseek: ['deepseek-d'],
};

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readJson(p, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * Keyed backgrounds leave green fringes on semi-transparent edge pixels. If more than SPILL_RATIO of the edge pixels
 * are clearly green, pull G down to max(R, B) on every semi-transparent pixel (classic despill).
 */
function despillGreen(raw) {
  let edge = 0;
  let green = 0;
  for (let i = 0; i < raw.length; i += 4) {
    const a = raw[i + 3];
    if (a <= 24 || a >= 230) continue;
    edge++;
    // chroma-key green only (teal / mint hair keeps B close to G and is left alone)
    const g = raw[i + 1];
    if (g > raw[i] + 40 && g > raw[i + 2] + 40 && g > 1.4 * Math.max(raw[i], raw[i + 2])) green++;
  }
  const ratio = edge ? green / edge : 0;
  if (ratio <= SPILL_RATIO) return ratio;
  for (let i = 0; i < raw.length; i += 4) {
    const a = raw[i + 3];
    if (a === 0 || a >= 250) continue;
    const cap = Math.max(raw[i], raw[i + 2]);
    if (raw[i + 1] > cap) raw[i + 1] = cap;
  }
  return ratio;
}

/** Reads the grid from the image size (no aigengtu manifest entry for custom packs). */
async function sheetMeta(file) {
  const { width, height } = await sharp(file, { limitInputPixels: false }).metadata();
  if (width !== SRC_COLS * SRC_FRAME_W || !height || height % SRC_FRAME_H !== 0) {
    throw new Error(
      `${path.basename(file)}: expected ${SRC_COLS} columns of ${SRC_FRAME_W}x${SRC_FRAME_H} frames ` +
        `(width ${SRC_COLS * SRC_FRAME_W}, height a multiple of ${SRC_FRAME_H}), got ${width}x${height}`,
    );
  }
  const rows = height / SRC_FRAME_H;
  return { cols: SRC_COLS, rows, frames: SRC_COLS * rows, fps: SRC_FPS, frameW: SRC_FRAME_W, frameH: SRC_FRAME_H, packId: 'outfit' };
}

async function writeIndex(residentId) {
  const dir = path.join(OUT_ROOT, residentId, 'outfits');
  let ids = [];
  try {
    ids = (await fs.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return;
  }
  const outfits = [];
  for (const id of ids.sort()) {
    const m = await readJson(path.join(dir, id, 'manifest.json'));
    if (!m?.actions?.idle) continue;
    outfits.push({
      id,
      name: m.outfitName || id,
      ...(m.portraitUrl && m.portraitUrl.includes('/outfits/') ? { portraitUrl: m.portraitUrl } : {}),
      ...(m.hides?.length ? { hides: m.hides } : {}),
      ...(m.dev ? { dev: true } : {}),
    });
  }
  await fs.writeFile(path.join(dir, 'index.json'), stringifyManifest({ outfits }), 'utf8');
  console.log(`[${residentId}] outfits/index.json: ${outfits.map((o) => o.id).join(', ') || '(none)'}`);
}

async function importPack(packDir, characterFolder) {
  const info = await readJson(path.join(packDir, 'outfit.json'));
  if (!info?.id || !/^[a-z0-9][a-z0-9_-]*$/.test(info.id)) {
    throw new Error(`${packDir}: outfit.json needs an "id" of lowercase letters, digits, - or _`);
  }
  const residents = CHARACTER_RESIDENTS[info.character] || CHARACTER_RESIDENTS[characterFolder];
  if (!residents) throw new Error(`${packDir}: unknown character "${info.character || characterFolder}"`);
  const hides = (info.hides || []).filter((s) => SLOTS.has(s));

  const files = (await fs.readdir(packDir)).filter((f) => f.endsWith('.webp') || f.endsWith('.png'));
  const sheets = {};
  for (const f of files) {
    const action = path.basename(f, path.extname(f));
    if (action === 'portrait') continue;
    if (!KNOWN_ACTIONS.has(action)) {
      console.warn(`  skip ${f}: not a known action name (${[...KNOWN_ACTIONS].join(', ')})`);
      continue;
    }
    sheets[action] = path.join(packDir, f);
  }
  const missingCore = CORE_ACTIONS.filter((a) => !sheets[a]);
  if (missingCore.length) throw new Error(`${packDir}: missing core actions ${missingCore.join(', ')}`);

  // Default outfit of the first resident = height / tilt reference so the outfit never changes her size
  const base = await readJson(path.join(OUT_ROOT, residents[0], 'manifest.json'));
  if (!base?.actions?.idle) throw new Error(`${residents[0]}: run npm.cmd run import:avatars first (no default manifest)`);
  const baseIdleH = base.actions.idle.effectiveHeightPx;
  const tiltBaseline = base.headTiltBaseline ?? 0;

  const order = ['idle', ...Object.keys(sheets).filter((a) => a !== 'idle')];
  const outDirs = Object.fromEntries(residents.map((id) => [id, path.join(OUT_ROOT, id, 'outfits', info.id)]));
  for (const dir of Object.values(outDirs)) {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(path.join(dir, 'sheets'), { recursive: true });
  }

  const actions = {};
  let packFoot = null;
  let packHeadW = null;
  let scaleCorrection = 1;
  for (const action of order) {
    const meta = await sheetMeta(sheets[action]);
    const sheet = await loadSheetFile(sheets[action], meta);
    const spill = despillGreen(sheet.raw);
    const crop = analyzeSheet(sheet.raw, sheet.info.width, sheet.layout);
    if (action === 'idle') {
      packHeadW = analyzeHeadAnchors(sheet.raw, sheet.info.width, sheet.layout).widthMedian;
      packFoot = crop.footBottomRatio;
      scaleCorrection = Math.min(1.25, Math.max(0.8, baseIdleH / Math.max(1, crop.effectiveHeightPx)));
    }
    // One pack = one rig: share idle's ground line and scale on every clip (no pops between clips)
    crop.footBottomRatio = packFoot;
    const head = analyzeHeadAnchors(sheet.raw, sheet.info.width, sheet.layout, {
      tiltBaseline,
      forceHide: ACCESSORY_FORCE_HIDE.has(action),
      widthRef: packHeadW,
    });
    const { sampled, ...cropMeta } = crop;
    for (const residentId of residents) {
      const raw = residentId === 'claude-b' ? Buffer.from(sheet.raw) : sheet.raw;
      if (residentId === 'claude-b') recolorHair(raw, CLAUDE_B_RECOLOR);
      await writeWebp(raw, sheet.info, path.join(outDirs[residentId], 'sheets', `${action}.webp`));
    }
    actions[action] = {
      ...sheet.layout,
      ...cropMeta,
      scaleCorrection: Number(scaleCorrection.toFixed(3)),
      source: path.relative(path.dirname(packDir), sheets[action]).replace(/\\/g, '/'),
      accessoryMode: head.accessoryMode,
      head: head.head,
    };
    console.log(
      `  ${action.padEnd(8)} ${sheet.layout.frames}f crop ${crop.cropX},${crop.cropY} ${crop.cropW}x${crop.cropH} ` +
        `scale ${scaleCorrection.toFixed(3)} accessories ${head.accessoryMode}${spill > SPILL_RATIO ? ` (despilled ${(spill * 100).toFixed(0)}% green edge)` : ''}`,
    );
  }

  const actionAliases = {};
  for (const [action, fallback] of Object.entries(ACTION_FALLBACK)) {
    if (!actions[action]) actionAliases[action] = actions[fallback] ? fallback : 'idle';
  }

  const portraitSrc = (await exists(path.join(packDir, 'portrait.webp')))
    ? path.join(packDir, 'portrait.webp')
    : (await exists(path.join(packDir, 'portrait.png')))
      ? path.join(packDir, 'portrait.png')
      : null;

  for (const residentId of residents) {
    const def = await readJson(path.join(OUT_ROOT, residentId, 'manifest.json'));
    let portraitUrl = def?.portraitUrl;
    if (portraitSrc) {
      const { data, info: pInfo } = await sharp(portraitSrc).resize({ width: 520, withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      if (residentId === 'claude-b') recolorHair(data, CLAUDE_B_RECOLOR);
      await sharp(data, { raw: { width: pInfo.width, height: pInfo.height, channels: 4 } })
        .webp({ quality: 86 })
        .toFile(path.join(outDirs[residentId], 'portrait.webp'));
      portraitUrl = `/assets/residents/${residentId}/outfits/${info.id}/portrait.webp`;
    }
    const manifest = {
      residentId,
      displayName: def?.displayName || residentId,
      accentColor: def?.accentColor,
      worldHeight: def?.worldHeight ?? 1.55,
      bubbleY: def?.bubbleY ?? 1.71,
      portraitUrl,
      ...(def?.variant ? { variant: def.variant } : {}),
      outfitId: info.id,
      outfitName: info.name || info.id,
      ...(hides.length ? { hides } : {}),
      ...(info.tags?.length ? { tags: info.tags } : {}),
      ...(info.dev ? { dev: true } : {}),
      headTiltBaseline: tiltBaseline,
      ...(packHeadW ? { headWidthRef: Math.round(packHeadW) } : {}),
      actionAliases,
      actions: Object.fromEntries(
        Object.entries(actions).map(([a, spec]) => [a, { url: `/assets/residents/${residentId}/outfits/${info.id}/sheets/${a}.webp`, ...spec }]),
      ),
    };
    await fs.writeFile(path.join(outDirs[residentId], 'manifest.json'), stringifyManifest(manifest), 'utf8');
    await writeIndex(residentId);
  }
}

/**
 * Dev-only pipeline check: Claude娘's core clips from the sprite library with her orange tones pushed to
 * teal, written as a source pack into the OS temp dir (nothing large lands in the repo).
 */
async function buildFixture() {
  const root = path.join(os.tmpdir(), 'terrarium-outfit-fixture');
  const dir = path.join(root, 'Claude娘', 'test-tint');
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const Q = 'Q版桌宠精灵表/Claude娘';
  const src = {
    idle: `${Q}/待机_待机呼吸休闲.webp`,
    walk: `${Q}/移动_原地左转奔跑.webp`,
    speak: `${Q}/点击回应_点击回应-元气挥手.webp`,
    sleep: `${Q}/待机_原地小憩沉眠.webp`,
    work: `${Q}/工作状态_写代码.webp`,
  };
  const tint = { ...CLAUDE_B_RECOLOR, hueHalfWidth: 40, targetHue: 175, satMul: 0.9, minSat: [0.12, 0.25], maxLight: [0.86, 0.94] };
  for (const [action, rel] of Object.entries(src)) {
    const file = path.join(LIBRARY_DIR, rel);
    if (!(await exists(file))) throw new Error(`fixture source missing: ${file}`);
    const img = sharp(file, { limitInputPixels: false });
    const { width, height } = await img.metadata();
    // keep 15 rows (120 frames) like the default import
    const rows = Math.min(15, Math.floor(height / SRC_FRAME_H));
    const { data, info } = await img
      .extract({ left: 0, top: 0, width, height: rows * SRC_FRAME_H })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    recolorHair(data, tint);
    await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .webp({ quality: 88, alphaQuality: 95, effort: 3 })
      .toFile(path.join(dir, `${action}.webp`));
    console.log(`fixture ${action} <- ${rel}`);
  }
  await fs.writeFile(
    path.join(dir, 'outfit.json'),
    JSON.stringify({ id: 'test-tint', name: '测试染色', character: 'Claude娘', dev: true, tags: ['fixture'] }, null, 2),
  );
  return root;
}

async function removeOutfit(id) {
  const residents = (await fs.readdir(OUT_ROOT, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const residentId of residents) {
    const dir = path.join(OUT_ROOT, residentId, 'outfits', id);
    if (await exists(dir)) {
      await fs.rm(dir, { recursive: true, force: true });
      console.log(`[${residentId}] removed outfit ${id}`);
      await writeIndex(residentId);
    }
  }
}

async function main() {
  if (REMOVE) {
    await removeOutfit(REMOVE);
    return;
  }
  const root = FIXTURE ? await buildFixture() : OUTFITS_DIR;
  if (!(await exists(root))) {
    console.log(`No outfit packs at ${root} (set OUTFITS_DIR or see docs/outfit-pack-spec.md).`);
    return;
  }
  let ok = 0;
  let failed = 0;
  for (const character of await fs.readdir(root)) {
    const charDir = path.join(root, character);
    if (!(await fs.stat(charDir)).isDirectory()) continue;
    for (const pack of await fs.readdir(charDir)) {
      const packDir = path.join(charDir, pack);
      if (!(await fs.stat(packDir)).isDirectory()) continue;
      console.log(`[${character}/${pack}]`);
      try {
        await importPack(packDir, character);
        ok++;
      } catch (err) {
        failed++;
        console.error(`  FAILED: ${err.message}`);
      }
    }
  }
  console.log(`Imported ${ok} outfit pack(s)${failed ? `, ${failed} failed` : ''}.`);
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
