import { BUILDING_DEFS, MAX_QUEUE, UNIT_DEFS, canAfford, missingResources, pay, refund } from './defs';
import { removeBuilding, spawnBuilding, type World } from './state';
import type { BuildingType, FactionId, Unit, UnitType } from './types';
import { setIdle } from './systems/orders';

/**
 * Every change of intent (player input or AI decision) is a Command. Commands are validated
 * against the issuing faction, so the AI plays by exactly the same rules as the player.
 */
export type Command =
  | { t: 'move'; faction: FactionId; ids: number[]; x: number; y: number; attackMove?: boolean }
  | { t: 'attack'; faction: FactionId; ids: number[]; targetId: number }
  | { t: 'stop'; faction: FactionId; ids: number[] }
  | { t: 'gather'; faction: FactionId; ids: number[]; fieldId: number }
  | { t: 'haul'; faction: FactionId; ids: number[]; buildingId: number }
  | { t: 'build'; faction: FactionId; ids: number[]; buildingId: number }
  | { t: 'repair'; faction: FactionId; ids: number[]; buildingId: number }
  | { t: 'place'; faction: FactionId; ids: number[]; type: BuildingType; cx: number; cy: number }
  | { t: 'queue'; faction: FactionId; buildingId: number; unit: UnitType }
  | { t: 'cancel'; faction: FactionId; buildingId: number; index: number }
  | { t: 'cancelConstruction'; faction: FactionId; buildingId: number }
  | { t: 'rally'; faction: FactionId; buildingId: number; x: number; y: number };

export interface CommandResult { ok: boolean; reason?: string; id?: number }

const OK: CommandResult = { ok: true };

function own(w: World, faction: FactionId, ids: number[]): Unit[] {
  const out: Unit[] = [];
  for (const id of ids) {
    const u = w.s.units.get(id);
    if (u && u.faction === faction) out.push(u);
  }
  return out;
}

/** Formation slots: a compact grid centred on the target, spacing scaled to unit size. */
export function formationSlots(n: number, x: number, y: number, spacing = 18): { x: number; y: number }[] {
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    out.push({ x: x + (c - (cols - 1) / 2) * spacing, y: y + ((rows - 1) / 2 - r) * spacing });
  }
  return out;
}

export function hasBuilt(w: World, faction: FactionId, type: BuildingType) {
  for (const b of w.s.buildings.values()) if (b.faction === faction && b.type === type && b.built) return true;
  return false;
}

