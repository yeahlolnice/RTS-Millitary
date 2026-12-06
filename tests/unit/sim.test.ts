import { describe, expect, it } from 'vitest';
import { applyCommand } from '../../src/game/commands';
import { BUILDING_DEFS, DT, UNIT_DEFS } from '../../src/game/defs';
import { deserialize, serialize } from '../../src/game/save';
import { createScenario } from '../../src/game/scenario';
import { tick } from '../../src/game/sim';
import type { World } from '../../src/game/state';
import type { MatchSettings } from '../../src/game/types';
import { GeoFrame, boundsAround, boundsSizeM } from '../../src/map/geoFrame';

const settings = (over: Partial<MatchSettings> = {}): MatchSettings => ({
  difficulty: 'normal', startingResources: 'standard', resourceDensity: 'normal', aiEnabled: true,
  playerColor: '#3b82f6', enemyColor: '#ef4444', seed: 1234, ...over,
});
const newWorld = (over: Partial<MatchSettings> = {}) => createScenario({
  region: { name: 'Test', bounds: [170.4, -44.05, 170.46, -44.0], packIds: [] },
  widthM: 4800, heightM: 4800, settings: settings(over),
});
const run = (w: World, seconds: number, ai = true) => { for (let i = 0; i < seconds / DT; i++) tick(w, ai); };
const playerUnits = (w: World, type?: string) => [...w.s.units.values()].filter((u) => u.faction === 0 && (!type || u.type === type));

describe('GeoFrame', () => {
  it('round-trips game ⇄ lng/lat and matches ground distance near the centre', () => {
    const b = boundsAround([170.47, -44.0], 4800, 4800);
    const size = boundsSizeM(b);
    expect(size.width).toBeCloseTo(4800, -1);
    const f = GeoFrame.forBounds(b);
    const [x, y] = f.lngLatToGame(b[2], b[3]);
    expect(x).toBeGreaterThan(4700); expect(x).toBeLessThan(4900);
    expect(y).toBeGreaterThan(4700); expect(y).toBeLessThan(4900);
    const ll = f.gameToLngLat(1234, 2345);
    const back = f.lngLatToGame(ll[0], ll[1]);
    expect(back[0]).toBeCloseTo(1234, 6); expect(back[1]).toBeCloseTo(2345, 6);
  });
});

describe('scenario', () => {
  it('starts each faction with an HQ, two crews and two infantry squads', () => {
    const w = newWorld();
    for (const f of [0, 1]) {
      const units = [...w.s.units.values()].filter((u) => u.faction === f);
      expect(units.filter((u) => u.type === 'crew')).toHaveLength(2);
      expect(units.filter((u) => u.type === 'infantry')).toHaveLength(2);
      expect([...w.s.buildings.values()].filter((b) => b.faction === f && b.type === 'hq')).toHaveLength(1);
    }
    expect(w.s.fields.size).toBeGreaterThanOrEqual(6);
  });
  it('is deterministic for a given seed', () => {
    const a = newWorld(), b = newWorld();
    run(a, 60); run(b, 60);
    expect(JSON.stringify(serialize(a.s))).toEqual(JSON.stringify(serialize(b.s)));
  });
});

describe('movement', () => {
  it('moves a group to a destination around a building', () => {
    const w = newWorld({ aiEnabled: false });
    const inf = playerUnits(w, 'infantry');
    const hq = [...w.s.buildings.values()].find((b) => b.faction === 0)!;
    // target directly behind the HQ relative to the units
    const tx = hq.x - 300, ty = hq.y;
    applyCommand(w, { t: 'move', faction: 0, ids: inf.map((u) => u.id), x: tx, y: ty });
    run(w, 40, false);
    for (const u of inf) expect(Math.hypot(u.x - tx, u.y - ty)).toBeLessThan(40);
    for (const u of inf) expect(w.grid.blockedAt(u.x, u.y)).toBe(false);
  });
});

