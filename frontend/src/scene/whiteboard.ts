import * as THREE from 'three';
import type { EconomyState, HostPresence, HouseRule, ResidentState, SharedDevice } from '@/api/types';

export class DynamicSurfaceController {
  private boardCanvas: HTMLCanvasElement;
  private boardCtx: CanvasRenderingContext2D;
  private boardTexture: THREE.CanvasTexture;
  private lastBoardSig = '';

  private hostCanvas: HTMLCanvasElement;
  private hostCtx: CanvasRenderingContext2D;
  private hostTexture: THREE.CanvasTexture;
  private lastHostSig = '';

  private tiebaCanvas: HTMLCanvasElement;
  private tiebaCtx: CanvasRenderingContext2D;
  private tiebaTexture: THREE.CanvasTexture;
  private lastTiebaActive = false;
  /** Emissive levels chosen by content; multiplied by the power scale (blackout) every frame */
  private hostEmissiveBase = 0.14;
  private tiebaEmissiveBase = 0.1;
  private powerScale = 1;

  constructor() {
    this.boardCanvas = document.createElement('canvas');
    this.boardCanvas.width = 512;
    this.boardCanvas.height = 256;
    this.boardCtx = this.boardCanvas.getContext('2d')!;
    this.boardTexture = new THREE.CanvasTexture(this.boardCanvas);
    this.boardTexture.colorSpace = THREE.SRGBColorSpace;

    this.hostCanvas = document.createElement('canvas');
    this.hostCanvas.width = 512;
    this.hostCanvas.height = 288;
    this.hostCtx = this.hostCanvas.getContext('2d')!;
    this.hostTexture = new THREE.CanvasTexture(this.hostCanvas);
    this.hostTexture.colorSpace = THREE.SRGBColorSpace;

    this.tiebaCanvas = document.createElement('canvas');
    this.tiebaCanvas.width = 256;
    this.tiebaCanvas.height = 160;
    this.tiebaCtx = this.tiebaCanvas.getContext('2d')!;
    this.tiebaTexture = new THREE.CanvasTexture(this.tiebaCanvas);
    this.tiebaTexture.colorSpace = THREE.SRGBColorSpace;
  }

  attachToMeshes(
    boardMesh: THREE.Mesh | null,
    screens: Map<string, THREE.Mesh>,
  ): void {
    if (boardMesh) {
      boardMesh.material = new THREE.MeshStandardMaterial({
        map: this.boardTexture,
        roughness: 0.42,
        metalness: 0.02,
      });
    }

    const hostScreen = screens.get('SCREEN_host_pc');
    if (hostScreen) {
      hostScreen.material = new THREE.MeshStandardMaterial({
        map: this.hostTexture,
        emissiveMap: this.hostTexture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.85,
        roughness: 0.25,
      });
    }

    const tiebaScreen = screens.get('SCREEN_tieba_pc');
    if (tiebaScreen) {
      tiebaScreen.material = new THREE.MeshStandardMaterial({
        map: this.tiebaTexture,
        emissiveMap: this.tiebaTexture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.75,
        roughness: 0.25,
      });
    }
  }

  updateWhiteboard(
    devices: SharedDevice[],
    residents: ResidentState[],
    economy: EconomyState,
    rules: HouseRule[],
  ): void {
    const phone = devices.find((d) => d.device_id === 'shared_qq_phone');
    const holderName = phone?.holder_id
      ? residents.find((r) => r.resident_id === phone.holder_id)?.name || phone.holder_id
      : '无人持有 (空闲)';
    const queueNames = (phone?.queue_ids || []).map(
      (id, i) => `${i + 1}. ${residents.find((r) => r.resident_id === id)?.name || id}`,
    );
    const ruleText = rules.find((r) => r.active)?.title || '和谐合租，爱护公物';
    const sig = `${holderName}|${queueNames.join(',')}|${economy.shared_fund}|${ruleText}`;
    if (sig === this.lastBoardSig) return;
    this.lastBoardSig = sig;

    const ctx = this.boardCtx;
    ctx.fillStyle = '#fbf8f1';
    ctx.fillRect(0, 0, 512, 256);

    // Subtle grid lines
    ctx.strokeStyle = '#ebe5d8';
    ctx.lineWidth = 1;
    for (let y = 32; y < 256; y += 28) {
      ctx.beginPath();
      ctx.moveTo(16, y);
      ctx.lineTo(496, y);
      ctx.stroke();
    }

    ctx.fillStyle = '#2d3748';
    ctx.font = 'bold 20px "Microsoft YaHei", sans-serif';
    ctx.fillText('合租屋白板 · 排队与公约', 22, 34);

    ctx.fillStyle = '#0f766e';
    ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
    ctx.fillText(`QQ 手机当前持机：${holderName}`, 22, 74);

    ctx.fillStyle = '#475569';
    ctx.font = '16px "Microsoft YaHei", sans-serif';
    ctx.fillText(
      `排队顺位：${queueNames.length ? queueNames.join('  ') : '暂无排队'}`,
      22,
      108,
    );

    ctx.fillStyle = '#b45309';
    ctx.font = 'bold 17px "Microsoft YaHei", sans-serif';
    ctx.fillText(`公用资金池：¥${economy.shared_fund.toFixed(1)}`, 22, 146);

    ctx.fillStyle = '#334155';
    ctx.font = '15px "Microsoft YaHei", sans-serif';
    ctx.fillText(`置顶公约：${ruleText.slice(0, 28)}`, 22, 188);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px monospace';
    ctx.fillText('点击白板打开公约与设备管理', 22, 232);

    this.boardTexture.needsUpdate = true;
  }

