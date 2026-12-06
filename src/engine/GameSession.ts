import * as maplibregl from 'maplibre-gl';
import { applyCommand, type Command } from '../game/commands';
import { BUILDING_DEFS, DT, UNIT_DEFS, canAfford, missingResources } from '../game/defs';
import { distToBuilding } from '../game/grid';
import { serialize, deserialize, type SerializedGame } from '../game/save';
import { createScenario, type NewGameOptions } from '../game/scenario';
import { tick } from '../game/sim';
import { spawnUnit, type World } from '../game/state';
import { computePopulation, incomeRates } from '../game/systems/economy';
import { TERRAIN_DEFS } from '../game/terrain';
import type { BuildingType, MapView, Resources, UnitType, UnitState } from '../game/types';
import { GeoFrame, type Bounds } from '../map/geoFrame';
import { loadLabels, type GeoLabel } from '../map/labels';
import { activePackAt, regionCoverage, selectPacks, type Coverage, type MapPack } from '../map/manifest';
import { applyView, buildStyle } from '../map/mapStyle';
import type { VectorData } from '../map/vectorData';
import { ensurePmtilesProtocol } from '../map/pmtilesProtocol';
import { externalResourceCount, getBlockedCount, guardRequest, mapErrors, reportMapError } from '../map/networkGuard';
import { writeSave } from '../persistence/db';
import { getSettings, type Settings } from '../settings';
import { Store } from './hudStore';
import { InputController, buildingContains } from './InputController';
import { Minimap } from './Minimap';
import { Renderer } from './Renderer';

export type Mode =
  | { type: 'normal' }
  | { type: 'place'; building: BuildingType }
  | { type: 'attackMove' }
  | { type: 'rally' };

export type Launch =
  | { kind: 'new'; options: NewGameOptions }
  | { kind: 'load'; data: SerializedGame; name?: string };

export interface UnitSummary { id: number; type: UnitType; hp: number; maxHp: number; state: UnitState; faction: number }
export interface BuildingSummary {
  id: number; type: BuildingType; faction: number; hp: number; maxHp: number; built: boolean; progress: number;
  queue: { type: UnitType; progress: number; total: number }[]; hasRally: boolean; stockpile: number; produces: UnitType[];
  popBlocked: boolean;
}
export type SelectionSummary =
  | { kind: 'none' }
  | { kind: 'units'; own: boolean; units: UnitSummary[]; count: number; types: Partial<Record<UnitType, number>> }
  | { kind: 'building'; building: BuildingSummary };

export interface Toast { id: number; text: string; level: 'info' | 'warn' | 'good' | 'bad'; t: number }

export interface DebugInfo {
  fps: number; tps: number; simMs: number; drawMs: number; entities: number; units: number; selected: number;
  zoom: number; lng: number; lat: number; activePack: string; mapErrors: string[]; blocked: number; external: number;
  flowFields: number; aiEnabled: boolean; showGrid: boolean; terrain: string;
}

export interface HudSnapshot {
  time: number; speed: number; paused: boolean; winner: number | null; menuOpen: boolean; debugOpen: boolean;
  resources: Resources; rates: Resources; pop: { used: number; cap: number };
  selection: SelectionSummary; mode: Mode; toasts: Toast[]; coverage: Coverage; regionName: string;
  playerColor: string; enemyColor: string; debug: DebugInfo | null;
  stats: { built: number; lost: number; enemyLost: number; buildings: number };
  map: { view: MapView; hasVector: boolean; hasTerrain: boolean; showTerrain: boolean; terrainSource: string; hoverTerrain: string | null };
}

export const VIEW_LABELS: Record<MapView, string> = { satellite: 'Satellite', schematic: 'Simple map', hybrid: 'Hybrid' };

const SPEEDS = [1, 2, 4];

