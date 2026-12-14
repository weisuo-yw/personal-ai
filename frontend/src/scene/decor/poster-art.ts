import type { HonorPlaqueState, StudyPosterState } from '@/api/types';
import { normalizePlaqueState, normalizePosterState } from '@/stores/music-learning';

/**
 * Canvas art for the learning decorations: `DECOR_study_poster` (a note's title + body, rendered as-is) and
 * `DECOR_honor_plaque` (the weekly learning star). The text layout is pure (`wrapLines`, `layoutPoster`) so it
 * can be unit-tested without a canvas; the painters only need a 2D context.
 */

export const POSTER_PX = { w: 512, h: 640 } as const;
export const PLAQUE_PX = { w: 512, h: 352 } as const;

const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Segoe UI", sans-serif';

export type Measure = (text: string) => number;

/**
 * Greedy character wrap (works for CJK and for Latin text without spaces trouble): honours `\n`, never exceeds
 * `maxLines`, and ends the last line with an ellipsis when the text was cut.
 */
export function wrapLines(measure: Measure, text: string, maxWidth: number, maxLines: number): { lines: string[]; truncated: boolean } {
  const lines: string[] = [];
  const paragraphs = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  for (const para of paragraphs) {
    let cur = '';
    for (const ch of Array.from(para)) {
      if (cur && measure(cur + ch) > maxWidth) {
        lines.push(cur);
        cur = ch === ' ' ? '' : ch;
      } else {
        cur += ch;
      }
    }
    lines.push(cur); // a blank paragraph is a blank line
  }
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  let truncated = false;
  if (lines.length > maxLines) {
    truncated = true;
    lines.length = Math.max(0, maxLines);
  }
  if (truncated && lines.length) {
    let last = lines[lines.length - 1];
    while (last.length && measure(`${last}…`) > maxWidth) last = Array.from(last).slice(0, -1).join('');
    lines[lines.length - 1] = `${last}…`;
  }
  return { lines, truncated };
}

export interface PosterLayout {
  title: string[];
  body: string[];
  bodyTruncated: boolean;
}

/** Title (max 2 lines) + body (max `bodyLines` lines) for the poster face. */
export function layoutPoster(measureTitle: Measure, measureBody: Measure, state: Pick<StudyPosterState, 'title' | 'body'>, width: number, bodyLines = 10): PosterLayout {
  const title = wrapLines(measureTitle, state.title || '（无题）', width, 2).lines;
  const body = wrapLines(measureBody, state.body || '', width, bodyLines);
  return { title, body: body.lines, bodyTruncated: body.truncated };
}

const PLATFORM_LABEL: Record<string, string> = { douyin: '抖音', tieba: '贴吧' };
const AUTHOR_NAMES: Record<string, string> = { 'claude-a': '克劳德A', 'claude-b': '克劳德B', 'gemini-c': '双子C', 'deepseek-d': '深寻D' };

export function platformLabel(platform: string): string {
  return PLATFORM_LABEL[platform] || platform || '';
}

export function authorLabel(id: string): string {
  return AUTHOR_NAMES[id] || id || '';
}

/** 0-5 stars from a 0-10 / 0-100 / 0-1 quality value. */
export function qualityStars(quality: number): number {
  if (!Number.isFinite(quality) || quality <= 0) return 0;
  const norm = quality <= 1 ? quality : quality <= 10 ? quality / 10 : quality / 100;
  return Math.max(0, Math.min(5, Math.round(norm * 5)));
}

