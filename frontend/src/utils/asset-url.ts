/**
 * Resolves a public asset path against Vite's BASE_URL so the same code works for the admin site
 * (base "/") and the Wallpaper Engine bundle (base "./", loaded from file://).
 * Accepts "/assets/x.webp", "assets/x.webp" or absolute http(s)/data URLs (returned unchanged).
 */
export function assetUrl(path: string): string {
  if (!path) return path;
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  const base = import.meta.env.BASE_URL || '/';
  const clean = path.replace(/^\.?\/+/, '');
  return `${base.endsWith('/') ? base : `${base}/`}${clean}`;
}

/** Portrait path for a resident or town NPC (claude-b temporarily borrows claude-a's art behind a slight desaturation filter until her own full-body portrait exists — see docs/characters/ayan-claude-b-character-sheet.md; qwen/barista_01 uses npc art). */
export function portraitUrlFor(residentId: string): string {
  if (residentId === 'barista_01' || residentId === 'qwen') {
    return assetUrl('/assets/npcs/barista_01/portrait.webp');
  }
  const id = residentId === 'claude-b' ? 'claude-a' : residentId;
  return assetUrl(`/assets/residents/${id}/portrait.webp`);
}