describe('construction and production', () => {
  it('validates placement, builds a barracks and produces infantry', () => {
    const w = newWorld({ aiEnabled: false });
    const crews = playerUnits(w, 'crew');
    const hq = [...w.s.buildings.values()].find((b) => b.faction === 0)!;
    // overlapping placement is rejected
    expect(applyCommand(w, { t: 'place', faction: 0, ids: [crews[0].id], type: 'barracks', cx: hq.cx, cy: hq.cy }).ok).toBe(false);
    // factory needs a power generator
    const f = applyCommand(w, { t: 'place', faction: 0, ids: [crews[0].id], type: 'factory', cx: hq.cx + 8, cy: hq.cy });
    expect(f.ok).toBe(false); expect(f.reason).toMatch(/Power/);
    const credits0 = w.s.factions[0].resources.credits;
    const r = applyCommand(w, { t: 'place', faction: 0, ids: crews.map((c) => c.id), type: 'barracks', cx: hq.cx - 5, cy: hq.cy + 5 });
    expect(r.ok).toBe(true);
    expect(w.s.factions[0].resources.credits).toBeCloseTo(credits0 - BUILDING_DEFS.barracks.cost.credits!, 5);
    run(w, 40, false);
    const brk = w.s.buildings.get(r.id!)!;
    expect(brk.built).toBe(true);
    expect(applyCommand(w, { t: 'queue', faction: 0, buildingId: brk.id, unit: 'infantry' }).ok).toBe(true);
    applyCommand(w, { t: 'rally', faction: 0, buildingId: brk.id, x: brk.x + 200, y: brk.y });
    run(w, UNIT_DEFS.infantry.buildTime + 1, false);
    expect(playerUnits(w, 'infantry')).toHaveLength(3);
  });
  it('refunds cancelled production and rejects unaffordable items', () => {
    const w = newWorld({ aiEnabled: false, startingResources: 'low' });
    const hq = [...w.s.buildings.values()].find((b) => b.faction === 0)!;
    const before = { ...w.s.factions[0].resources };
    expect(applyCommand(w, { t: 'queue', faction: 0, buildingId: hq.id, unit: 'crew' }).ok).toBe(true);
    expect(applyCommand(w, { t: 'cancel', faction: 0, buildingId: hq.id, index: 0 }).ok).toBe(true);
    expect(w.s.factions[0].resources.credits).toBeCloseTo(before.credits, 5);
    w.s.factions[0].resources.credits = 10;
    const r = applyCommand(w, { t: 'queue', faction: 0, buildingId: hq.id, unit: 'crew' });
    expect(r.ok).toBe(false); expect(r.reason).toMatch(/Credits/);
  });
  it('crews gather and deposit resources', () => {
    const w = newWorld({ aiEnabled: false });
    const crews = playerUnits(w, 'crew');
    const field = [...w.s.fields.values()].sort((a, b) => Math.hypot(a.x - crews[0].x, a.y - crews[0].y) - Math.hypot(b.x - crews[0].x, b.y - crews[0].y))[0];
    const amount0 = field.amount;
    applyCommand(w, { t: 'gather', faction: 0, ids: crews.map((c) => c.id), fieldId: field.id });
    run(w, 60, false);
    expect(field.amount).toBeLessThan(amount0);
  });
});

describe('AI and match flow', () => {
  it('AI builds an economy and army within 8 minutes', () => {
    const w = newWorld();
    run(w, 480);
    const aiBuildings = [...w.s.buildings.values()].filter((b) => b.faction === 1 && b.built);
    const aiArmy = [...w.s.units.values()].filter((u) => u.faction === 1 && (u.type === 'infantry' || u.type === 'armour'));
    expect(aiBuildings.length).toBeGreaterThanOrEqual(4);
    expect(aiArmy.length + w.s.factions[1].stats.unitsLost).toBeGreaterThanOrEqual(6);
  }, 30000);
  it('declares victory when all enemy structures are destroyed', () => {
    const w = newWorld({ aiEnabled: false });
    for (const b of w.s.buildings.values()) if (b.faction === 1) b.hp = 0;
    run(w, 1, false);
    expect(w.s.winner).toBe(0);
  });
});

describe('save / load', () => {
  it('round-trips a match mid-game and continues identically', () => {
    const a = newWorld();
    run(a, 120);
    const saved = JSON.parse(JSON.stringify(serialize(a.s)));
    const b = deserialize(saved);
    run(a, 30); run(b, 30);
    expect(JSON.stringify(serialize(b.s))).toEqual(JSON.stringify(serialize(a.s)));
  });
});
