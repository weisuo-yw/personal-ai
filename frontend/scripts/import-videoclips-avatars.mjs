import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { analyzeHeadAnchors } from './lib/head-anchor.mjs';
import { CLAUDE_B_RECOLOR, analyzeSheet, loadSheetFile, recolorHair, stringifyManifest, writeWebp } from './lib/sprite-tools.mjs';

const SOURCE_ROOT = process.env.VIDEOCLIPS_ASSETS_DIR || './assets-source';
const OUT_ROOT = path.resolve('public/assets/residents');
/**
 * `--only=shamed,rage` re-imports just those actions and merges them into the existing manifests
 * (portraits and the other sheets are left untouched). Without it every sheet is rebuilt.
 */
const ONLY_ARG = process.argv.find((a) => a.startsWith('--only='));
const ONLY = ONLY_ARG
  ? new Set(ONLY_ARG.slice('--only='.length).split(',').map((x) => x.trim()).filter(Boolean))
  : null;

const Q = 'Q版桌宠精灵表';

/**
 * Each action lists candidate source sheets in preference order. The first candidate that exists both in
 * manifest.json and on disk wins; an action with no surviving candidate is left out (the billboard then
 * falls back to idle), so nothing here is trusted blindly.
 */
const RESIDENT_SOURCES = [
  {
    residentId: 'claude-a',
    displayName: '克劳德A',
    accentColor: '#e8834a',
    worldHeight: 1.55,
    portrait: '立绘与合照/Claude娘/official_portrait_claude.webp',
    sheets: {
      idle: `${Q}/Claude娘/待机_待机呼吸休闲.webp`,
      walk: `${Q}/Claude娘/移动_原地左转奔跑.webp`,
      sleep: `${Q}/Claude娘/待机_原地小憩沉眠.webp`,
      work: `${Q}/Claude娘/工作状态_写代码.webp`,
      focused: `${Q}/Claude娘/工作状态_工作状态-思考冒泡.webp`,
      coffee: `${Q}/Claude娘/吃喝_闻咖啡豆.webp`,
      eat: `${Q}/Claude娘/吃喝_吃午餐.webp`,
      happy: `${Q}/Claude娘/点击回应_点击回应-开心跃动.webp`,
      smug: `${Q}/Claude娘/工作状态_工作状态-雀跃庆祝.webp`,
      annoyed: `${Q}/Claude娘/点击回应_点击回应-傲娇生气.webp`,
      panic: `${Q}/Claude娘/情绪反应_被吓一跳.webp`,
      sleepy: `${Q}/Claude娘/日常起居_哈欠连天.webp`,
      speak: `${Q}/Claude娘/点击回应_点击回应-元气挥手.webp`,
      clean: `${Q}/Claude娘/工作状态_工作状态-忙碌点按.webp`,
      shamed: `${Q}/Claude娘/吃喝_偷吃零食被抓住.webp`,
      rage: `${Q}/Claude娘/玩耍_玩游戏气急败坏.webp`,
      phone: [`${Q}/Claude娘/工作状态_工作状态-忙碌点按.webp`, `${Q}/Claude娘/碎碎念_碎碎念-对屏碎碎念.webp`],
      clicked: [`${Q}/Claude娘/点击回应_点击回应-害羞惊讶.webp`, `${Q}/Claude娘/点击回应_点击回应-挠痒咯咯笑.webp`],
      stretch: [`${Q}/Claude娘/日常起居_超大伸懒腰.webp`],
      sigh: [`${Q}/Claude娘/工作状态_工作状态-垂头叹气冒汗.webp`, `${Q}/Claude娘/余额_余额-袋空如洗.webp`],
      rich: [`${Q}/Claude娘/余额_余额-金袋叮当.webp`, `${Q}/Claude娘/工作状态_工作状态-雀跃庆祝.webp`],
      rain: [`${Q}/Claude娘/时节_撑透明小伞.webp`, `${Q}/Claude娘/时节_接雨滴.webp`],
    },
  },
  {
    residentId: 'gemini-c',
    displayName: '双子C',
    accentColor: '#4c9aff',
    worldHeight: 1.55,
    portrait: '立绘与合照/Gemini娘/official_portrait_gemini.webp',
    sheets: {
      idle: `${Q}/Gemini娘/待机_待机呼吸休闲.webp`,
      walk: `${Q}/Gemini娘/移动_原地左转奔跑.webp`,
      sleep: `${Q}/Gemini娘/待机_原地小憩沉眠.webp`,
      work: `${Q}/Gemini娘/工作状态_写代码.webp`,
      focused: `${Q}/Gemini娘/工作状态_工作状态-思考冒泡.webp`,
      coffee: `${Q}/Gemini娘/吃喝_大口吃零食.webp`,
      eat: `${Q}/Gemini娘/吃喝_吃午餐.webp`,
      happy: `${Q}/Gemini娘/点击回应_点击回应-开心跃动.webp`,
      smug: `${Q}/Gemini娘/工作状态_工作状态-雀跃庆祝.webp`,
      annoyed: `${Q}/Gemini娘/点击回应_点击回应-傲娇生气.webp`,
      panic: `${Q}/Gemini娘/情绪反应_被吓一跳.webp`,
      sleepy: `${Q}/Gemini娘/日常起居_哈欠连天.webp`,
      speak: `${Q}/Gemini娘/点击回应_点击回应-元气挥手.webp`,
      clean: `${Q}/Gemini娘/碎碎念_碎碎念-擦桌碎碎念.webp`,
      shamed: `${Q}/Gemini娘/吃喝_偷吃零食被抓住.webp`,
      rage: `${Q}/Gemini娘/玩耍_玩游戏气急败坏.webp`,
      phone: [`${Q}/Gemini娘/工作状态_工作状态-忙碌点按.webp`, `${Q}/Gemini娘/碎碎念_碎碎念-对屏碎碎念.webp`],
      clicked: [`${Q}/Gemini娘/点击回应_点击回应-害羞惊讶.webp`, `${Q}/Gemini娘/点击回应_点击回应-挠痒咯咯笑.webp`],
      stretch: [`${Q}/Gemini娘/日常起居_超大伸懒腰.webp`],
      sigh: [`${Q}/Gemini娘/工作状态_工作状态-垂头叹气冒汗.webp`, `${Q}/Gemini娘/余额_余额-袋空如洗.webp`],
      rich: [`${Q}/Gemini娘/余额_余额-金袋叮当.webp`, `${Q}/Gemini娘/工作状态_工作状态-雀跃庆祝.webp`],
      // Gemini娘 has no rain / umbrella sheet: candidates are checked anyway, otherwise rain falls back to idle
      rain: [`${Q}/Gemini娘/时节_撑透明小伞.webp`, `${Q}/Gemini娘/时节_接雨滴.webp`],
    },
  },
  {
    residentId: 'deepseek-d',
    displayName: '深寻D',
    accentColor: '#36c2a8',
    worldHeight: 1.55,
    portrait: '立绘与合照/DeepSeek娘/official_portrait_deepseek.webp',
    sheets: {
      idle: `${Q}/DeepSeek娘_经典包/待机_待机呼吸休闲.webp`,
      walk: `${Q}/DeepSeek娘_经典包/移动_原地左转奔跑.webp`,
      sleep: `${Q}/DeepSeek娘_经典包/小动作_原地小憩沉眠.webp`,
      work: `${Q}/DeepSeek娘_经典包/小动作_写代码.webp`,
      focused: `${Q}/DeepSeek娘_经典包/工作状态_工作状态-思考冒泡.webp`,
      coffee: `${Q}/DeepSeek娘_新动作包/吃喝_手冲咖啡.webp`,
      eat: `${Q}/DeepSeek娘_经典包/吃什么_大口吃零食.webp`,
      happy: `${Q}/DeepSeek娘_经典包/点击回应_点击回应-开心跃动.webp`,
      smug: `${Q}/DeepSeek娘_经典包/工作状态_工作状态-雀跃庆祝.webp`,
      annoyed: `${Q}/DeepSeek娘_经典包/点击回应_点击回应-傲娇生气.webp`,
      panic: `${Q}/DeepSeek娘_经典包/小动作_被吓一跳.webp`,
      sleepy: `${Q}/DeepSeek娘_经典包/小动作_哈欠连天.webp`,
      speak: `${Q}/DeepSeek娘_经典包/点击回应_点击回应-元气挥手.webp`,
      clean: `${Q}/DeepSeek娘_经典包/碎碎念_碎碎念-擦桌碎碎念.webp`,
      shamed: `${Q}/DeepSeek娘_经典包/小动作_偷吃零食被抓住.webp`,
      rage: `${Q}/DeepSeek娘_经典包/玩耍_玩游戏气急败坏.webp`,
      phone: [`${Q}/DeepSeek娘_经典包/工作状态_工作状态-忙碌点按.webp`, `${Q}/DeepSeek娘_新动作包/娱乐休闲_熬夜刷手机.webp`],
      clicked: [`${Q}/DeepSeek娘_经典包/点击回应_点击回应-害羞惊讶.webp`, `${Q}/DeepSeek娘_经典包/点击回应_点击回应-挠痒咯咯笑.webp`],
      stretch: [`${Q}/DeepSeek娘_经典包/日常起居_超大伸懒腰.webp`, `${Q}/DeepSeek娘_经典包/小动作_超大伸懒腰.webp`],
      sigh: [`${Q}/DeepSeek娘_经典包/工作状态_工作状态-垂头叹气冒汗.webp`, `${Q}/DeepSeek娘_经典包/余额_余额-袋空如洗.webp`],
      rich: [`${Q}/DeepSeek娘_经典包/余额_余额-金袋叮当.webp`, `${Q}/DeepSeek娘_经典包/工作状态_工作状态-雀跃庆祝.webp`],
      rain: [`${Q}/DeepSeek娘_经典包/时节_撑透明小伞.webp`, `${Q}/DeepSeek娘_新动作包/情绪反应_被雨淋.webp`],
    },
  },
];

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Picks the first candidate that is listed in manifest.json (with spriteMeta) AND present on disk. */
async function resolveSheet(candidates, metaMap) {
  const list = Array.isArray(candidates) ? candidates : [candidates];
  for (const rel of list) {
    const item = metaMap.get(rel);
    if (!item?.spriteMeta) continue;
    if (!(await fileExists(path.join(SOURCE_ROOT, rel)))) continue;
    return rel;
  }
  return null;
}

