import { BUILDING_DEFS, UNIT_DEFS } from '../game/defs';
import type { Building, Unit } from '../game/types';
import { drawLabels } from '../map/labels';
import { terrainCanvas } from './terrainImage';
import type { GameSession } from './GameSession';
import { BUILDING_GLYPH, hexToRgba, unitSprite } from './sprites';

export interface ScreenTransform { ox: number; oy: number; sx: number; sy: number }

const FIELD_COLORS = { materials: '#f59e0b', fuel: '#22d3ee' };

/**
 * Canvas 2D overlay above the MapLibre canvas. Each frame it derives the exact game → screen
 * affine transform from two projected points (top-down camera, Mercator-linear game space),
 * then draws every entity with interpolated positions.
 */
export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private cssW = 0;
  private cssH = 0;
  t: ScreenTransform = { ox: 0, oy: 0, sx: 1, sy: -1 };
  private terrainImg: HTMLCanvasElement | null | undefined;
  drawMs = 0;

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'entity-layer';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
  }

  resize(w: number, h: number) {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cssW = w; this.cssH = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  updateTransform(sess: GameSession) {
    const { map, frame } = sess;
    const s = sess.world.s;
    const a = map.project(frame.gameToLngLat(0, 0));
    const b = map.project(frame.gameToLngLat(s.width, s.height));
    this.t = { ox: a.x, oy: a.y, sx: (b.x - a.x) / s.width, sy: (b.y - a.y) / s.height };
  }

  toScreen(x: number, y: number): [number, number] {
    return [this.t.ox + x * this.t.sx, this.t.oy + y * this.t.sy];
  }
  toGame(px: number, py: number): [number, number] {
    return [(px - this.t.ox) / this.t.sx, (py - this.t.oy) / this.t.sy];
  }

  draw(sess: GameSession, alpha: number) {
    const t0 = performance.now();
    this.updateTransform(sess);
    const g = this.ctx, s = sess.world.s, { ox, oy, sx, sy } = this.t;
    const W = this.cssW, H = this.cssH;
    const ppm = sx; // pixels per metre
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    // ---- outside-region mask and boundary --------------------------------------------
    const rx0 = ox, ry0 = oy + s.height * sy, rw = s.width * sx, rh = -s.height * sy;
    g.beginPath();
    g.rect(0, 0, W, H);
    g.rect(rx0, ry0, rw, rh);
    g.fillStyle = 'rgba(4,7,11,0.62)';
    g.fill('evenodd');
    g.strokeStyle = 'rgba(251,191,36,0.9)';
    g.lineWidth = 2;
    g.setLineDash([10, 6]);
    g.strokeRect(rx0, ry0, rw, rh);
    g.setLineDash([]);

    // ---- terrain overlay (T) --------------------------------------------------------------
    if (sess.showTerrain) {
      if (this.terrainImg === undefined) this.terrainImg = terrainCanvas(s, true);
      if (this.terrainImg) {
        g.save();
        g.imageSmoothingEnabled = false;
        g.globalAlpha = 0.75;
        g.drawImage(this.terrainImg, rx0, ry0, rw, rh);
        g.restore();
      }
    }

    // ---- grid ------------------------------------------------------------------------
    const cellPx = s.cell * ppm;
    if (sess.showGrid && cellPx >= 5) {
      const [gx0, gy1] = this.toGame(0, 0), [gx1, gy0] = this.toGame(W, H);
      const c0 = Math.max(0, Math.floor(gx0 / s.cell)), c1 = Math.min(s.cols, Math.ceil(gx1 / s.cell));
      const r0 = Math.max(0, Math.floor(gy0 / s.cell)), r1 = Math.min(s.rows, Math.ceil(gy1 / s.cell));
      for (const major of [false, true]) {
        g.beginPath();
        for (let c = c0; c <= c1; c++) {
          if ((c % 10 === 0) !== major) continue;
          const x = ox + c * s.cell * sx;
          g.moveTo(x, oy + r0 * s.cell * sy); g.lineTo(x, oy + r1 * s.cell * sy);
        }
        for (let r = r0; r <= r1; r++) {
          if ((r % 10 === 0) !== major) continue;
          const y = oy + r * s.cell * sy;
          g.moveTo(ox + c0 * s.cell * sx, y); g.lineTo(ox + c1 * s.cell * sx, y);
        }
        g.strokeStyle = major ? 'rgba(148,197,255,0.32)' : 'rgba(148,197,255,0.13)';
        g.lineWidth = 1;
        g.stroke();
      }
    }

    // ---- resource fields ---------------------------------------------------------------
    for (const f of s.fields.values()) {
      const [x, y] = this.toScreen(f.x, f.y);
      const r = Math.max(6, f.radius * ppm);
      if (x < -r || y < -r || x > W + r || y > H + r) continue;
      const frac = f.amount / f.maxAmount;
      const col = FIELD_COLORS[f.kind];
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
      g.fillStyle = hexToRgba(col, 0.1 + 0.12 * frac);
      g.fill();
      g.setLineDash([4, 4]); g.lineWidth = 1.5; g.strokeStyle = hexToRgba(col, 0.35 + 0.5 * frac); g.stroke(); g.setLineDash([]);
      const n = frac > 0 ? Math.max(1, Math.round(5 * frac)) : 0;
      g.fillStyle = col;
      const d = Math.min(r * 0.45, 9);
      for (let i = 0; i < n; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.6, px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
        if (f.kind === 'materials') g.fillRect(px - 2.5, py - 2.5, 5, 5);
        else { g.beginPath(); g.arc(px, py, 2.6, 0, Math.PI * 2); g.fill(); }
      }
      if (sess.hoverFieldId === f.id || cellPx > 14) {
        this.text(g, `${f.kind === 'materials' ? 'Materials' : 'Fuel'} ${Math.round(f.amount)}`, x, y + r + 9, col, 10);
      }
    }

    // ---- buildings ---------------------------------------------------------------------
    for (const b of s.buildings.values()) this.drawBuilding(sess, b);

    // ---- rally points of selected buildings ---------------------------------------------
    for (const id of sess.selection) {
      const b = s.buildings.get(id);
      if (!b || !b.rally || b.faction !== 0) continue;
      const [bx, by] = this.toScreen(b.x, b.y), [qx, qy] = this.toScreen(b.rally.x, b.rally.y);
      g.setLineDash([5, 4]); g.strokeStyle = 'rgba(134,239,172,0.85)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(bx, by); g.lineTo(qx, qy); g.stroke(); g.setLineDash([]);
      g.fillStyle = '#86efac';
      g.beginPath(); g.moveTo(qx, qy); g.lineTo(qx, qy - 16); g.lineTo(qx + 10, qy - 12); g.lineTo(qx, qy - 8); g.fill();
      g.fillRect(qx - 1, qy - 16, 2, 16);
    }

    // ---- units -------------------------------------------------------------------------
    const size = Math.round(Math.max(14, Math.min(28, 12 + cellPx * 0.3)) * sess.settings.unitIconScale);
    const factions = s.factions;
    for (const u of s.units.values()) {
      const ix = u.px + (u.x - u.px) * alpha, iy = u.py + (u.y - u.py) * alpha;
      const x = ox + ix * sx, y = oy + iy * sy;
      if (x < -size || y < -size || x > W + size || y > H + size) continue;
      const sz = u.type === 'armour' ? size + 3 : u.type === 'logistics' ? size + 1 : size;
      if (u.selected) {
        g.beginPath(); g.ellipse(x, y + 1, sz * 0.72, sz * 0.5, 0, 0, Math.PI * 2);
        g.strokeStyle = '#4ade80'; g.lineWidth = 2; g.stroke();
      }
      const spr = unitSprite(u.type, factions[u.faction].color, u.faction !== 0, sz, this.dpr);
      g.drawImage(spr, x - sz / 2, y - sz / 2, sz, sz);
      if (u.carry && u.carry.amount > 0) {
        g.fillStyle = u.carry.kind === 'fuel' ? FIELD_COLORS.fuel : FIELD_COLORS.materials;
        g.fillRect(x + sz / 2 - 3, y - sz / 2 - 1, 5, 5);
      }
      if (u.selected || u.hp < u.maxHp) this.hpBar(g, x, y - sz / 2 - 4, sz, u.hp / u.maxHp);
    }

    // ---- effects -----------------------------------------------------------------------
    for (const f of s.fx) {
      const age = s.time - f.t;
      if (f.type === 'tracer') {
        const [x1, y1] = this.toScreen(f.x1, f.y1), [x2, y2] = this.toScreen(f.x2, f.y2);
        g.strokeStyle = f.faction === 0 ? `rgba(253,224,71,${1 - age * 3})` : `rgba(251,146,60,${1 - age * 3})`;
        g.lineWidth = f.heavy ? 2.5 : 1.2;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      } else {
        const [x, y] = this.toScreen(f.x, f.y);
        const k = Math.min(1, age / 1.2), r = Math.max(4, f.size * ppm) * (0.4 + k);
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = `rgba(251,146,60,${0.55 * (1 - k)})`; g.fill();
        g.strokeStyle = `rgba(254,240,138,${0.8 * (1 - k)})`; g.lineWidth = 2; g.stroke();
      }
    }

    // ---- order markers -----------------------------------------------------------------
    const now = performance.now();
    sess.markers = sess.markers.filter((m) => now - m.t < 900);
    for (const m of sess.markers) {
      const k = (now - m.t) / 900;
      const [x, y] = this.toScreen(m.x, m.y);
      const col = m.kind === 'attack' ? '239,68,68' : m.kind === 'rally' ? '134,239,172' : '74,222,128';
      g.strokeStyle = `rgba(${col},${1 - k})`; g.lineWidth = 2;
      g.beginPath(); g.ellipse(x, y, 6 + k * 14, (6 + k * 14) * 0.6, 0, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(x - 4, y); g.lineTo(x + 4, y); g.moveTo(x, y - 4); g.lineTo(x, y + 4); g.stroke();
    }

    // ---- placement preview -------------------------------------------------------------
    const pv = sess.placementPreview();
    if (pv) {
      const d = BUILDING_DEFS[pv.type];
      const [x0, y1] = this.toScreen(pv.cx * s.cell, pv.cy * s.cell);
      const [x1, y0] = this.toScreen((pv.cx + d.w) * s.cell, (pv.cy + d.h) * s.cell);
      g.fillStyle = pv.ok ? 'rgba(74,222,128,0.28)' : 'rgba(239,68,68,0.3)';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeStyle = pv.ok ? '#4ade80' : '#ef4444'; g.lineWidth = 2;
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      if (d.extract) {
        const [cx, cy] = this.toScreen((pv.cx + d.w / 2) * s.cell, (pv.cy + d.h / 2) * s.cell);
        g.setLineDash([6, 5]); g.strokeStyle = 'rgba(245,158,11,0.7)';
        g.beginPath(); g.arc(cx, cy, d.extract.radius * ppm, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
      }
      this.text(g, pv.ok ? d.name : pv.reason ?? 'Invalid', (x0 + x1) / 2, y0 - 10, pv.ok ? '#bbf7d0' : '#fecaca', 11);
    }

    // ---- geographic labels -------------------------------------------------------------
    if (sess.showLabels) {
      drawLabels(g, sess.map, sess.labels, W, H);
      const [lx, ly] = this.toScreen(0, s.height);
      this.text(g, s.region.name.toUpperCase(), lx + 6, ly - 10, 'rgba(251,191,36,0.9)', 11, 'left');
    }

    // ---- box selection -----------------------------------------------------------------
    const bx = sess.input?.box;
    if (bx) {
      const x = Math.min(bx.x0, bx.x1), y = Math.min(bx.y0, bx.y1);
      g.fillStyle = 'rgba(74,222,128,0.12)';
      g.fillRect(x, y, Math.abs(bx.x1 - bx.x0), Math.abs(bx.y1 - bx.y0));
      g.strokeStyle = '#4ade80'; g.lineWidth = 1;
      g.strokeRect(x + 0.5, y + 0.5, Math.abs(bx.x1 - bx.x0), Math.abs(bx.y1 - bx.y0));
    }
    this.drawMs = this.drawMs * 0.9 + (performance.now() - t0) * 0.1;
  }

  private drawBuilding(sess: GameSession, b: Building) {
    const g = this.ctx, s = sess.world.s;
    const [x0, y1] = this.toScreen(b.cx * s.cell, b.cy * s.cell);
    const [x1, y0] = this.toScreen((b.cx + b.w) * s.cell, (b.cy + b.h) * s.cell);
    const w = x1 - x0, h = y1 - y0;
    if (x1 < 0 || y1 < 0 || x0 > this.cssW || y0 > this.cssH) return;
    const col = s.factions[b.faction].color;
    const selected = sess.selection.has(b.id);
    g.fillStyle = hexToRgba(col, b.built ? 0.42 : 0.16);
    g.fillRect(x0, y0, w, h);
    if (!b.built) {
      // hatched construction site, filled up to progress
      g.save();
      g.beginPath(); g.rect(x0, y0 + h * (1 - b.progress), w, h * b.progress); g.clip();
      g.fillStyle = hexToRgba(col, 0.35); g.fillRect(x0, y0, w, h);
      g.restore();
      g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip();
      g.strokeStyle = hexToRgba(col, 0.6); g.lineWidth = 1;
      g.beginPath();
      for (let k = -h; k < w; k += 8) { g.moveTo(x0 + k, y1); g.lineTo(x0 + k + h, y0); }
      g.stroke(); g.restore();
    }
    g.lineWidth = selected ? 2.5 : 1.5;
    g.strokeStyle = selected ? '#4ade80' : b.faction === 0 ? hexToRgba(col, 1) : hexToRgba(col, 1);
    if (b.faction !== 0) g.setLineDash([6, 3]);
    g.strokeRect(x0, y0, w, h);
    g.setLineDash([]);
    if (w > 14) {
      const fs = Math.min(26, Math.max(10, w * 0.32));
      g.font = `${fs}px system-ui, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = 'rgba(248,250,252,0.92)';
      g.fillText(BUILDING_GLYPH[b.type], (x0 + x1) / 2, (y0 + y1) / 2 - (w > 50 ? fs * 0.25 : 0));
      if (w > 50) this.text(g, BUILDING_DEFS[b.type].short, (x0 + x1) / 2, (y0 + y1) / 2 + fs * 0.6, 'rgba(226,232,240,0.9)', 10);
    }
    if (!b.built) this.bar(g, x0, y1 + 3, w, b.progress, '#38bdf8');
    if (selected || b.hp < b.maxHp) this.hpBar(g, (x0 + x1) / 2, y0 - 5, Math.max(20, w), b.hp / b.maxHp);
    if (b.built && b.queue.length) this.bar(g, x0, y1 + 3, w, b.queue[0].progress / b.queue[0].total, '#fbbf24');
    if (b.type === 'processing' && b.built && w > 30) {
      this.text(g, `▣ ${Math.floor(b.stockpile)}`, (x0 + x1) / 2, y1 + 12, '#fcd34d', 10);
    }
  }

  private hpBar(g: CanvasRenderingContext2D, cx: number, y: number, w: number, f: number) {
    const x = cx - w / 2;
    g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(x - 1, y - 1, w + 2, 4);
    g.fillStyle = f > 0.6 ? '#4ade80' : f > 0.3 ? '#facc15' : '#ef4444';
    g.fillRect(x, y, w * Math.max(0, f), 2);
  }
  private bar(g: CanvasRenderingContext2D, x: number, y: number, w: number, f: number, col: string) {
    g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(x, y, w, 3);
    g.fillStyle = col; g.fillRect(x, y, w * f, 3);
  }
  private text(g: CanvasRenderingContext2D, t: string, x: number, y: number, col: string, size: number, align: CanvasTextAlign = 'center') {
    g.font = `600 ${size}px system-ui, sans-serif`;
    g.textAlign = align; g.textBaseline = 'middle';
    g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,0.8)';
    g.strokeText(t, x, y);
    g.fillStyle = col; g.fillText(t, x, y);
  }

  /** Screen-space hit test radius for unit icons. */
  unitPickRadius(sess: GameSession) {
    const cellPx = sess.world.s.cell * this.t.sx;
    return (Math.max(14, Math.min(28, 12 + cellPx * 0.3)) * sess.settings.unitIconScale) / 2 + 3;
  }

  unitAt(sess: GameSession, px: number, py: number): Unit | null {
    const r = this.unitPickRadius(sess);
    let best: Unit | null = null, bd = r * r;
    for (const u of sess.world.s.units.values()) {
      const [x, y] = this.toScreen(u.x, u.y);
      const d = (x - px) ** 2 + (y - py) ** 2;
      if (d < bd || (d === bd && u.faction === 0)) { bd = d; best = u; }
    }
    return best;
  }
}

export const unitDefName = (u: Unit) => UNIT_DEFS[u.type].name;
