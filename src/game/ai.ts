import { applyCommand } from './commands';
import { BUILDING_DEFS, UNIT_DEFS, canAfford } from './defs';
import { distToBuilding } from './grid';
import { nextRandom } from './rng';
import type { World } from './state';
import { nearestField } from './systems/orders';
import type { AIMemory, Building, BuildingType, Cost, Difficulty, Resources, Unit } from './types';

export const AI_PROFILES: Record<Difficulty, { incomeMult: number; firstWave: number; waveSize: number; interval: number }> = {
  easy: { incomeMult: 0.75, firstWave: 360, waveSize: 6, interval: 210 },
  normal: { incomeMult: 1.0, firstWave: 240, waveSize: 8, interval: 160 },
  hard: { incomeMult: 1.35, firstWave: 170, waveSize: 10, interval: 120 },
};

const BUILD_ORDER: BuildingType[] = [
  'depot', 'barracks', 'power', 'processing', 'factory', 'depot', 'barracks', 'depot', 'processing', 'depot', 'factory', 'depot',
];
const LATE_CYCLE: BuildingType[] = ['depot', 'barracks', 'depot', 'factory', 'processing'];

export function createAIMemory(faction: number, difficulty: Difficulty): AIMemory {
  const p = AI_PROFILES[difficulty];
  return { faction, thinkTimer: 2, buildIndex: 0, nextWaveAt: p.firstWave, waveSize: p.waveSize, waves: 0, difficulty };
}

function withReserve(cost: Cost, extra: number): Cost {
  const out: Cost = {};
  for (const k in cost) (out as any)[k] = (cost as any)[k] + extra;
  return out;
}

function findSite(w: World, type: BuildingType, ax: number, ay: number, rMin: number, rMax: number): { cx: number; cy: number } | null {
  const g = w.grid, d = BUILDING_DEFS[type], cell = w.s.cell;
  for (let r = rMin; r <= rMax; r++) {
    const tries = 6 + r * 2;
    const a0 = nextRandom(w.s) * Math.PI * 2;
    for (let i = 0; i < tries; i++) {
      const a = a0 + (i / tries) * Math.PI * 2;
      const cx = Math.round(ax / cell + Math.cos(a) * r - d.w / 2);
      const cy = Math.round(ay / cell + Math.sin(a) * r - d.h / 2);
      if (g.canPlace(type, cx, cy).ok) return { cx, cy };
    }
  }
  return null;
}