  updateHostScreen(presence: HostPresence | null, screens: Map<string, THREE.Mesh>): void {
    const hostScreen = screens.get('SCREEN_host_pc');
    const isOnline = presence?.status === 'online';

    this.hostEmissiveBase = isOnline ? 0.92 : 0.14;
    if (hostScreen) {
      (hostScreen.material as THREE.MeshStandardMaterial).emissiveIntensity = this.hostEmissiveBase * this.powerScale;
    }

    const idleSec = Math.max(0, Math.round(presence?.idleSeconds ?? 0));
    const idleLabel = idleSec >= 60 ? `空闲 ${Math.floor(idleSec / 60)} 分钟` : '活跃中';
    const sig = `${isOnline}|${presence?.activeAppLabel || presence?.activeApp || ''}|${idleLabel}`;
    if (sig === this.lastHostSig) return;
    this.lastHostSig = sig;

    const ctx = this.hostCtx;
    if (!isOnline) {
      ctx.fillStyle = '#090b10';
      ctx.fillRect(0, 0, 512, 288);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(486, 266, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#475569';
      ctx.font = '18px monospace';
      ctx.fillText('HOST OFFLINE · STANDBY', 144, 150);
      this.hostTexture.needsUpdate = true;
      return;
    }

    const appDisplay = presence?.activeAppLabel || presence?.activeApp || 'Desktop';

    ctx.fillStyle = '#111827';
    ctx.fillRect(0, 0, 512, 288);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 512, 46);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 19px "Microsoft YaHei", monospace';
    ctx.fillText(`HOST ONLINE · ${appDisplay}`, 18, 30);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '16px "Microsoft YaHei", monospace';
    ctx.fillText(`状态：${idleLabel}`, 18, 98);
    ctx.fillStyle = '#34d399';
    ctx.fillText('> Privacy-safe Presence · Connected', 18, 144);
    this.hostTexture.needsUpdate = true;
  }

  updateTiebaScreen(devices: SharedDevice[], screens: Map<string, THREE.Mesh>): void {
    const dev = devices.find((d) => d.device_id === 'study_tieba_pc');
    const active = Boolean(dev?.holder_id);
    if (active === this.lastTiebaActive) return;
    this.lastTiebaActive = active;

    const screen = screens.get('SCREEN_tieba_pc');
    this.tiebaEmissiveBase = active ? 0.85 : 0.1;
    if (screen) {
      (screen.material as THREE.MeshStandardMaterial).emissiveIntensity = this.tiebaEmissiveBase * this.powerScale;
    }

    const ctx = this.tiebaCtx;
    if (!active) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, 256, 160);
      this.tiebaTexture.needsUpdate = true;
      return;
    }

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 256, 160);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(0, 0, 256, 28);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('百度贴吧 · 正在浏览', 10, 19);
    ctx.fillStyle = '#cbd5e1';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(14, 42 + i * 26, 228, 16);
    }
    this.tiebaTexture.needsUpdate = true;
  }

  /** 1 = powered, 0 = blackout. Dims both study monitors without touching their canvas content. */
  applyPowerScale(scale: number, screens: Map<string, THREE.Mesh>): void {
    if (Math.abs(scale - this.powerScale) < 0.002) return;
    this.powerScale = scale;
    const host = screens.get('SCREEN_host_pc');
    if (host) (host.material as THREE.MeshStandardMaterial).emissiveIntensity = this.hostEmissiveBase * scale;
    const tieba = screens.get('SCREEN_tieba_pc');
    if (tieba) (tieba.material as THREE.MeshStandardMaterial).emissiveIntensity = this.tiebaEmissiveBase * scale;
  }

  dispose(): void {
    this.boardTexture.dispose();
    this.hostTexture.dispose();
    this.tiebaTexture.dispose();
  }
}
