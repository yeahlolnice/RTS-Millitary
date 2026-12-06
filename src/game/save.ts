import { createWorld, type World } from './state';
import type { Building, GameState, ResourceField, Unit } from './types';

export const SAVE_FORMAT = 1;

export interface SerializedGame extends Omit<GameState, 'units' | 'buildings' | 'fields' | 'fx' | 'notices'> {
  format: number;
  units: Unit[];
  buildings: Building[];
  fields: ResourceField[];
}

/** GameState → plain JSON (Maps become arrays; transient fx/notices are dropped). */
export function serialize(s: GameState): SerializedGame {
  const { units, buildings, fields, fx: _fx, notices: _n, ...rest } = s;
  return structuredClone({
    ...rest, format: SAVE_FORMAT,
    units: [...units.values()], buildings: [...buildings.values()], fields: [...fields.values()],
  });
}

export function deserialize(data: SerializedGame): World {
  if (data.format !== SAVE_FORMAT) throw new Error(`Unsupported save format ${data.format}`);
  const { units, buildings, fields, format: _f, ...rest } = structuredClone(data);
  const s: GameState = {
    ...rest,
    units: new Map(units.map((u) => [u.id, u])),
    buildings: new Map(buildings.map((b) => [b.id, b])),
    fields: new Map(fields.map((f) => [f.id, f])),
    fx: [], notices: [],
  };
  for (const u of s.units.values()) u.selected = false;
  return createWorld(s); // grid + spatial hash are rebuilt from entities
}