export function updateAI(w: World, mem: AIMemory, dt: number) {
  mem.thinkTimer -= dt;
  if (mem.thinkTimer > 0) return;
  mem.thinkTimer = 1;
  const s = w.s;
  const me = s.factions[mem.faction];
  if (me.defeated) return;
  const F = mem.faction;
  const res: Resources = me.resources;

  const units: Unit[] = [], buildings: Building[] = [];
  for (const u of s.units.values()) if (u.faction === F) units.push(u);
  for (const b of s.buildings.values()) if (b.faction === F) buildings.push(b);
  const byType = (t: string) => units.filter((u) => u.type === t);
  const bType = (t: BuildingType) => buildings.filter((b) => b.type === t);
  const crews = byType('crew');
  const hq = bType('hq').find((b) => b.built) ?? buildings[0];
  if (!hq) return;
  const issue = (c: any) => applyCommand(w, { ...c, faction: F });

  // ---- 1. economy: keep enough crews --------------------------------------------------
  const wantCrews = 3 + bType('processing').length;
  for (const h of bType('hq')) {
    if (h.built && crews.length + h.queue.length < wantCrews && h.queue.length === 0)
      issue({ t: 'queue', buildingId: h.id, unit: 'crew' });
  }

  // ---- 2. finish unbuilt structures, otherwise start the next one ----------------------
  const unbuilt = buildings.filter((b) => !b.built);
  const building = new Set(crews.filter((u) => u.order.type === 'build').map((u) => (u.order as any).buildingId));
  for (const b of unbuilt) {
    if (building.has(b.id)) continue;
    const crew = crews.filter((u) => u.order.type !== 'build').sort((a, c) => distToBuilding(b, a.x, a.y, s.cell) - distToBuilding(b, c.x, c.y, s.cell))[0];
    if (crew) issue({ t: 'build', ids: [crew.id], buildingId: b.id });
  }
  if (unbuilt.length === 0 && crews.length > 0) {
    let next: BuildingType = me.popUsed >= me.popCap - 3 && me.popCap < 200
      ? 'depot'
      : BUILD_ORDER[mem.buildIndex] ?? LATE_CYCLE[(mem.buildIndex - BUILD_ORDER.length) % LATE_CYCLE.length];
    const d = BUILDING_DEFS[next];
    if (d.requires && !buildings.some((b) => b.type === d.requires && b.built)) next = d.requires;
    if (canAfford(res, BUILDING_DEFS[next].cost)) {
      let site: { cx: number; cy: number } | null = null;
      if (next === 'processing') {
        const f = nearestField(w, hq.x, hq.y, 1500);
        if (f) site = findSite(w, next, f.x, f.y, 4, 7);
      }
      site ??= findSite(w, next, hq.x, hq.y, 4, 16);
      if (site) {
        const crew = crews.find((u) => u.order.type !== 'build') ?? crews[0];
        const r = issue({ t: 'place', ids: [crew.id], type: next, cx: site.cx, cy: site.cy });
        if (r.ok && next === (BUILD_ORDER[mem.buildIndex] ?? next)) mem.buildIndex++;
        else if (r.ok) { /* emergency depot / prerequisite: keep the build index */ }
      } else mem.buildIndex++;
    }
  }

  // ---- 3. idle crews gather (balance materials / fuel) ---------------------------------
  for (const u of crews) {
    if (u.order.type !== 'idle') continue;
    const kind = res.fuel * 2 < res.materials ? 'fuel' : 'materials';
    const f = nearestField(w, u.x, u.y, 2500, kind) ?? nearestField(w, u.x, u.y, 2500);
    if (f) issue({ t: 'gather', ids: [u.id], fieldId: f.id });
  }

  // ---- 4. logistics haul from processing facilities ------------------------------------
  const procs = bType('processing').filter((b) => b.built);
  for (const u of byType('logistics')) {
    if (u.order.type === 'idle' && procs.length) {
      const p = procs[u.id % procs.length];
      issue({ t: 'haul', ids: [u.id], buildingId: p.id });
    }
  }

  // ---- 5. production ----------------------------------------------------------------
  const nextBuildCost = BUILDING_DEFS[BUILD_ORDER[mem.buildIndex] ?? 'depot'].cost;
  const spare = canAfford(res, withReserve(nextBuildCost, 0)) || res.credits > 400;
  for (const b of bType('barracks')) {
    if (b.built && b.queue.length < 2 && spare && canAfford(res, UNIT_DEFS.infantry.cost))
      issue({ t: 'queue', buildingId: b.id, unit: 'infantry' });
  }
  for (const b of bType('factory')) {
    if (!b.built || b.queue.length >= 2) continue;
    const wantLogistics = byType('logistics').length < procs.length;
    const unit = wantLogistics ? 'logistics' : 'armour';
    if (canAfford(res, UNIT_DEFS[unit].cost) && (spare || wantLogistics)) issue({ t: 'queue', buildingId: b.id, unit });
  }

  // ---- 6. army: defend, then attack in waves ------------------------------------------
  const army = units.filter((u) => u.type === 'infantry' || u.type === 'armour');
  let threat: Unit | null = null;
  for (const u of s.units.values()) {
    if (u.faction === F) continue;
    for (const b of buildings) if (distToBuilding(b, u.x, u.y, s.cell) < 450) { threat = u; break; }
    if (threat) break;
  }
  if (threat) {
    const defenders = army.filter((u) => u.order.type === 'idle' || (u.order.type === 'move' && Math.hypot(u.x - hq.x, u.y - hq.y) < 900));
    if (defenders.length) issue({ t: 'move', ids: defenders.map((u) => u.id), x: threat.x, y: threat.y, attackMove: true });
    return;
  }
  const idleArmy = army.filter((u) => u.order.type === 'idle');
  if (s.time >= mem.nextWaveAt && idleArmy.length >= mem.waveSize) {
    let target: Building | null = null, bd = Infinity;
    for (const b of s.buildings.values()) {
      if (b.faction === F) continue;
      const d = Math.hypot(b.x - hq.x, b.y - hq.y);
      if (d < bd) { bd = d; target = b; }
    }
    if (target) {
      issue({ t: 'move', ids: idleArmy.map((u) => u.id), x: target.x, y: target.y, attackMove: true });
      mem.waves++;
      mem.waveSize = Math.min(30, mem.waveSize + 2);
      mem.nextWaveAt = s.time + AI_PROFILES[mem.difficulty].interval;
    }
  } else if (idleArmy.length) {
    // muster between the base and the map centre
    const mx = hq.x + (s.width / 2 - hq.x) * 0.25, my = hq.y + (s.height / 2 - hq.y) * 0.25;
    const far = idleArmy.filter((u) => Math.hypot(u.x - mx, u.y - my) > 250);
    if (far.length) issue({ t: 'move', ids: far.map((u) => u.id), x: mx, y: my, attackMove: true });
  }
}
