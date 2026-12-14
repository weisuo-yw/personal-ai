/**
 * Recomputes per-frame head anchors (for accessory overlays) from the sheets that are already shipped in
 * public/assets/residents/<id>/ (default outfit + every imported outfit pack), without touching the
 * webp files. `npm.cmd run import:avatars` / `import:outfits` compute the same data while importing;
 * this script is the quick refresh after tuning scripts/lib/head-anchor.mjs.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { analyzeHeadAnchors } from './lib/head-anchor.mjs';
import { stringifyManifest } from './lib/sprite-tools.mjs';

const ROOT = path.resolve('public/assets/residents');
const FORCE_HIDE = new Set(['rain']);

async function readJson(p) {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'));
  } catch {
    return null;
  }
}

/** url "/assets/residents/x/sheets/a.webp" -> file under public/ */
const urlToFile = (url) => path.resolve('public', url.replace(/^\//, ''));

async function processManifest(file, baseline) {
  const manifest = await readJson(file);
  if (!manifest?.actions) return null;
  let tilt = baseline;
  let widthRef = null;
  const names = ['idle', ...Object.keys(manifest.actions).filter((a) => a !== 'idle')];
  for (const name of names) {
    const spec = manifest.actions[name];
    if (!spec) continue;
    const { data, info } = await sharp(urlToFile(spec.url)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (name === 'idle') {
      const idle = analyzeHeadAnchors(data, info.width, spec);
      if (tilt == null) tilt = idle.tiltMedian;
      widthRef = idle.widthMedian;
    }
    const res = analyzeHeadAnchors(data, info.width, spec, { tiltBaseline: tilt ?? 0, forceHide: FORCE_HIDE.has(name), widthRef });
    spec.head = res.head;
    spec.accessoryMode = res.accessoryMode;
    console.log(`${path.relative(ROOT, file)} ${name.padEnd(8)} ${res.accessoryMode} jump ${res.jumpRatio.toFixed(3)}`);
  }
  manifest.headTiltBaseline = Number((tilt ?? 0).toFixed(2));
  if (widthRef) manifest.headWidthRef = Math.round(widthRef);
  await fs.writeFile(file, stringifyManifest(manifest), 'utf8');
  return tilt;
}

async function main() {
  const residents = (await fs.readdir(ROOT, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const id of residents) {
    const tilt = await processManifest(path.join(ROOT, id, 'manifest.json'), null);
    const outfitsDir = path.join(ROOT, id, 'outfits');
    let outfits = [];
    try {
      outfits = (await fs.readdir(outfitsDir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      outfits = [];
    }
    // Outfit packs keep the default outfit's resting tilt so hats sit the same way in every outfit
    for (const o of outfits) await processManifest(path.join(outfitsDir, o, 'manifest.json'), tilt);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
