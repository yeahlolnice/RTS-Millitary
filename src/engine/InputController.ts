import { UNIT_DEFS } from '../game/defs';
import { distToBuilding } from '../game/grid';
import type { GameSession } from './GameSession';

const DRAG_THRESHOLD = 5;

/**
 * Mouse and keyboard → selection, commands and camera. Age of Empires-style controls:
 * left click / drag box select, shift to add or remove, right-click smart order,
 * Ctrl+N assigns a control group, N recalls it (twice to centre), Esc deselects.
 * Camera: WASD / arrows, mouse wheel zoom, middle-drag or Space+drag to pan.
 */
export class InputController {
  box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  mouse = { x: -1, y: -1, inside: false };
  private down: { x: number; y: number; button: number } | null = null;
  private middlePan: { x: number; y: number } | null = null;
  readonly keys = new Set<string>();
  private spaceHeld = false;
  private lastGroupKey = { n: -1, t: 0 };
  private disposers: (() => void)[] = [];

  constructor(private sess: GameSession, private el: HTMLElement) {
    const on = <K extends keyof HTMLElementEventMap>(t: K, f: (e: HTMLElementEventMap[K]) => void, target: HTMLElement | Window = el) => {
      target.addEventListener(t, f as EventListener);
      this.disposers.push(() => target.removeEventListener(t, f as EventListener));
    };
    on('mousedown', (e) => this.onDown(e));
    on('mousemove', (e) => this.onMove(e), window);
    on('mouseup', (e) => this.onUp(e), window);
    on('contextmenu', (e) => e.preventDefault());
    on('dblclick', (e) => this.onDouble(e));
    on('mouseleave', () => { this.mouse.inside = false; });
    on('mouseenter', () => { this.mouse.inside = true; });
    on('keydown', (e) => this.onKey(e), window);
    on('keyup', (e) => this.onKeyUp(e), window);
    on('blur', () => { this.keys.clear(); this.setSpace(false); }, window);
  }

  dispose() { this.disposers.forEach((d) => d()); }

