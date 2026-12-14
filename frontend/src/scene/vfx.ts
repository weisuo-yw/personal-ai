import * as THREE from 'three';
import type { ResidentId } from '@/api/types';

interface ParticleItem {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scaleGrow: number;
}

interface FlyingPhone {
  mesh: THREE.Mesh;
  from: THREE.Vector3;
  to: THREE.Vector3;
  progress: number;
  duration: number;
}

interface GraceRing {
  residentId: ResidentId;
  mesh: THREE.Mesh;
  until: number;
  totalSec: number;
}

export class VfxManager {
  readonly group = new THREE.Group();
  private particles: ParticleItem[] = [];
  private flyingPhones: FlyingPhone[] = [];
  private graceRings = new Map<ResidentId, GraceRing>();
  private phoneRings: Array<{ mesh: THREE.Mesh; life: number }> = [];
  private notes: Array<{ sprite: THREE.Sprite; life: number; maxLife: number; phase: number; x0: number }> = [];
  private noteTexture: THREE.CanvasTexture | null = null;

  private dustGeo = new THREE.SphereGeometry(0.055, 8, 8);
  private starGeo = new THREE.OctahedronGeometry(0.06, 0);

  spawnDust(pos: THREE.Vector3): void {
    const mat = new THREE.MeshBasicMaterial({ color: 0xf5f5f4, transparent: true, opacity: 0.55 });
    const mesh = new THREE.Mesh(this.dustGeo, mat);
    mesh.position.set(pos.x + (Math.random() - 0.5) * 0.14, 0.06, pos.z + (Math.random() - 0.5) * 0.14);
    this.group.add(mesh);
    this.particles.push({
      mesh,
      vel: new THREE.Vector3((Math.random() - 0.5) * 0.25, 0.32, (Math.random() - 0.5) * 0.25),
      life: 0,
      maxLife: 0.45,
      scaleGrow: 1.2,
    });
  }

