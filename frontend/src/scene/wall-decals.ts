import * as THREE from 'three';
import type { ResidentState } from '@/api/types';
import type { UpgradeItemV2, WallPinV2 } from '@/api/v2-types';

/**
 * Living-room photo wall + fridge-door sticky note, both CanvasTextures redrawn only when their data
 * signature changes. Uses the GLB's BOARD_photo_wall / NOTE_fridge meshes when present (their V is already
 * flipped by apartment.ts), otherwise mounts a thin plane on a sensible anchor with a z-fighting offset.
 */

const FONT = '"PingFang SC", "Microsoft YaHei", sans-serif';
/** Lift above the wall surface + polygon offset: enough to never z-fight at the orbit camera's distance */
const SURFACE_OFFSET = 0.008;

function decalMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map,
    roughness: 0.86,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function unionBox(root: THREE.Object3D, match: (name: string) => boolean): THREE.Box3 | null {
  const box = new THREE.Box3();
  let found = false;
  root.updateWorldMatrix(true, true);
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && match(obj.name || '')) {
      box.expandByObject(obj);
      found = true;
    }
  });
  return found ? box : null;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const ch of text.replace(/\s+/g, ' ')) {
    const next = cur + ch;
    if (ctx.measureText(next).width > maxWidth && cur) {
      lines.push(cur);
      cur = ch;
      if (lines.length >= maxLines) break;
    } else {
      cur = next;
    }
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && text.length > lines.join('').length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -1)}…`;
  }
  return lines;
}

interface PinCard {
  type: 'meme' | 'quote' | 'rule' | 'mvp';
  title: string;
  body: string;
  /** overrides the slot's default tag (e.g. 告示 / 小报 for V2 notice / newspaper pins) */
  tag?: string;
  /** v2.7 polaroid photo fields */
  isPhoto?: boolean;
  mood?: string;
  residentHook?: string;
  imageUrl?: string;
}

const PHOTO_MOOD_BADGE: Record<string, { label: string; bg: string }> = {
  funny: { label: '拍立得·搞笑', bg: '#d97706' },
  cozy: { label: '拍立得·治愈', bg: '#0f766e' },
  dramatic: { label: '拍立得·戏剧', bg: '#be123c' },
  mundane: { label: '拍立得·日常', bg: '#475569' },
};

const CARD_STYLE: Record<PinCard['type'], { bg: string; ink: string; tag: string; pin: string }> = {
  meme: { bg: '#fff4c2', ink: '#5b4500', tag: '梗图', pin: '#e8834a' },
  quote: { bg: '#ffffff', ink: '#1f2937', tag: '神评', pin: '#4c9aff' },
  rule: { bg: '#e3f1fb', ink: '#0f3c5c', tag: '家规', pin: '#36c2a8' },
  mvp: { bg: '#fff8e7', ink: '#6b4a00', tag: '最佳室友', pin: '#d4a017' },
};

export class WallDecalController {
  readonly group = new THREE.Group();
  photoWall: THREE.Mesh | null = null;
  fridgeNote: THREE.Mesh | null = null;

  private photoCanvas: HTMLCanvasElement;
  private photoCtx: CanvasRenderingContext2D;
  private photoTexture: THREE.CanvasTexture;
  private noteCanvas: HTMLCanvasElement;
  private noteCtx: CanvasRenderingContext2D;
  private noteTexture: THREE.CanvasTexture;
  private corkPattern: CanvasPattern | null = null;
  private ownedGeometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private photoSig = '';
  private noteSig = '';
  private noteShown = false;
  private noteScale = 0;
  /** Cached thumbnail for the active polaroid photo pin (null while loading or failed) */
  private photoImgUrl = '';
  private photoImgEl: HTMLImageElement | null = null;
  private photoImgReady = false;
  private lastWallArgs: [WallPinV2[], string | null, UpgradeItemV2[], ResidentState[]] | null = null;

  constructor() {
    this.group.name = 'V2_wall_decals';
    this.photoCanvas = document.createElement('canvas');
    this.photoCanvas.width = 1024;
    this.photoCanvas.height = 512;
    this.photoCtx = this.photoCanvas.getContext('2d')!;
    this.photoTexture = new THREE.CanvasTexture(this.photoCanvas);
    this.photoTexture.colorSpace = THREE.SRGBColorSpace;
    this.photoTexture.anisotropy = 4;

    this.noteCanvas = document.createElement('canvas');
    this.noteCanvas.width = 256;
    this.noteCanvas.height = 256;
    this.noteCtx = this.noteCanvas.getContext('2d')!;
    this.noteTexture = new THREE.CanvasTexture(this.noteCanvas);
    this.noteTexture.colorSpace = THREE.SRGBColorSpace;
  }

  attach(root: THREE.Object3D): void {
    // --- Photo wall ---
    const glbWall = root.getObjectByName('BOARD_photo_wall');
    if (glbWall instanceof THREE.Mesh) {
      this.photoWall = glbWall;
    } else {
      const geo = new THREE.PlaneGeometry(1.16, 0.58);
      this.ownedGeometries.push(geo);
      const mesh = new THREE.Mesh(geo);
      mesh.name = 'BOARD_photo_wall_auto';
      // Living-room face of the bathroom's east wall (X = -3.2, faces +X toward the sofa)
      const wallBox = unionBox(root, (n) => n === 'WALL_bath_east');
      if (wallBox) {
        const cz = (wallBox.min.z + wallBox.max.z) / 2;
        mesh.position.set(wallBox.max.x + SURFACE_OFFSET, Math.min(wallBox.max.y - 0.34, 0.76), cz);
      } else {
        mesh.position.set(-3.15 + SURFACE_OFFSET, 0.76, 0.83);
      }
      mesh.rotation.y = Math.PI / 2;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.photoWall = mesh;
    }
    const photoMat = decalMaterial(this.photoTexture);
    this.materials.push(photoMat);
    this.photoWall.material = photoMat;

    // --- Fridge sticky note ---
    const glbNote = root.getObjectByName('NOTE_fridge');
    if (glbNote instanceof THREE.Mesh) {
      this.fridgeNote = glbNote;
    } else {
      const geo = new THREE.PlaneGeometry(0.22, 0.22);
      this.ownedGeometries.push(geo);
      const mesh = new THREE.Mesh(geo);
      mesh.name = 'NOTE_fridge_auto';
      this.group.add(mesh);
      this.fridgeNote = mesh;
      this.placeFridgeNote(root);
    }
    const noteMat = decalMaterial(this.noteTexture);
    this.materials.push(noteMat);
    this.fridgeNote.material = noteMat;
    this.fridgeNote.visible = false;
    this.photoSig = '';
    this.noteSig = '';
  }

  /** Re-anchors the auto note on the (possibly upgraded) fridge door; door faces +Z. */
  placeFridgeNote(root: THREE.Object3D): void {
    if (!this.fridgeNote || this.fridgeNote.name !== 'NOTE_fridge_auto') return;
    const box =
      unionBox(root, (n) => n.startsWith('UPGRADE_body_double_door_fridge')) ||
      unionBox(root, (n) => n.startsWith('FURN_fridge') && !n.includes('handle'));
    // Upper door, right side next to the handle: the left side already carries decorative notes in the GLB
    if (box && Number.isFinite(box.max.z)) {
      const h = box.max.y - box.min.y;
      this.fridgeNote.position.set(box.max.x - 0.25, box.min.y + h * 0.66, box.max.z + SURFACE_OFFSET);
    } else {
      this.fridgeNote.position.set(2.85, 1.2, 2.87 + SURFACE_OFFSET);
    }
    this.fridgeNote.rotation.set(0, 0, 0.07);
  }

  private getCork(): CanvasPattern | null {
    if (this.corkPattern) return this.corkPattern;
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = '#c49a6c';
    g.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 180; i++) {
      const shade = Math.random() > 0.5 ? 'rgba(120,80,40,0.28)' : 'rgba(240,210,170,0.3)';
      g.fillStyle = shade;
      g.fillRect(Math.random() * 64, Math.random() * 64, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
    this.corkPattern = this.photoCtx.createPattern(c, 'repeat');
    return this.corkPattern;
  }

  private ensurePhotoImage(url: string): void {
    if (url === this.photoImgUrl) return;
    this.photoImgUrl = url;
    this.photoImgEl = null;
    this.photoImgReady = false;
    if (!url || typeof Image === 'undefined') return;
    const img = new Image();
    // 非 data: 地址一律按 CORS 加载：拿不到 CORS 头就走 onerror 兜底，绝不让画布被污染
    if (!url.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (this.photoImgUrl !== url) return;
      this.photoImgEl = img;
      this.photoImgReady = true;
      this.photoSig = '';
      if (this.lastWallArgs) this.updatePhotoWall(...this.lastWallArgs);
    };
    img.onerror = () => {
      if (this.photoImgUrl !== url) return;
      this.photoImgEl = null;
      this.photoImgReady = false;
    };
    img.src = url;
  }

  updatePhotoWall(pins: WallPinV2[], mvpName: string | null, upgrades: UpgradeItemV2[], residents: ResidentState[]): void {
    if (!this.photoWall) return;
    this.lastWallArgs = [pins, mvpName, upgrades, residents];
    const cork = upgrades.find((u) => u.upgrade_id === 'cork_photo_wall');
    const corkUnlocked = !cork || cork.status === 'unlocked';
    const nameOf = (id: string) => residents.find((r) => r.resident_id === id)?.name || '';

    const latest = (type: string) =>
      [...pins].filter((p) => p.pin_type === type).sort((a, b) => b.created_at - a.created_at)[0];
    const cards: PinCard[] = [];
    // v2.6/v2.7: polaroid prints (pin_type 'photo') share the meme slot; the newest of the two wins
    const memePin = latest('meme');
    const photoPin = latest('photo');
    const meme = memePin && photoPin ? (photoPin.created_at > memePin.created_at ? photoPin : memePin) : memePin || photoPin;
    const isPhoto = meme?.pin_type === 'photo';
    this.ensurePhotoImage(isPhoto && meme?.image_url ? meme.image_url : '');
    // V2 pin types: newspaper / notice fill the "神评" slot when there is no quote
    const quote = latest('quote') || latest('newspaper') || latest('notice');
    const rule = latest('rule');
    const mvpPin = latest('mvp');
    cards.push({
      type: 'meme',
      title: meme?.title || '本周梗图',
      body: meme?.content || '还没有人贴梗图',
      tag: isPhoto ? '拍立得' : undefined,
      isPhoto,
      mood: isPhoto ? meme?.mood : undefined,
      residentHook: isPhoto ? meme?.resident_hook : undefined,
      imageUrl: isPhoto ? meme?.image_url : undefined,
    });
    cards.push({
      type: 'quote',
      title: quote?.title || '神评',
      body: quote?.content || '等一条神评论',
      tag: quote?.pin_type === 'notice' ? '告示' : quote?.pin_type === 'newspaper' ? '小报' : undefined,
    });
    cards.push({ type: 'rule', title: rule?.title || '家规', body: rule?.content || '和谐合租，爱护公物' });
    cards.push({
      type: 'mvp',
      title: mvpPin?.title || '最佳室友',
      body: mvpName ? `${mvpName}${mvpPin?.content ? ` · ${mvpPin.content.replace(/^[^·]*·\s*/, '')}` : ''}` : mvpPin?.content || '今日评选中',
    });

    const sig = JSON.stringify([
      cards,
      corkUnlocked,
      cork?.progress_pct ?? 0,
      meme ? nameOf(meme.author_id) : '',
      this.photoImgReady ? this.photoImgUrl.slice(0, 48) : '',
    ]);
    if (sig === this.photoSig) return;
    this.photoSig = sig;

    const ctx = this.photoCtx;
    const W = 1024;
    const H = 512;
    // Frame + cork (or a plain paper board before the cork upgrade)
    ctx.fillStyle = '#8b6a4a';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = corkUnlocked ? this.getCork() || '#c49a6c' : '#efe7da';
    ctx.fillRect(18, 18, W - 36, H - 36);

    const slots = [
      { x: 52, y: 52, rot: -0.05 },
      { x: 286, y: 70, rot: 0.04 },
      { x: 520, y: 48, rot: -0.03 },
      { x: 754, y: 66, rot: 0.05 },
    ];
    cards.forEach((card, i) => {
      const style = CARD_STYLE[card.type];
      const slot = slots[i];
      const cw = 218;
      const chh = 330;
      ctx.save();
      ctx.translate(slot.x + cw / 2, slot.y + chh / 2);
      ctx.rotate(slot.rot);
      ctx.shadowColor = 'rgba(40,25,10,0.35)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = card.isPhoto ? '#fcfaf5' : style.bg;
      ctx.fillRect(-cw / 2, -chh / 2, cw, chh);
      ctx.shadowColor = 'transparent';
      if (card.type === 'mvp') {
        ctx.strokeStyle = '#d4a017';
        ctx.lineWidth = 8;
        ctx.strokeRect(-cw / 2 + 6, -chh / 2 + 6, cw - 12, chh - 12);
      }

      if (card.isPhoto) {
        // Polaroid frame: upper photo window + lower handwritten caption & resident hook
        const fx = -cw / 2 + 14;
        const fy = -chh / 2 + 26;
        const fw = cw - 28;
        const fh = 152;
        ctx.fillStyle = '#e7e2d8';
        ctx.fillRect(fx, fy, fw, fh);
        if (this.photoImgReady && this.photoImgEl && this.photoImgEl.naturalWidth > 0) {
          const iw = this.photoImgEl.naturalWidth;
          const ih = this.photoImgEl.naturalHeight;
          const scale = Math.max(fw / iw, fh / ih);
          const sw = fw / scale;
          const sh = fh / scale;
          const sx = (iw - sw) / 2;
          const sy = (ih - sh) / 2;
          ctx.drawImage(this.photoImgEl, sx, sy, sw, sh, fx, fy, fw, fh);
        } else {
          // Clean minimalist viewfinder fallback when no thumbnail URL is present
          ctx.fillStyle = '#d6cfc2';
          ctx.fillRect(fx + 10, fy + 10, fw - 20, fh - 20);
          ctx.strokeStyle = '#8b7e6d';
          ctx.lineWidth = 2;
          ctx.strokeRect(fx + 22, fy + 22, fw - 44, fh - 44);
          ctx.fillStyle = '#6f6557';
          ctx.font = `bold 18px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('拍立得视觉记忆', 0, fy + fh / 2);
        }
        const moodBadge = PHOTO_MOOD_BADGE[card.mood || ''] || { label: '拍立得', bg: '#0f766e' };
        ctx.fillStyle = moodBadge.bg;
        ctx.beginPath();
        ctx.roundRect(fx + 6, fy + 6, Math.min(fw - 12, 118), 26, 13);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold 16px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(moodBadge.label, fx + 6 + Math.min(fw - 12, 118) / 2, fy + 19);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#1f2937';
        ctx.font = `bold 23px ${FONT}`;
        wrapText(ctx, card.title, cw - 28, 1).forEach((ln) => ctx.fillText(ln, -cw / 2 + 14, fy + fh + 32));
        ctx.fillStyle = '#475569';
        ctx.font = `18px ${FONT}`;
        const caption = card.residentHook || card.body;
        wrapText(ctx, caption, cw - 28, 4).forEach((ln, li) =>
          ctx.fillText(ln, -cw / 2 + 14, fy + fh + 60 + li * 23),
        );
      } else {
        // Tag pill
        ctx.fillStyle = style.pin;
        ctx.beginPath();
        ctx.roundRect(-cw / 2 + 16, -chh / 2 + 30, 92, 32, 16);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold 20px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(card.tag || style.tag, -cw / 2 + 62, -chh / 2 + 47);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = style.ink;
        ctx.font = `bold 26px ${FONT}`;
        wrapText(ctx, card.title, cw - 32, 1).forEach((ln) => ctx.fillText(ln, -cw / 2 + 16, -chh / 2 + 104));
        ctx.font = `22px ${FONT}`;
        wrapText(ctx, card.body, cw - 32, 7).forEach((ln, li) => ctx.fillText(ln, -cw / 2 + 16, -chh / 2 + 146 + li * 30));
      }

      // Push pin
      ctx.fillStyle = card.isPhoto ? '#0f766e' : style.pin;
      ctx.beginPath();
      ctx.arc(0, -chh / 2 + 8, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.beginPath();
      ctx.arc(-4, -chh / 2 + 4, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    ctx.font = `bold 20px ${FONT}`;
    ctx.fillStyle = corkUnlocked ? 'rgba(60,40,20,0.75)' : '#8a7a66';
    ctx.textAlign = 'right';
    ctx.fillText(
      corkUnlocked ? '客厅软木照片墙' : `简易便签墙 · 软木墙众筹 ${cork?.progress_pct ?? 0}%`,
      W - 36,
      H - 30,
    );
    ctx.textAlign = 'left';
    this.photoTexture.needsUpdate = true;
  }

  updateFridgeNote(show: boolean, text: string, dt: number): void {
    if (!this.fridgeNote) return;
    if (show !== this.noteShown) this.noteShown = show;
    // Pop in / out with a tiny scale tween; hidden when fully collapsed
    const target = show ? 1 : 0;
    this.noteScale += (target - this.noteScale) * Math.min(1, dt * 8);
    this.fridgeNote.visible = this.noteScale > 0.02;
    const s = Math.max(0.001, this.noteScale);
    this.fridgeNote.scale.set(s, s, 1);
    if (!show) return;

    const sig = text;
    if (sig === this.noteSig) return;
    this.noteSig = sig;
    const ctx = this.noteCtx;
    ctx.fillStyle = '#ffe066';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = 'rgba(0,0,0,0.06)';
    ctx.fillRect(0, 226, 256, 30);
    // Tape strip
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(84, 0, 88, 22);
    ctx.fillStyle = '#8a5a00';
    ctx.font = `bold 30px ${FONT}`;
    ctx.fillText('冰箱提醒', 22, 62);
    ctx.fillStyle = '#5c3d00';
    ctx.font = `20px ${FONT}`;
    const lines = text
      .split('\n')
      .flatMap((ln) => wrapText(ctx, ln, 212, 3))
      .slice(0, 6);
    lines.forEach((ln, i) => ctx.fillText(ln, 22, 100 + i * 26));
    this.noteTexture.needsUpdate = true;
  }

  dispose(): void {
    this.photoTexture.dispose();
    this.noteTexture.dispose();
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.group.removeFromParent();
  }
}
