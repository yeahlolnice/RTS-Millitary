import { renderRegionImage } from '../map/regionImage';
import { renderVectorImage } from '../map/schematic';
import { terrainCanvas } from './terrainImage';
import type { GameSession } from './GameSession';

/**
 * 2D minimap: static imagery rendered straight from the PMTiles packs (no second WebGL
 * context), entity dots, and the camera footprint. Click/drag to move the camera, right-click
 * to order the selection.
 */
export class Minimap {
  private canvas: HTMLCanvasElement | null = null;
  private bg: HTMLCanvasElement | null = null;
  private bgImagery: HTMLCanvasElement | null = null;
  private bgSchematic: HTMLCanvasElement | null = null;
  private dragging = false;
  private off: (() => void)[] = [];

  constructor(private sess: GameSession) {}

  async attach(canvas: HTMLCanvasElement) {
    this.detach();
    this.canvas = canvas;
    const s = this.sess.world.s;
    const aspect = s.width / s.height;
    const maxW = 220, maxH = 148;
    const w = aspect >= maxW / maxH ? maxW : Math.round(maxH * aspect);
    const h = aspect >= maxW / maxH ? Math.round(maxW / aspect) : maxH;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = w * dpr; canvas.height = h * dpr;
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    const toGame = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * s.width, (1 - (e.clientY - r.top) / r.height) * s.height] as const;
    };
    const down = (e: MouseEvent) => {
      e.preventDefault();
      const [x, y] = toGame(e);
      if (e.button === 2) { this.sess.orderAt(x, y, -1, -1, false); return; }
      if (e.button === 0) { this.dragging = true; this.sess.centerOn(x, y); }
    };
    const move = (e: MouseEvent) => { if (this.dragging) { const [x, y] = toGame(e); this.sess.centerOn(x, y); } };
    const up = () => { this.dragging = false; };
    const ctx = (e: MouseEvent) => e.preventDefault();
    canvas.addEventListener('mousedown', down);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    canvas.addEventListener('contextmenu', ctx);
    this.off.push(() => {
      canvas.removeEventListener('mousedown', down); window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up); canvas.removeEventListener('contextmenu', ctx);
    });
    try {
      this.bgImagery = await renderRegionImage(this.sess.packs, this.sess.regionBounds(), 512);
    } catch { this.bgImagery = null; }
    this.refreshBackground();
  }

  /** Imagery for satellite/hybrid views, the schematic drawing (or terrain grid) for the simple map. */
  refreshBackground() {
    if (this.sess.view === 'schematic') {
      if (!this.bgSchematic) {
        this.bgSchematic = this.sess.vector
          ? renderVectorImage(this.sess.vector, this.sess.regionBounds(), 512)
          : terrainCanvas(this.sess.world.s, false);
      }
      this.bg = this.bgSchematic;
    } else this.bg = this.bgImagery;
    this.draw();
  }

  detach() { this.off.forEach((f) => f()); this.off = []; this.canvas = null; }

  draw() {
    const c = this.canvas;
    if (!c) return;
    const g = c.getContext('2d')!;
    const s = this.sess.world.s;
    const W = c.width, H = c.height;
    const kx = W / s.width, ky = H / s.height;
    g.fillStyle = '#0b0f14'; g.fillRect(0, 0, W, H);
    if (this.bg) { g.globalAlpha = 0.85; g.imageSmoothingEnabled = true; g.drawImage(this.bg, 0, 0, W, H); g.globalAlpha = 1; }
    g.fillStyle = this.sess.view === 'schematic' ? 'rgba(0,0,0,0.1)' : 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, W, H);
    for (const f of s.fields.values()) {
      if (f.amount <= 0) continue;
      g.fillStyle = f.kind === 'fuel' ? '#22d3ee' : '#f59e0b';
      g.beginPath(); g.arc(f.x * kx, H - f.y * ky, Math.max(2, f.radius * kx), 0, Math.PI * 2); g.fill();
    }
    for (const b of s.buildings.values()) {
      g.fillStyle = s.factions[b.faction].color;
      g.globalAlpha = b.built ? 1 : 0.5;
      const x = b.cx * s.cell * kx, y = H - (b.cy + b.h) * s.cell * ky;
      g.fillRect(x, y, Math.max(3, b.w * s.cell * kx), Math.max(3, b.h * s.cell * ky));
      g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 1; g.strokeRect(x, y, Math.max(3, b.w * s.cell * kx), Math.max(3, b.h * s.cell * ky));
    }
    g.globalAlpha = 1;
    const dot = Math.max(2, W / 110);
    for (const u of s.units.values()) {
      g.fillStyle = u.selected ? '#bbf7d0' : s.factions[u.faction].color;
      g.fillRect(u.x * kx - dot / 2, H - u.y * ky - dot / 2, dot, dot);
    }
    // camera footprint
    const m = this.sess.map;
    const bounds = m.getBounds();
    const [x0, y0] = this.sess.frame.lngLatToGame(bounds.getWest(), bounds.getSouth());
    const [x1, y1] = this.sess.frame.lngLatToGame(bounds.getEast(), bounds.getNorth());
    g.strokeStyle = '#f8fafc'; g.lineWidth = Math.max(1, W / 220);
    g.strokeRect(x0 * kx, H - y1 * ky, (x1 - x0) * kx, (y1 - y0) * ky);
  }
}