export class GameSession {
  world: World;
  frame: GeoFrame;
  map!: maplibregl.Map;
  renderer!: Renderer;
  input!: InputController;
  minimap: Minimap;
  readonly store: Store<HudSnapshot>;
  readonly packs: MapPack[];
  selection = new Set<number>();
  groups = new Map<number, number[]>();
  mode: Mode = { type: 'normal' };
  markers: { x: number; y: number; t: number; kind: 'move' | 'attack' | 'rally' }[] = [];
  speed = 1;
  paused = false;
  aiEnabled = true;
  showGrid: boolean;
  showLabels: boolean;
  debugOpen: boolean;
  menuOpen = false;
  labels: GeoLabel[] = [];
  settings: Settings;
  hover = { x: -1, y: -1 };
  hoverFieldId: number | null = null;
  coverage: Coverage;
  /** Roads & terrain drawn by the schematic / hybrid views (null = satellite only). */
  readonly vector: VectorData | null;
  view: MapView;
  showTerrain = false;
  private terrainNote: string | null;
  private toasts: Toast[] = [];
  private toastId = 0;
  private noticeCursor = 0;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private fpsFrames = 0;
  private fpsTicks = 0;
  private fpsT = 0;
  private fps = 0;
  private tps = 0;
  private lastHud = 0;
  private lastMinimap = 0;
  private ro: ResizeObserver | null = null;
  private destroyed = false;
  onReset: (() => void) | null = null;

  constructor(private host: HTMLElement, packs: MapPack[], readonly launch: Launch, prepared: { vector: VectorData | null; note: string | null } = { vector: null, note: null }) {
    this.settings = getSettings();
    this.showGrid = this.settings.showGrid;
    this.showLabels = this.settings.showLabels;
    this.debugOpen = this.settings.showDebug;
    this.world = launch.kind === 'new' ? createScenario(launch.options) : deserialize(launch.data);
    this.aiEnabled = this.world.s.settings.aiEnabled;
    const rb = this.world.s.region.bounds;
    this.frame = GeoFrame.forBounds(rb);
    this.packs = selectPacks(packs, this.regionBounds());
    this.coverage = regionCoverage(packs, this.regionBounds());
    this.vector = prepared.vector;
    this.terrainNote = prepared.note;
    const wanted = this.world.s.settings.mapView ?? (this.world.s.terrain ? 'schematic' : 'satellite');
    this.view = this.vector ? wanted : 'satellite';
    this.minimap = new Minimap(this);
    this.store = new Store<HudSnapshot>(this.snapshot());
  }

  /** Geographic bounds of the playable rectangle (after snapping to whole grid cells). */
  regionBounds(): Bounds {
    return this.frame.boundsOf(this.world.s.width, this.world.s.height);
  }

