import { BUILDING_DEFS, CELL, UNIT_DEFS } from './defs';
import { Grid } from './grid';
import { SpatialHash } from './spatial';
import type { Building, BuildingType, FactionId, GameState, Notice, Unit, UnitType } from './types';

/** Runtime wrapper: the serialisable GameState plus derived acceleration structures. */
export interface World {
  s: GameState;
  grid: Grid;
  hash: SpatialHash;
  /** id -> entity lookups are on s.units / s.buildings (Maps). */
  perf: { simMs: number; ticks: number };
}

export function createWorld(s: GameState): World {
  const w: World = {
    s, grid: new Grid(s), hash: new SpatialHash(100, Math.ceil(s.width / 100) + 1),
    perf: { simMs: 0, ticks: 0 },
  };
  w.hash.rebuild(s.units.values());
  return w;
}

export function spawnUnit(w: World, type: UnitType, faction: FactionId, x: number, y: number): Unit {
  const d = UNIT_DEFS[type];
  const u: Unit = {
    kind: 'unit', id: w.s.nextId++, type, faction, x, y, px: x, py: y, dest: null,
    speed: d.speed, hp: d.hp, maxHp: d.hp, state: 'idle', selected: false, cost: { ...d.cost },
    order: { type: 'idle' }, targetId: null, cooldown: 0, acquireTimer: 0, losTimer: 0,
    direct: true, carry: null, heading: faction === 0 ? 0 : Math.PI,
  };
  w.s.units.set(u.id, u);
  return u;
}

export function spawnBuilding(
  w: World, type: BuildingType, faction: FactionId, cx: number, cy: number, built: boolean,
): Building {
  const d = BUILDING_DEFS[type];
  const b: Building = {
    kind: 'building', id: w.s.nextId++, type, faction, cx, cy, w: d.w, h: d.h,
    x: (cx + d.w / 2) * w.s.cell, y: (cy + d.h / 2) * w.s.cell,
    hp: built ? d.hp : Math.max(1, d.hp * 0.1), maxHp: d.hp, built, progress: built ? 1 : 0,
    queue: [], rally: null, stockpile: 0, cooldown: 0, targetId: null, acquireTimer: 0,
  };
  w.s.buildings.set(b.id, b);
  w.grid.place(b);
  return b;
}

export function removeBuilding(w: World, b: Building) {
  w.s.buildings.delete(b.id);
  w.grid.remove(b);
}

let noticeSeq = 0;
export function notify(s: GameState, faction: FactionId, text: string, level: Notice['level'] = 'info') {
  // de-duplicate identical notices within 1.5 s
  const last = s.notices[s.notices.length - 1];
  if (last && last.text === text && last.faction === faction && s.time - last.time < 1.5) return;
  s.notices.push({ id: ++noticeSeq, faction, text, level, time: s.time });
  if (s.notices.length > 50) s.notices.splice(0, s.notices.length - 50);
}

export function entityById(s: GameState, id: number | null) {
  if (id == null) return undefined;
  return s.units.get(id) ?? s.buildings.get(id);
}

export function cellCenter(c: number) { return (c + 0.5) * CELL; }