export function applyCommand(w: World, c: Command): CommandResult {
  const s = w.s;
  const fac = s.factions[c.faction];
  if (!fac || fac.defeated) return { ok: false, reason: 'Faction defeated' };
  switch (c.t) {
    case 'move': {
      const units = own(w, c.faction, c.ids);
      if (!units.length) return { ok: false };
      // assign slots by sorting both units and slots along the move direction (fewer crossings)
      const cx = units.reduce((a, u) => a + u.x, 0) / units.length;
      const cy = units.reduce((a, u) => a + u.y, 0) / units.length;
      const ang = Math.atan2(c.y - cy, c.x - cx);
      const px = -Math.sin(ang), py = Math.cos(ang);
      // slots that fall in water or buildings snap to the nearest passable cell
      const slots = formationSlots(units.length, c.x, c.y).map((p) => w.grid.nearestFree(
        Math.min(Math.max(p.x, 5), s.width - 5), Math.min(Math.max(p.y, 5), s.height - 5),
      ));
      // one shared, terrain-weighted path goal for the whole group (a single flow field)
      const goal = w.grid.nearestFree(Math.min(Math.max(c.x, 5), s.width - 5), Math.min(Math.max(c.y, 5), s.height - 5));
      const key = (p: { x: number; y: number }) => p.x * px + p.y * py;
      units.sort((a, b) => key(a) - key(b));
      slots.sort((a, b) => key(a) - key(b));
      units.forEach((u, i) => {
        u.order = { type: 'move', x: slots[i].x, y: slots[i].y, attackMove: !!c.attackMove, ...(units.length > 1 ? { fx: goal.x, fy: goal.y } : {}) };
        u.targetId = null; u.losTimer = 0; u.state = 'moving';
      });
      return OK;
    }
    case 'attack': {
      const t = s.units.get(c.targetId) ?? s.buildings.get(c.targetId);
      if (!t || t.faction === c.faction) return { ok: false };
      for (const u of own(w, c.faction, c.ids)) {
        if (!UNIT_DEFS[u.type].weapon) continue;
        u.order = { type: 'attack', targetId: t.id }; u.targetId = t.id;
      }
      return OK;
    }
    case 'stop':
      for (const u of own(w, c.faction, c.ids)) { setIdle(u); u.targetId = null; }
      return OK;
    case 'gather': {
      const f = s.fields.get(c.fieldId);
      if (!f) return { ok: false };
      let any = false;
      for (const u of own(w, c.faction, c.ids)) {
        if (!UNIT_DEFS[u.type].gather) continue;
        u.order = { type: 'gather', fieldId: f.id, phase: 'toField', dropoffId: null }; any = true;
      }
      return any ? OK : { ok: false, reason: 'Only crews and logistics vehicles can gather' };
    }
    case 'haul': {
      const b = s.buildings.get(c.buildingId);
      if (!b || b.faction !== c.faction || b.type !== 'processing') return { ok: false };
      let any = false;
      for (const u of own(w, c.faction, c.ids)) {
        if (!UNIT_DEFS[u.type].haul) continue;
        u.order = { type: 'haul', fromId: b.id, phase: 'toSource', dropoffId: null }; any = true;
      }
      return any ? OK : { ok: false, reason: 'Only logistics vehicles can haul' };
    }
    case 'build':
    case 'repair': {
      const b = s.buildings.get(c.buildingId);
      if (!b || b.faction !== c.faction) return { ok: false };
      const t = b.built ? 'repair' : 'build';
      if (t === 'repair' && b.hp >= b.maxHp) return { ok: false, reason: 'Structure is undamaged' };
      let any = false;
      for (const u of own(w, c.faction, c.ids)) {
        if (!UNIT_DEFS[u.type].canBuild) continue;
        u.order = t === 'build' ? { type: 'build', buildingId: b.id } : { type: 'repair', buildingId: b.id };
        any = true;
      }
      return any ? OK : { ok: false, reason: 'Only construction crews can build or repair' };
    }
    case 'place': {
      const d = BUILDING_DEFS[c.type];
      const crews = own(w, c.faction, c.ids).filter((u) => UNIT_DEFS[u.type].canBuild);
      if (!crews.length) return { ok: false, reason: 'Select a construction crew' };
      if (d.requires && !hasBuilt(w, c.faction, d.requires))
        return { ok: false, reason: `Requires ${BUILDING_DEFS[d.requires].name}` };
      const p = w.grid.canPlace(c.type, c.cx, c.cy);
      if (!p.ok) return p;
      if (!canAfford(fac.resources, d.cost))
        return { ok: false, reason: `Not enough ${missingResources(fac.resources, d.cost).join(', ')}` };
      pay(fac.resources, d.cost);
      const b = spawnBuilding(w, c.type, c.faction, c.cx, c.cy, false);
      for (const u of crews) u.order = { type: 'build', buildingId: b.id };
      return { ok: true, id: b.id };
    }
    case 'queue': {
      const b = s.buildings.get(c.buildingId);
      if (!b || b.faction !== c.faction || !b.built) return { ok: false };
      if (!BUILDING_DEFS[b.type].produces.includes(c.unit)) return { ok: false, reason: 'Cannot produce that here' };
      if (b.queue.length >= MAX_QUEUE) return { ok: false, reason: 'Production queue is full' };
      const d = UNIT_DEFS[c.unit];
      if (!canAfford(fac.resources, d.cost))
        return { ok: false, reason: `Not enough ${missingResources(fac.resources, d.cost).join(', ')}` };
      pay(fac.resources, d.cost);
      b.queue.push({ type: c.unit, progress: 0, total: d.buildTime, paid: { ...d.cost } });
      return OK;
    }
    case 'cancel': {
      const b = s.buildings.get(c.buildingId);
      if (!b || b.faction !== c.faction) return { ok: false };
      const item = b.queue[c.index];
      if (!item) return { ok: false };
      b.queue.splice(c.index, 1);
      refund(fac.resources, item.paid);
      return OK;
    }
    case 'cancelConstruction': {
      const b = s.buildings.get(c.buildingId);
      if (!b || b.faction !== c.faction || b.built) return { ok: false };
      refund(fac.resources, BUILDING_DEFS[b.type].cost, 0.75);
      removeBuilding(w, b);
      return OK;
    }
    case 'rally': {
      const b = s.buildings.get(c.buildingId);
      if (!b || b.faction !== c.faction) return { ok: false };
      b.rally = { x: c.x, y: c.y };
      return OK;
    }
  }
}