/** Clips whose prop sits over the head (umbrella): never draw head accessories on them */
const ACCESSORY_FORCE_HIDE = new Set(['rain']);

/** Resizes the source sheet and returns the raw RGBA plus layout info (nothing written yet). */
async function loadSheet(srcRelPath, metaMap) {
  return loadSheetFile(path.join(SOURCE_ROOT, srcRelPath), metaMap.get(srcRelPath).spriteMeta);
}


async function main() {
  const manifestRaw = await fs.readFile(path.join(SOURCE_ROOT, 'manifest.json'), 'utf8');
  const manifestJson = JSON.parse(manifestRaw);
  const metaMap = new Map(manifestJson.items.map((x) => [x.localPath, x]));

  const claudeBDir = path.join(OUT_ROOT, 'claude-b');
  const claudeBSheets = path.join(claudeBDir, 'sheets');
  await fs.mkdir(claudeBSheets, { recursive: true });

  const manifests = {};
  const missing = [];

  for (const resident of RESIDENT_SOURCES) {
    const resDir = path.join(OUT_ROOT, resident.residentId);
    const sheetsDir = path.join(resDir, 'sheets');
    await fs.mkdir(sheetsDir, { recursive: true });

    let previous = null;
    if (ONLY) {
      try {
        previous = JSON.parse(await fs.readFile(path.join(resDir, 'manifest.json'), 'utf8'));
      } catch {
        previous = null;
      }
    }
    if (!ONLY || !previous) {
      await sharp(path.join(SOURCE_ROOT, resident.portrait))
        .resize({ width: 520, withoutEnlargement: true })
        .webp({ quality: 86 })
        .toFile(path.join(resDir, 'portrait.webp'));
    }

    const actions = previous && ONLY ? { ...previous.actions } : {};
    const packs = {};
    // idle first: it defines the reference standing height + pack for scaleCorrection
    const order = ['idle', ...Object.keys(resident.sheets).filter((a) => a !== 'idle')];
    let idleRef = previous?.actions?.idle
      ? {
          height: previous.actions.idle.effectiveHeightPx,
          pack: previous.idlePack || '',
          foot: previous.actions.idle.footBottomRatio,
          tilt: previous.headTiltBaseline ?? 0,
          headW: previous.headWidthRef ?? null,
        }
      : null;

    for (const actionName of order) {
      const isWanted = !ONLY || !previous || ONLY.has(actionName) || (actionName === 'idle' && !idleRef);
      if (!isWanted) continue;
      const rel = await resolveSheet(resident.sheets[actionName], metaMap);
      if (!rel) {
        missing.push(`${resident.residentId}.${actionName}`);
        delete actions[actionName];
        console.warn(`[${resident.residentId}] ${actionName}: no candidate in manifest/disk -> falls back to idle`);
        continue;
      }
      const sheet = await loadSheet(rel, metaMap);
      const crop = analyzeSheet(sheet.raw, sheet.info.width, sheet.layout);
      if (actionName === 'idle') {
        const idleHead = analyzeHeadAnchors(sheet.raw, sheet.info.width, sheet.layout);
        idleRef = {
          height: crop.effectiveHeightPx,
          pack: sheet.packId,
          foot: crop.footBottomRatio,
          tilt: idleHead.tiltMedian,
          headW: idleHead.widthMedian,
        };
      }
      // Per-frame head anchors for accessories (hats / ears / clips); tilt relative to idle's resting tilt
      const headInfo = analyzeHeadAnchors(sheet.raw, sheet.info.width, sheet.layout, {
        tiltBaseline: idleRef?.tilt ?? 0,
        forceHide: ACCESSORY_FORCE_HIDE.has(actionName),
        widthRef: idleRef?.headW ?? null,
      });

      // Same pack = same rig, camera and drawing scale: share idle's ground line so switching clips never
      // pops the feet, and keep scale 1.0 (stretching / dozing are real pose changes).
      // A different pack may be drawn at another scale: match its opening stance height to idle's.
      let scaleCorrection = 1;
      const samePack = !idleRef || !sheet.packId || !idleRef.pack || sheet.packId === idleRef.pack;
      if (samePack && idleRef?.foot) {
        crop.footBottomRatio = idleRef.foot;
      } else if (idleRef && crop.effectiveHeightPx > 0) {
        scaleCorrection = Math.min(1.25, Math.max(0.8, idleRef.height / crop.effectiveHeightPx));
      }
      packs[actionName] = sheet.packId;

      const dstFile = path.join(sheetsDir, `${actionName}.webp`);
      await writeWebp(sheet.raw, sheet.info, dstFile);
      const { sampled, ...cropMeta } = crop;
      actions[actionName] = {
        url: `/assets/residents/${resident.residentId}/sheets/${actionName}.webp`,
        ...sheet.layout,
        ...cropMeta,
        scaleCorrection: Number(scaleCorrection.toFixed(3)),
        source: rel,
        accessoryMode: headInfo.accessoryMode,
        head: headInfo.head,
      };
      console.log(
        `[${resident.residentId}] ${actionName.padEnd(8)} ${sheet.layout.frames}f crop ${crop.cropX},${crop.cropY} ${crop.cropW}x${crop.cropH} ` +
          `foot ${crop.footBottomRatio} h ${crop.effectiveHeightPx}px scale ${scaleCorrection.toFixed(3)} (${sampled} frames sampled)`,
      );

      if (resident.residentId === 'claude-a') {
        recolorHair(sheet.raw);
        await writeWebp(sheet.raw, sheet.info, path.join(claudeBSheets, `${actionName}.webp`));
      }
    }

    const outManifest = {
      residentId: resident.residentId,
      displayName: resident.displayName,
      accentColor: resident.accentColor,
      worldHeight: resident.worldHeight,
      bubbleY: Number((resident.worldHeight + 0.16).toFixed(2)),
      portraitUrl: `/assets/residents/${resident.residentId}/portrait.webp`,
      idlePack: idleRef?.pack || '',
      headTiltBaseline: Number((idleRef?.tilt ?? 0).toFixed(2)),
      ...(idleRef?.headW ? { headWidthRef: Math.round(idleRef.headW) } : {}),
      actions,
    };

    await fs.writeFile(path.join(resDir, 'manifest.json'), stringifyManifest(outManifest), 'utf8');
    manifests[resident.residentId] = outManifest;
  }

  // claude-b: claude-a's rig with an offline selective hair recolour (sheets/claude-b/*) + upright B badge
  const claudeA = manifests['claude-a'];
  const bActions = {};
  for (const [name, spec] of Object.entries(claudeA.actions)) {
    if (!(await fileExists(path.join(claudeBSheets, `${name}.webp`)))) continue;
    bActions[name] = { ...spec, url: `/assets/residents/claude-b/sheets/${name}.webp` };
  }
  const claudeBManifest = {
    ...claudeA,
    residentId: 'claude-b',
    displayName: '克劳德B',
    accentColor: '#7c6ee6',
    actions: bActions,
    variant: {
      badge: 'B',
      accentColor: '#7c6ee6',
      recolor: { from: 'orange hair', toHue: CLAUDE_B_RECOLOR.targetHue },
    },
  };
  await fs.writeFile(path.join(claudeBDir, 'manifest.json'), stringifyManifest(claudeBManifest), 'utf8');
  console.log(`[claude-b] ${Object.keys(bActions).length} recoloured sheets (hair -> hue ${CLAUDE_B_RECOLOR.targetHue})`);
  if (missing.length) console.log(`Fell back to idle (no source sheet): ${missing.join(', ')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
