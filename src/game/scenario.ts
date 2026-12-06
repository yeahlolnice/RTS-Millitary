import { createAIMemory, AI_PROFILES } from './ai';
import { CELL, STARTING_RESOURCES } from './defs';
import { randRange } from './rng';
import { createWorld, spawnBuilding, spawnUnit, type World } from './state';
import type { Faction, GameState, MatchSettings, RegionInfo, ResourceField } from './types';

export interface NewGameOptions {
  region: RegionInfo;
  widthM: number;
  heightM: number;
  settings: MatchSettings;
}

export const FACTION_NAMES = ['Meridian Coalition', 'Crimson Directorate'];

/** Builds a new match: two mirrored bases and procedurally placed (fictional) resource fields. */
export function createScenario(o: NewGameOptions): World {
  const cols = Math.max(40, Math.floor(o.widthM / CELL));
  const rows = Math.max(40, Math.floor(o.heightM / CELL));
  const start = STARTING_RESOURCES[o.settings.startingResources];
  const mkFaction = (id: number, isAI: boolean): Faction => ({
    id, name: FACTION_NAMES[id], color: id === 0 ? o.settings.playerColor : o.settings.enemyColor, isAI,
    resources: { ...start }, incomeMult: isAI ? AI_PROFILES[o.settings.difficulty].incomeMult : 1,
    popUsed: 0, popCap: 0, defeated: false,
    stats: { unitsBuilt: 0, unitsLost: 0, kills: 0, buildingsBuilt: 0 },
  });
  const s: GameState = {
    version: 1, tick: 0, time: 0, rng: o.settings.seed >>> 0, nextId: 1,
    region: o.region, width: cols * CELL, height: rows * CELL, cols, rows, cell: CELL,
    settings: o.settings, factions: [mkFaction(0, false), mkFaction(1, true)],
    units: new Map(), buildings: new Map(), fields: new Map(),
    ai: [createAIMemory(1, o.settings.difficulty)], winner: null, fx: [], notices: [],
  };

  // ---- bases (point-symmetric) ----
  const bases = [
    { cx: Math.round(cols * 0.17), cy: Math.round(rows * 0.18) },
    { cx: cols - Math.round(cols * 0.17) - 3, cy: rows - Math.round(rows * 0.18) - 3 },
  ];
  const mirror = (x: number, y: number) => ({ x: s.width - x, y: s.height - y });

  // ---- resource fields ----
  const fields: ResourceField[] = [];
  const amountMult = o.settings.resourceDensity === 'rich' ? 1.6 : o.settings.resourceDensity === 'sparse' ? 0.7 : 1;
  const addPair = (kind: 'materials' | 'fuel', x: number, y: number, amount: number) => {
    const radius = kind === 'fuel' ? 55 : 70;
    for (const p of [{ x, y }, mirror(x, y)]) {
      fields.push({ id: 0, kind, x: p.x, y: p.y, amount: amount * amountMult, maxAmount: amount * amountMult, radius });
    }
  };
  const b0x = (bases[0].cx + 1.5) * CELL, b0y = (bases[0].cy + 1.5) * CELL;
  addPair('materials', b0x + 8 * CELL, b0y + 2 * CELL, 2500);
  addPair('materials', b0x + 1 * CELL, b0y + 8.5 * CELL, 2500);
  addPair('fuel', b0x + 7 * CELL, b0y + 8 * CELL, 1500);
  const extra = o.settings.resourceDensity === 'rich' ? 5 : o.settings.resourceDensity === 'sparse' ? 2 : 3;
  let guard = 0;
  for (let i = 0; i < extra && guard < 400; guard++) {
    const x = randRange(s, 0.15, 0.85) * s.width, y = randRange(s, 0.15, 0.85) * s.height;
    const m = mirror(x, y);
    const farFromBases = Math.hypot(x - b0x, y - b0y) > 14 * CELL && Math.hypot(x - (s.width - b0x), y - (s.height - b0y)) > 14 * CELL;
    const apart = fields.every((f) => Math.hypot(f.x - x, f.y - y) > 8 * CELL && Math.hypot(f.x - m.x, f.y - m.y) > 8 * CELL);
    if (!farFromBases || !apart || Math.hypot(x - m.x, y - m.y) < 8 * CELL) continue;
    addPair(i % 2 ? 'fuel' : 'materials', x, y, i % 2 ? 2000 : 3500);
    i++;
  }
  for (const f of fields) { f.id = s.nextId++; s.fields.set(f.id, f); }

  const w = createWorld(s);
  bases.forEach((b, faction) => {
    const hq = spawnBuilding(w, 'hq', faction, b.cx, b.cy, true);
    const dir = faction === 0 ? 1 : -1;
    const ox = hq.x + dir * 3 * CELL, oy = hq.y + dir * 0.5 * CELL;
    spawnUnit(w, 'crew', faction, ox, oy - 15);
    spawnUnit(w, 'crew', faction, ox, oy + 15);
    spawnUnit(w, 'infantry', faction, ox + dir * 30, oy - 15);
    spawnUnit(w, 'infantry', faction, ox + dir * 30, oy + 15);
  });
  return w;
}