  private local(e: MouseEvent) {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onDown(e: MouseEvent) {
    const p = this.local(e);
    if (e.button === 1) { e.preventDefault(); this.middlePan = p; return; }
    if (this.spaceHeld) return; // MapLibre drag-pan is active while Space is held
    this.down = { ...p, button: e.button };
    if (e.button === 0) this.sess.map.dragPan.disable();
  }

  private onMove(e: MouseEvent) {
    const p = this.local(e);
    this.mouse.x = p.x; this.mouse.y = p.y;
    this.sess.updateHover(p.x, p.y);
    if (this.middlePan) {
      this.sess.map.panBy([this.middlePan.x - p.x, this.middlePan.y - p.y], { duration: 0 });
      this.middlePan = p;
      return;
    }
    if (this.down && this.down.button === 0 && this.sess.mode.type === 'normal') {
      if (this.box || Math.hypot(p.x - this.down.x, p.y - this.down.y) > DRAG_THRESHOLD) {
        this.box = { x0: this.down.x, y0: this.down.y, x1: p.x, y1: p.y };
      }
    }
  }

  private onUp(e: MouseEvent) {
    if (e.button === 1) { this.middlePan = null; return; }
    const d = this.down;
    this.down = null;
    if (!d) return;
    const p = this.local(e);
    const sess = this.sess;
    if (e.button === 0) {
      if (this.box) {
        const b = this.box; this.box = null;
        sess.selectInBox(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.max(b.x0, b.x1), Math.max(b.y0, b.y1), e.shiftKey);
        return;
      }
      const [gx, gy] = sess.renderer.toGame(p.x, p.y);
      if (sess.mode.type === 'place') { sess.confirmPlacement(gx, gy, e.shiftKey); return; }
      if (sess.mode.type === 'attackMove') { sess.orderAt(gx, gy, p.x, p.y, true); sess.setMode({ type: 'normal' }); return; }
      if (sess.mode.type === 'rally') { sess.setRally(gx, gy); sess.setMode({ type: 'normal' }); return; }
      sess.clickSelect(p.x, p.y, e.shiftKey);
    } else if (e.button === 2) {
      if (sess.mode.type !== 'normal') { sess.setMode({ type: 'normal' }); return; }
      const [gx, gy] = sess.renderer.toGame(p.x, p.y);
      sess.orderAt(gx, gy, p.x, p.y, false);
    }
  }

  private onDouble(e: MouseEvent) {
    // double-click a unit: select all units of that type on screen
    const p = this.local(e);
    const u = this.sess.renderer.unitAt(this.sess, p.x, p.y);
    if (u && u.faction === 0) this.sess.selectTypeOnScreen(u.type);
  }

  private setSpace(v: boolean) {
    this.spaceHeld = v;
    if (v) this.sess.map.dragPan.enable(); else this.sess.map.dragPan.disable();
    this.el.classList.toggle('panning', v);
  }

  private onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    const sess = this.sess;
    const k = e.key.toLowerCase();
    if (e.code === 'Space') { e.preventDefault(); if (!this.spaceHeld) this.setSpace(true); return; }
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k) && !e.ctrlKey && !e.metaKey) {
      this.keys.add(k); e.preventDefault(); return;
    }
    if (/^Digit[0-9]$/.test(e.code)) {
      const n = Number(e.code.slice(5));
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) sess.setGroup(n);
      else if (e.shiftKey) sess.addToGroup(n);
      else {
        const now = performance.now();
        const twice = this.lastGroupKey.n === n && now - this.lastGroupKey.t < 400;
        this.lastGroupKey = { n, t: now };
        sess.recallGroup(n, twice);
      }
      return;
    }
    if (e.ctrlKey && k === 's') { e.preventDefault(); sess.quickSave(); return; }
    switch (k) {
      case 'escape':
        if (sess.mode.type !== 'normal') sess.setMode({ type: 'normal' });
        else if (sess.selection.size) sess.clearSelection();
        else sess.toggleMenu();
        break;
      case 'f': sess.beginAttackMove(); break;
      case 'h': sess.stopSelected(); break;
      case 'g': sess.toggleGrid(); break;
      case 'l': sess.toggleLabels(); break;
      case 'm': sess.cycleView(); break;
      case 't': sess.toggleTerrain(); break;
      case 'p': case 'pause': sess.togglePause(); break;
      case '+': case '=': sess.cycleSpeed(1); break;
      case '-': case '_': sess.cycleSpeed(-1); break;
      case 'f3': case '`': e.preventDefault(); sess.toggleDebug(); break;
      case 'delete': sess.deleteSelected(); break;
      case 'home': sess.centerOnBase(); break;
      default: return;
    }
  }

  private onKeyUp(e: KeyboardEvent) {
    if (e.code === 'Space') this.setSpace(false);
    this.keys.delete(e.key.toLowerCase());
  }

  /** Camera panning from held keys and (optional) screen-edge scrolling. Called every frame. */
  updateCamera(dtReal: number) {
    const speed = this.sess.settings.cameraSpeed * dtReal;
    let dx = 0, dy = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) dx -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) dx += 1;
    if (this.keys.has('w') || this.keys.has('arrowup')) dy -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) dy += 1;
    if (this.sess.settings.edgeScroll && this.mouse.inside && !this.down) {
      const r = this.el.getBoundingClientRect(), m = 12;
      if (this.mouse.x < m) dx -= 1; else if (this.mouse.x > r.width - m) dx += 1;
      if (this.mouse.y < m) dy -= 1; else if (this.mouse.y > r.height - m) dy += 1;
    }
    if (dx || dy) this.sess.map.panBy([dx * speed, dy * speed], { duration: 0 });
  }
}

/** Distance helper used for building/field picking in game metres. */
export function buildingContains(sess: GameSession, gx: number, gy: number) {
  for (const b of sess.world.s.buildings.values())
    if (distToBuilding(b, gx, gy, sess.world.s.cell) === 0) return b;
  return null;
}

export const isCombatUnit = (type: keyof typeof UNIT_DEFS) => !!UNIT_DEFS[type].weapon;