type Ctx = CanvasRenderingContext2D;

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function paintPoster(ctx: Ctx, rawState: unknown): void {
  const s = normalizePosterState(rawState);
  const { w, h } = POSTER_PX;
  // Paper
  ctx.fillStyle = '#fbf6ea';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#efe4cc';
  ctx.fillRect(0, 0, w, 14);
  ctx.fillRect(0, h - 14, w, 14);

  const pad = 40;
  const width = w - pad * 2;
  const measure = (font: string): Measure => (t) => {
    ctx.font = font;
    return ctx.measureText(t).width;
  };
  const titleFont = `bold 38px ${FONT}`;
  const bodyFont = `25px ${FONT}`;
  const layout = layoutPoster(measure(titleFont), measure(bodyFont), s, width, 10);

  // Tag line: topic + platform
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#b4572c';
  ctx.font = `bold 22px ${FONT}`;
  const tag = [s.topic && `#${s.topic}`, platformLabel(s.platform)].filter(Boolean).join('  ·  ');
  if (tag) ctx.fillText(tag, pad, 62, width);

  let y = 112;
  ctx.fillStyle = '#292524';
  ctx.font = titleFont;
  for (const line of layout.title) {
    ctx.fillText(line, pad, y);
    y += 50;
  }
  y += 2;
  ctx.fillStyle = '#d6c7a1';
  ctx.fillRect(pad, y, width, 3);
  y += 40;
  ctx.fillStyle = '#44403c';
  ctx.font = bodyFont;
  for (const line of layout.body) {
    ctx.fillText(line, pad, y);
    y += 37;
  }

  // Footer: author + stars
  ctx.fillStyle = '#78716c';
  ctx.font = `21px ${FONT}`;
  const author = authorLabel(s.author_id);
  if (author) ctx.fillText(`— ${author} 的学习笔记`, pad, h - 40, width * 0.7);
  const stars = qualityStars(s.quality);
  if (stars > 0) {
    ctx.fillStyle = '#d97706';
    ctx.font = `22px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText('★'.repeat(stars), w - pad, h - 40);
    ctx.textAlign = 'left';
  }
}

export function paintPlaque(ctx: Ctx, rawState: unknown): void {
  const s: HonorPlaqueState = normalizePlaqueState(rawState);
  const qq = s.kind === 'qq_season';
  const { w, h } = PLAQUE_PX;
  // Wood board with a brass inlay (QQ recognition champion: slate board with a silver-blue inlay)
  ctx.fillStyle = qq ? '#2b3a4a' : '#6b4a2f';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = qq ? '#3a4d62' : '#7d5a3b';
  ctx.fillRect(10, 10, w - 20, h - 20);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  if (qq) {
    grad.addColorStop(0, '#cfe3f5');
    grad.addColorStop(0.5, '#eaf4fc');
    grad.addColorStop(1, '#9fbfdc');
  } else {
    grad.addColorStop(0, '#e9c46a');
    grad.addColorStop(0.5, '#f4d98a');
    grad.addColorStop(1, '#c99a3b');
  }
  ctx.fillStyle = grad;
  roundRect(ctx, 28, 28, w - 56, h - 56, 14);
  ctx.fill();
  ctx.strokeStyle = qq ? '#456683' : '#8a6a1f';
  ctx.lineWidth = 3;
  roundRect(ctx, 38, 38, w - 76, h - 76, 10);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const cx = w / 2;
  const maxW = w - 120;
  ctx.fillStyle = qq ? '#1f3347' : '#5b3d12';
  ctx.font = `bold 30px ${FONT}`;
  ctx.fillText(`★  ${s.title}  ★`, cx, 96, maxW);

  ctx.fillStyle = qq ? '#0f2233' : '#3b2608';
  ctx.font = `bold 58px ${FONT}`;
  ctx.fillText(s.winner_name || '虚位以待', cx, 184, maxW);

  ctx.fillStyle = qq ? '#1f3347' : '#5b3d12';
  ctx.font = `25px ${FONT}`;
  // Privacy: QQ season scores / ranks are landlord-panel only, so the public wall plaque never prints them
  const meta = qq
    ? ''
    : [s.notes > 0 && `笔记 ${s.notes} 篇`, s.score > 0 && `积分 ${Math.round(s.score * 10) / 10}`].filter(Boolean).join('   ·   ');
  if (meta) ctx.fillText(meta, cx, 236, maxW);
  ctx.font = `21px ${FONT}`;
  ctx.fillStyle = qq ? '#456683' : '#7a5a1e';
  if (s.week) ctx.fillText(s.week, cx, 286, maxW);
  ctx.textAlign = 'left';
}