  /** A small "♪" floating up from a listener's head (shared texture, one sprite per note). */
  spawnMusicNote(pos: THREE.Vector3, headHeight = 1.5): void {
    if (typeof document === 'undefined') return;
    if (!this.noteTexture) {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const g = c.getContext('2d');
      if (g) {
        g.fillStyle = '#ffffff';
        g.font = 'bold 52px "Segoe UI Symbol", "Noto Sans Symbols", sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.shadowColor = 'rgba(15, 118, 110, 0.9)';
        g.shadowBlur = 6;
        g.fillText('♪', 32, 34);
      }
      this.noteTexture = new THREE.CanvasTexture(c);
      this.noteTexture.colorSpace = THREE.SRGBColorSpace;
    }
    const colors = [0x14b8a6, 0xf59e0b, 0x818cf8, 0xf472b6];
    const material = new THREE.SpriteMaterial({ map: this.noteTexture, color: colors[Math.floor(Math.random() * colors.length)], transparent: true, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    sprite.scale.setScalar(0.2);
    const x0 = pos.x + (Math.random() - 0.5) * 0.3;
    sprite.position.set(x0, pos.y + headHeight, pos.z + (Math.random() - 0.5) * 0.1);
    this.group.add(sprite);
    this.notes.push({ sprite, life: 0, maxLife: 2.2, phase: Math.random() * 6, x0 });
  }

  spawnSnatchClash(pos: THREE.Vector3): void {
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xffffff : 0xfbbf24,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(i % 2 === 0 ? this.dustGeo : this.starGeo, mat);
      mesh.position.set(pos.x, 0.72, pos.z);
      const ang = (i / 8) * Math.PI * 2;
      this.group.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(ang) * 1.4, 0.9 + Math.random() * 0.5, Math.sin(ang) * 1.4),
        life: 0,
        maxLife: 0.65,
        scaleGrow: 1.8,
      });
    }
  }

  spawnChoreSparkles(pos: THREE.Vector3): void {
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.95 });
      const mesh = new THREE.Mesh(this.starGeo, mat);
      mesh.position.set(pos.x + (Math.random() - 0.5) * 0.8, 0.25, pos.z + (Math.random() - 0.5) * 0.8);
      this.group.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(0, 0.8 + Math.random() * 0.6, 0),
        life: 0,
        maxLife: 0.9,
        scaleGrow: 0.5,
      });
    }
  }

  spawnFlyingPhone(from: THREE.Vector3, to: THREE.Vector3): void {
    const geo = new THREE.BoxGeometry(0.14, 0.03, 0.24);
    const mat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x0891b2, emissiveIntensity: 0.5 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(from).setY(0.8);
    this.group.add(mesh);
    this.flyingPhones.push({
      mesh,
      from: from.clone().setY(0.8),
      to: to.clone().setY(0.8),
      progress: 0,
      duration: 0.45,
    });
  }

  spawnPhoneRing(pos: THREE.Vector3): void {
    for (let i = 0; i < 2; i++) {
      const geo = new THREE.RingGeometry(0.14, 0.19, 24);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(pos.x, pos.y + 0.05, pos.z);
      this.group.add(mesh);
      this.phoneRings.push({ mesh, life: -i * 0.25 });
    }
  }

  setGraceShield(residentId: ResidentId, until: number, totalSec: number): void {
    const prev = this.graceRings.get(residentId);
    if (prev) {
      this.group.remove(prev.mesh);
      prev.mesh.geometry.dispose();
      (prev.mesh.material as THREE.Material).dispose();
    }
    const geo = new THREE.RingGeometry(0.48, 0.57, 36);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.03;
    this.group.add(mesh);
    this.graceRings.set(residentId, { residentId, mesh, until, totalSec });
  }

  update(dt: number, residentPositions: Map<ResidentId, THREE.Vector3>): void {
    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.group.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      const r = p.life / p.maxLife;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.scale.setScalar(1 + r * p.scaleGrow);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - r);
    }

    // Update music notes: drift up, sway, fade
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const n = this.notes[i];
      n.life += dt;
      if (n.life >= n.maxLife) {
        this.group.remove(n.sprite);
        n.sprite.material.dispose();
        this.notes.splice(i, 1);
        continue;
      }
      const r = n.life / n.maxLife;
      n.sprite.position.y += dt * 0.32;
      n.sprite.position.x = n.x0 + Math.sin(n.phase + r * 7) * 0.07;
      n.sprite.material.opacity = Math.min(1, r * 6) * (1 - r);
    }

    // Update flying phones
    for (let i = this.flyingPhones.length - 1; i >= 0; i--) {
      const fp = this.flyingPhones[i];
      fp.progress += dt / fp.duration;
      const t = Math.min(1, fp.progress);
      fp.mesh.position.lerpVectors(fp.from, fp.to, t);
      fp.mesh.position.y += Math.sin(t * Math.PI) * 0.75;
      fp.mesh.rotation.y += dt * 14;
      if (t >= 1) {
        this.group.remove(fp.mesh);
        fp.mesh.geometry.dispose();
        (fp.mesh.material as THREE.Material).dispose();
        this.flyingPhones.splice(i, 1);
      }
    }

    // Update phone ring ripples
    for (let i = this.phoneRings.length - 1; i >= 0; i--) {
      const pr = this.phoneRings[i];
      pr.life += dt;
      if (pr.life < 0) continue;
      if (pr.life >= 1.1) {
        this.group.remove(pr.mesh);
        pr.mesh.geometry.dispose();
        (pr.mesh.material as THREE.Material).dispose();
        this.phoneRings.splice(i, 1);
        continue;
      }
      const r = pr.life / 1.1;
      pr.mesh.scale.setScalar(1 + r * 3.4);
      (pr.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - r);
    }

    // Update GRACE_LOCK rings
    const now = Date.now();
    for (const [resId, ring] of this.graceRings.entries()) {
      const remaining = ring.until - now;
      if (remaining <= 0) {
        this.group.remove(ring.mesh);
        ring.mesh.geometry.dispose();
        (ring.mesh.material as THREE.Material).dispose();
        this.graceRings.delete(resId);
        continue;
      }
      const pos = residentPositions.get(resId);
      if (pos) {
        ring.mesh.position.set(pos.x, 0.03, pos.z);
      }
      const pulse = 0.95 + Math.sin(now * 0.008) * 0.06;
      ring.mesh.scale.setScalar(pulse);
    }
  }

  dispose(): void {
    this.dustGeo.dispose();
    this.starGeo.dispose();
    for (const p of this.particles) (p.mesh.material as THREE.Material).dispose();
    for (const n of this.notes) n.sprite.material.dispose();
    this.noteTexture?.dispose();
    for (const fp of this.flyingPhones) {
      fp.mesh.geometry.dispose();
      (fp.mesh.material as THREE.Material).dispose();
    }
    for (const r of this.graceRings.values()) {
      r.mesh.geometry.dispose();
      (r.mesh.material as THREE.Material).dispose();
    }
  }
}