  start() {
    ensurePmtilesProtocol();
    const b = this.regionBounds();
    const padLng = (b[2] - b[0]) * 0.25, padLat = (b[3] - b[1]) * 0.25;
    this.map = new maplibregl.Map({
      container: this.host,
      style: buildStyle(this.packs, { vector: this.vector, view: this.view }),
      bounds: [[b[0], b[1]], [b[2], b[3]]],
      fitBoundsOptions: { padding: 60 },
      maxZoom: this.settings.maxZoom,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, boxZoom: false,
      doubleClickZoom: false, keyboard: false, renderWorldCopies: false,
      attributionControl: { compact: true }, transformRequest: guardRequest, fadeDuration: 0,
    });
    this.map.dragPan.disable();
    this.map.touchZoomRotate.disableRotation();
    this.map.on('error', (e) => reportMapError(e.error?.message ?? String(e)));
    this.map.once('load', () => {
      this.map.setMinZoom(Math.max(0, this.map.getZoom() - this.settings.minZoomPadding));
      this.map.setMaxBounds([[b[0] - padLng, b[1] - padLat], [b[2] + padLng, b[3] + padLat]]);
      const hq = [...this.world.s.buildings.values()].find((x) => x.faction === 0 && x.type === 'hq');
      if (hq && this.launch.kind === 'new') {
        this.map.jumpTo({ center: this.frame.gameToLngLat(hq.x + 400, hq.y + 300), zoom: Math.min(this.settings.maxZoom, this.map.getZoom() + 0.9) });
      }
    });
    this.renderer = new Renderer(this.host);
    this.input = new InputController(this, this.host);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.host);
    this.resize();
    loadLabels().then((l) => { this.labels = l; });
    this.last = performance.now();
    this.fpsT = this.last;
    this.raf = requestAnimationFrame(this.frameLoop);
    if (this.view !== 'schematic') this.toast(`${this.world.s.region.name}: ${this.coverageText()}`, this.coverage.level === 'full' ? 'info' : 'warn');
    if (this.terrainNote) this.toast(this.terrainNote, 'warn');
    const ti = this.world.s.terrainInfo;
    if (ti) this.toast(`${ti.source === 'osm' ? 'OpenStreetMap' : 'Procedural'} roads & terrain: roads are fast, forest and wetland slow, water impassable (T shows terrain, M changes map style)`);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.input?.dispose();
    this.minimap.detach();
    this.map?.remove();
    this.renderer?.canvas.remove();
  }

  private resize() {
    const r = this.host.getBoundingClientRect();
    this.renderer.resize(r.width, r.height);
    this.map?.resize();
  }

  coverageText() {
    const c = this.coverage;
    if (c.level === 'full') return `high-resolution imagery (${c.pack.name}, ${c.pack.resolutionM} m/px)`;
    if (c.level === 'partial') return `high-resolution imagery covers only part of this region (${c.pack.name})`;
    return `no high-resolution imagery for this region — showing the low-resolution world base${c.pack ? ` (${Math.round(c.pack.resolutionM / 100) / 10} km/px)` : ''}`;
  }

  // ------------------------------------------------------------------ main loop
  private frameLoop = (now: number) => {
    if (this.destroyed) return;
    const dtReal = Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    this.input.updateCamera(dtReal);
    const s = this.world.s;
    if (!this.paused && !this.menuOpen) {
      this.acc += dtReal * this.speed;
      let steps = 0;
      while (this.acc >= DT && steps < 12) {
        tick(this.world, this.aiEnabled);
        this.acc -= DT;
        steps++;
      }
      if (steps === 12) this.acc = 0; // fell behind: drop time rather than spiral
      this.fpsTicks += steps;
    }
    // keep selection flags consistent with deaths
    for (const id of this.selection) if (!s.units.has(id) && !s.buildings.has(id)) this.selection.delete(id);
    this.renderer.draw(this, this.paused ? 1 : Math.min(1, this.acc / DT));
    this.fpsFrames++;
    if (now - this.fpsT >= 1000) {
      this.fps = (this.fpsFrames * 1000) / (now - this.fpsT);
      this.tps = (this.fpsTicks * 1000) / (now - this.fpsT);
      this.fpsFrames = 0; this.fpsTicks = 0; this.fpsT = now;
    }
    if (now - this.lastMinimap > 100) { this.minimap.draw(); this.lastMinimap = now; }
    if (now - this.lastHud > 125) { this.pullNotices(); this.store.set(this.snapshot()); this.lastHud = now; }
    this.raf = requestAnimationFrame(this.frameLoop);
  };

  private pullNotices() {
    for (const x of this.world.s.notices) {
      if (x.id <= this.noticeCursor) continue;
      this.noticeCursor = x.id;
      if (x.faction === 0) this.toast(x.text, x.level);
    }
  }

  toast(text: string, level: Toast['level'] = 'info') {
    const now = performance.now();
    const last = this.toasts[this.toasts.length - 1];
    if (last && last.text === text && now - last.t < 1500) return;
    this.toasts.push({ id: ++this.toastId, text, level, t: now });
    if (this.toasts.length > 6) this.toasts.shift();
  }

  snapshot(): HudSnapshot {
    const s = this.world.s;
    const me = s.factions[0];
    computePopulation(this.world);
    const now = performance.now();
    this.toasts = this.toasts.filter((t) => now - t.t < 6000);
    const r = incomeRates(this.world, 0);
    const rates: Resources = { credits: r.credits * 60, materials: r.materials * 60, fuel: r.fuel * 60, personnel: r.personnel * 60 };
    return {
      time: s.time, speed: this.speed, paused: this.paused, winner: s.winner, menuOpen: this.menuOpen,
      debugOpen: this.debugOpen, resources: { ...me.resources }, rates, pop: { used: me.popUsed, cap: me.popCap },
      selection: this.selectionSummary(), mode: this.mode, toasts: [...this.toasts], coverage: this.coverage,
      regionName: s.region.name, playerColor: me.color, enemyColor: s.factions[1]?.color ?? '#ef4444',
      debug: this.debugOpen ? this.debugInfo() : null,
      stats: { built: me.stats.unitsBuilt, lost: me.stats.unitsLost, enemyLost: s.factions[1]?.stats.unitsLost ?? 0, buildings: me.stats.buildingsBuilt },
      map: {
        view: this.view, hasVector: !!this.vector, hasTerrain: !!s.terrain, showTerrain: this.showTerrain,
        terrainSource: s.terrainInfo ? (s.terrainInfo.source === 'osm' ? 'OpenStreetMap' : 'Procedural') : 'None',
        hoverTerrain: this.hoverTerrainText(),
      },
    };
  }

  private selectionSummary(): SelectionSummary {
    const s = this.world.s;
    if (!this.selection.size) return { kind: 'none' };
    const first = this.selection.values().next().value as number;
    const b = s.buildings.get(first);
    if (b) {
      const fac = s.factions[b.faction];
      const head = b.queue[0];
      return {
        kind: 'building',
        building: {
          id: b.id, type: b.type, faction: b.faction, hp: b.hp, maxHp: b.maxHp, built: b.built, progress: b.progress,
          queue: b.queue.map((q) => ({ type: q.type, progress: q.progress, total: q.total })), hasRally: !!b.rally,
          stockpile: b.stockpile, produces: BUILDING_DEFS[b.type].produces,
          popBlocked: !!head && head.progress >= head.total && fac.popUsed + UNIT_DEFS[head.type].pop > fac.popCap,
        },
      };
    }
    const units: UnitSummary[] = [];
    const types: Partial<Record<UnitType, number>> = {};
    let own = true;
    for (const id of this.selection) {
      const u = s.units.get(id);
      if (!u) continue;
      if (u.faction !== 0) own = false;
      types[u.type] = (types[u.type] ?? 0) + 1;
      if (units.length < 48) units.push({ id: u.id, type: u.type, hp: u.hp, maxHp: u.maxHp, state: u.state, faction: u.faction });
    }
    return { kind: 'units', own, units, count: this.selection.size, types };
  }

  private debugInfo(): DebugInfo {
    const s = this.world.s;
    const c = this.map?.getCenter();
    const z = this.map?.getZoom() ?? 0;
    const active = c ? activePackAt(this.packs, c.lng, c.lat, z) : null;
    return {
      fps: this.fps, tps: this.tps, simMs: this.world.perf.simMs, drawMs: this.renderer?.drawMs ?? 0,
      entities: s.units.size + s.buildings.size + s.fields.size, units: s.units.size, selected: this.selection.size,
      zoom: z, lng: c?.lng ?? 0, lat: c?.lat ?? 0, activePack: active ? `${active.name} (z${active.minzoom}–${active.maxzoom})` : 'none',
      mapErrors: mapErrors.slice(-4).map((e) => e.message), blocked: getBlockedCount(), external: externalResourceCount(),
      flowFields: this.world.grid.flowComputations, aiEnabled: this.aiEnabled, showGrid: this.showGrid,
      terrain: this.hoverTerrainText() ?? 'none',
    };
  }

  /** Terrain under the cursor with its speed effect, e.g. "Major road — foot ×1.3, vehicles ×1.8". */
  hoverTerrainText(): string | null {
    const s = this.world.s;
    if (!s.terrain || this.hover.x < 0 || this.hover.y < 0 || this.hover.x > s.width || this.hover.y > s.height) return null;
    const d = TERRAIN_DEFS[this.world.grid.terrainAt(this.hover.x, this.hover.y)];
    return d.foot === 0 ? d.name : `${d.name} — foot ×${d.foot}, vehicles ×${d.vehicle}`;
  }

  private publish() { this.store.set(this.snapshot()); }

  // ------------------------------------------------------------------ selection
  private setSelectedFlags() {
    for (const u of this.world.s.units.values()) u.selected = this.selection.has(u.id);
  }
  clearSelection() { this.selection.clear(); this.setSelectedFlags(); this.publish(); }
  select(ids: number[], add = false) {
    if (!add) this.selection.clear();
    for (const id of ids) this.selection.add(id);
    this.setSelectedFlags();
    if (this.mode.type !== 'normal' && !this.selectedCrews().length) this.mode = { type: 'normal' };
    this.publish();
  }

  ownSelectedUnits() {
    const out = [];
    for (const id of this.selection) { const u = this.world.s.units.get(id); if (u && u.faction === 0) out.push(u); }
    return out;
  }
  selectedCrews() { return this.ownSelectedUnits().filter((u) => UNIT_DEFS[u.type].canBuild); }
  selectedBuilding() {
    if (this.selection.size !== 1) return null;
    return this.world.s.buildings.get(this.selection.values().next().value as number) ?? null;
  }

  clickSelect(px: number, py: number, shift: boolean) {
    const u = this.renderer.unitAt(this, px, py);
    if (u) {
      if (shift && u.faction === 0 && this.ownSelectedUnits().length === this.selection.size) {
        if (this.selection.has(u.id)) this.selection.delete(u.id); else this.selection.add(u.id);
        this.setSelectedFlags(); this.publish();
      } else this.select([u.id]);
      return;
    }
    const [gx, gy] = this.renderer.toGame(px, py);
    const b = buildingContains(this, gx, gy);
    if (b) { this.select([b.id]); return; }
    if (!shift) this.clearSelection();
  }

  selectInBox(x0: number, y0: number, x1: number, y1: number, shift: boolean) {
    const ids: number[] = [];
    for (const u of this.world.s.units.values()) {
      if (u.faction !== 0) continue;
      const [x, y] = this.renderer.toScreen(u.x, u.y);
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) ids.push(u.id);
    }
    if (shift && this.selectedBuilding()) this.selection.clear();
    if (ids.length || !shift) this.select(ids, shift);
  }

  selectTypeOnScreen(type: UnitType) {
    const r = this.host.getBoundingClientRect();
    const ids: number[] = [];
    for (const u of this.world.s.units.values()) {
      if (u.faction !== 0 || u.type !== type) continue;
      const [x, y] = this.renderer.toScreen(u.x, u.y);
      if (x >= 0 && y >= 0 && x <= r.width && y <= r.height) ids.push(u.id);
    }
    this.select(ids);
  }

  setGroup(n: number) {
    const ids = [...this.selection].filter((id) => this.world.s.units.get(id)?.faction === 0);
    if (!ids.length) return;
    this.groups.set(n, ids);
    this.toast(`Control group ${n}: ${ids.length} unit${ids.length > 1 ? 's' : ''}`);
  }
  addToGroup(n: number) {
    const cur = new Set(this.groups.get(n) ?? []);
    for (const id of this.selection) if (this.world.s.units.get(id)?.faction === 0) cur.add(id);
    this.groups.set(n, [...cur]);
  }
  recallGroup(n: number, center: boolean) {
    const ids = (this.groups.get(n) ?? []).filter((id) => this.world.s.units.has(id));
    this.groups.set(n, ids);
    if (!ids.length) return;
    this.select(ids);
    if (center) {
      const us = ids.map((id) => this.world.s.units.get(id)!);
      this.centerOn(us.reduce((a, u) => a + u.x, 0) / us.length, us.reduce((a, u) => a + u.y, 0) / us.length);
    }
  }

  // ------------------------------------------------------------------ orders
  issue(c: Command, silent = false) {
    const r = applyCommand(this.world, c);
    if (!r.ok && r.reason && !silent) this.toast(r.reason, 'warn');
    return r;
  }

  updateHover(px: number, py: number) {
    if (!this.renderer) return;
    const [gx, gy] = this.renderer.toGame(px, py);
    this.hover = { x: gx, y: gy };
    this.hoverFieldId = null;
    for (const f of this.world.s.fields.values())
      if (Math.hypot(f.x - gx, f.y - gy) <= f.radius) { this.hoverFieldId = f.id; break; }
  }

  /** Smart right-click order for the current selection at a game position. */
  orderAt(gx: number, gy: number, px: number, py: number, attackMove: boolean) {
    const s = this.world.s;
    const sb = this.selectedBuilding();
    if (sb && sb.faction === 0) {
      if (BUILDING_DEFS[sb.type].produces.length) this.setRally(gx, gy);
      return;
    }
    const units = this.ownSelectedUnits();
    if (!units.length) return;
    const ids = units.map((u) => u.id);
    const targetUnit = px >= 0 ? this.renderer.unitAt(this, px, py) : null;
    const targetB = buildingContains(this, gx, gy);
    const field = [...s.fields.values()].find((f) => f.amount > 0 && Math.hypot(f.x - gx, f.y - gy) <= f.radius);
    const enemy = (targetUnit && targetUnit.faction !== 0 ? targetUnit : null) ?? (targetB && targetB.faction !== 0 ? targetB : null);
    const mark = (kind: 'move' | 'attack') => this.markers.push({ x: gx, y: gy, t: performance.now(), kind });

    if (enemy && !attackMove) {
      const armed = units.filter((u) => UNIT_DEFS[u.type].weapon).map((u) => u.id);
      const rest = units.filter((u) => !UNIT_DEFS[u.type].weapon).map((u) => u.id);
      if (armed.length) this.issue({ t: 'attack', faction: 0, ids: armed, targetId: enemy.id });
      if (rest.length) this.issue({ t: 'move', faction: 0, ids: rest, x: gx, y: gy });
      mark('attack');
      return;
    }
    if (targetB && targetB.faction === 0 && !attackMove) {
      const crews = units.filter((u) => UNIT_DEFS[u.type].canBuild);
      const haulers = units.filter((u) => UNIT_DEFS[u.type].haul);
      const handled = new Set<number>();
      if (crews.length && (!targetB.built || targetB.hp < targetB.maxHp)) {
        this.issue({ t: targetB.built ? 'repair' : 'build', faction: 0, ids: crews.map((u) => u.id), buildingId: targetB.id });
        crews.forEach((u) => handled.add(u.id));
      }
      if (haulers.length && targetB.type === 'processing' && targetB.built) {
        this.issue({ t: 'haul', faction: 0, ids: haulers.map((u) => u.id), buildingId: targetB.id });
        haulers.forEach((u) => handled.add(u.id));
      }
      const rest = ids.filter((id) => !handled.has(id));
      if (rest.length) this.issue({ t: 'move', faction: 0, ids: rest, x: gx, y: gy });
      mark('move');
      return;
    }
    if (field && !attackMove) {
      const gatherers = units.filter((u) => UNIT_DEFS[u.type].gather).map((u) => u.id);
      const rest = units.filter((u) => !UNIT_DEFS[u.type].gather).map((u) => u.id);
      if (gatherers.length) this.issue({ t: 'gather', faction: 0, ids: gatherers, fieldId: field.id });
      if (rest.length) this.issue({ t: 'move', faction: 0, ids: rest, x: gx, y: gy });
      mark('move');
      return;
    }
    this.issue({ t: 'move', faction: 0, ids, x: gx, y: gy, attackMove });
    mark(attackMove ? 'attack' : 'move');
  }

  setMode(m: Mode) { this.mode = m; this.host.classList.toggle('targeting', m.type !== 'normal'); this.publish(); }

  beginPlacement(type: BuildingType) {
    const d = BUILDING_DEFS[type];
    if (!this.selectedCrews().length) { this.toast('Select a construction crew first', 'warn'); return; }
    if (d.requires && ![...this.world.s.buildings.values()].some((b) => b.faction === 0 && b.type === d.requires && b.built)) {
      this.toast(`${d.name} requires a ${BUILDING_DEFS[d.requires].name}`, 'warn'); return;
    }
    const res = this.world.s.factions[0].resources;
    if (!canAfford(res, d.cost)) { this.toast(`Cannot afford ${d.name}: not enough ${missingResources(res, d.cost).join(', ')}`, 'warn'); return; }
    this.setMode({ type: 'place', building: type });
  }

  placementPreview(): { type: BuildingType; cx: number; cy: number; ok: boolean; reason?: string } | null {
    if (this.mode.type !== 'place' || this.hover.x < -1e5) return null;
    const type = this.mode.building, d = BUILDING_DEFS[type], cell = this.world.s.cell;
    const cx = Math.round(this.hover.x / cell - d.w / 2), cy = Math.round(this.hover.y / cell - d.h / 2);
    const r = this.world.grid.canPlace(type, cx, cy);
    const afford = canAfford(this.world.s.factions[0].resources, d.cost);
    return { type, cx, cy, ok: r.ok && afford, reason: r.reason ?? (afford ? undefined : 'Cannot afford') };
  }

  confirmPlacement(_gx: number, _gy: number, keep: boolean) {
    const pv = this.placementPreview();
    if (!pv) return;
    const crews = this.selectedCrews();
    const r = this.issue({ t: 'place', faction: 0, ids: crews.map((u) => u.id), type: pv.type, cx: pv.cx, cy: pv.cy });
    if (r.ok) {
      const d = BUILDING_DEFS[pv.type];
      this.markers.push({ x: (pv.cx + d.w / 2) * this.world.s.cell, y: (pv.cy + d.h / 2) * this.world.s.cell, t: performance.now(), kind: 'move' });
      if (!keep) this.setMode({ type: 'normal' });
    }
  }

  beginAttackMove() { if (this.ownSelectedUnits().some((u) => UNIT_DEFS[u.type].weapon)) this.setMode({ type: 'attackMove' }); }
  beginRally() { if (this.selectedBuilding()?.faction === 0) this.setMode({ type: 'rally' }); }
  setRally(gx: number, gy: number) {
    const b = this.selectedBuilding();
    if (!b || b.faction !== 0) return;
    this.issue({ t: 'rally', faction: 0, buildingId: b.id, x: gx, y: gy });
    this.markers.push({ x: gx, y: gy, t: performance.now(), kind: 'rally' });
    this.publish();
  }
  stopSelected() { const ids = this.ownSelectedUnits().map((u) => u.id); if (ids.length) this.issue({ t: 'stop', faction: 0, ids }); }
  queueUnit(buildingId: number, unit: UnitType) { this.issue({ t: 'queue', faction: 0, buildingId, unit }); this.publish(); }
  cancelQueue(buildingId: number, index: number) { this.issue({ t: 'cancel', faction: 0, buildingId, index }); this.publish(); }
  deleteSelected() {
    const b = this.selectedBuilding();
    if (b && b.faction === 0 && !b.built) { this.issue({ t: 'cancelConstruction', faction: 0, buildingId: b.id }); this.clearSelection(); }
  }
  gatherNearest() {
    const units = this.ownSelectedUnits().filter((u) => UNIT_DEFS[u.type].gather);
    if (!units.length) return;
    const c = { x: units[0].x, y: units[0].y };
    let best = null as null | { id: number; d: number };
    for (const f of this.world.s.fields.values()) {
      if (f.amount <= 0) continue;
      const d = Math.hypot(f.x - c.x, f.y - c.y);
      if (!best || d < best.d) best = { id: f.id, d };
    }
    if (best) this.issue({ t: 'gather', faction: 0, ids: units.map((u) => u.id), fieldId: best.id });
  }
  repairNearest() {
    const crews = this.selectedCrews();
    if (!crews.length) return;
    const damaged = [...this.world.s.buildings.values()].filter((b) => b.faction === 0 && (!b.built || b.hp < b.maxHp))
      .sort((a, b) => distToBuilding(a, crews[0].x, crews[0].y, this.world.s.cell) - distToBuilding(b, crews[0].x, crews[0].y, this.world.s.cell))[0];
    if (!damaged) { this.toast('No damaged or unfinished structures'); return; }
    this.issue({ t: damaged.built ? 'repair' : 'build', faction: 0, ids: crews.map((u) => u.id), buildingId: damaged.id });
  }

  // ------------------------------------------------------------------ camera
  centerOn(x: number, y: number) { this.map.jumpTo({ center: this.frame.gameToLngLat(x, y) }); }
  centerOnBase() {
    const hq = [...this.world.s.buildings.values()].find((b) => b.faction === 0);
    if (hq) this.centerOn(hq.x, hq.y);
  }

  // ------------------------------------------------------------------ toggles
  togglePause() { this.paused = !this.paused; this.publish(); }
  setSpeed(v: number) { this.speed = v; this.paused = false; this.publish(); }
  cycleSpeed(dir: number) {
    const i = SPEEDS.indexOf(this.speed);
    this.setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i + dir))]);
  }
  toggleGrid() { this.showGrid = !this.showGrid; this.publish(); }
  setView(v: MapView) {
    if (!this.vector && v !== 'satellite') { this.toast('No roads & terrain data for this match — start a new game with roads & terrain enabled', 'warn'); return; }
    this.view = v;
    if (this.map?.isStyleLoaded()) applyView(this.map, v, !!this.vector);
    else this.map?.once('load', () => applyView(this.map, this.view, !!this.vector));
    this.minimap.refreshBackground();
    this.publish();
  }
  cycleView() {
    const order: MapView[] = ['satellite', 'schematic', 'hybrid'];
    const next = order[(order.indexOf(this.view) + 1) % order.length];
    this.setView(next);
    if (this.vector) this.toast(`Map style: ${VIEW_LABELS[next]}`);
  }
  toggleTerrain() {
    if (!this.world.s.terrain) { this.toast('This match has no terrain (open ground)', 'warn'); return; }
    this.showTerrain = !this.showTerrain; this.publish();
  }
  toggleLabels() { this.showLabels = !this.showLabels; this.publish(); }
  toggleDebug() { this.debugOpen = !this.debugOpen; this.publish(); }
  toggleAI() { this.aiEnabled = !this.aiEnabled; this.toast(`AI ${this.aiEnabled ? 'enabled' : 'disabled'}`); this.publish(); }
  toggleMenu() { this.menuOpen = !this.menuOpen; this.publish(); }
  setMenu(open: boolean) { this.menuOpen = open; this.publish(); }

  // ------------------------------------------------------------------ debug tools
  debugSpawn(n: number, hostile = false) {
    const c = this.map.getCenter();
    const [cx, cy] = this.frame.lngLatToGame(c.lng, c.lat);
    const types: UnitType[] = ['infantry', 'infantry', 'armour', 'logistics', 'crew'];
    const side = Math.ceil(Math.sqrt(n));
    let made = 0;
    const s = this.world.s;
    for (let i = 0; made < n && i < n * 3; i++) {
      const x = cx + ((i % side) - side / 2) * 16, y = cy + (Math.floor(i / side) - side / 2) * 16;
      if (x < 5 || y < 5 || x > s.width - 5 || y > s.height - 5 || this.world.grid.blockedAt(x, y)) continue;
      spawnUnit(this.world, types[made % types.length], hostile ? 1 : 0, x, y);
      made++;
    }
    this.toast(`Spawned ${made} ${hostile ? 'hostile' : 'friendly'} units`);
  }
  debugAddResources() {
    const r = this.world.s.factions[0].resources;
    r.credits += 1000; r.materials += 1000; r.fuel += 500; r.personnel += 300;
    this.publish();
  }

  // ------------------------------------------------------------------ save / load
  async save(name: string) {
    const s = this.world.s;
    const data = serialize(s);
    const id = `save-${Date.now().toString(36)}`;
    await writeSave({
      id, name, createdAt: Date.now(), gameTime: s.time, regionName: s.region.name, regionBounds: s.region.bounds,
      units: s.units.size, buildings: s.buildings.size,
    }, data);
    this.toast(`Game saved: ${name}`, 'good');
    return id;
  }
  async quickSave() {
    const s = this.world.s;
    const m = Math.floor(s.time / 60), sec = Math.floor(s.time % 60);
    try { await this.save(`Quick save — ${s.region.name} ${m}:${String(sec).padStart(2, '0')}`); }
    catch (e) { this.toast(`Save failed: ${(e as Error).message}`, 'bad'); }
  }
}
