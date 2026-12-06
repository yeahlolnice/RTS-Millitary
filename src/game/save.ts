import { createWorld, type World } from './state';
import { terrainFromBase64, terrainToBase64 } from './terrain';
import type { Building, GameState, ResourceField, Unit } from './types';

/** 2 = adds terrain (base64) and terrainInfo. Format 1 saves load as open ground. */
export const SAVE_FORMAT = 2;

export interface SerializedGame extends Omit<GameState, 'units' | 'buildings' | 'fields' | 'fx' | 'notices' | 'terrain' | 'terrainInfo'> {
  format: number;
  units: Unit[];
  buildings: Building[];
  fields: ResourceField[];
  terrain?: string | null;
  terrainInfo?: GameState['terrainInfo'];
}

/** GameState → plain JSON (Maps become arrays, terrain becomes base64; transient fx/notices are dropped). */
export function serialize(s: GameState): SerializedGame {
  const { units, buildings, fields, fx: _fx, notices: _n, terrain, ...rest } = s;
  return structuredClone({
    ...rest, format: SAVE_FORMAT,
    units: [...units.values()], buildings: [...buildings.values()], fields: [...fields.values()],
    terrain: terrain ? terrainToBase64(terrain) : null,
  });
}

export function deserialize(data: SerializedGame): World {
  if (data.format !== SAVE_FORMAT && data.format !== 1) throw new Error(`Unsupported save format ${data.format}`);
  const { units, buildings, fields, format: _f, terrain, ...rest } = structuredClone(data);
  const s = {
    ...rest,
    units: new Map(units.map((u) => [u.id, u])),
    buildings: new Map(buildings.map((b) => [b.id, b])),
    fields: new Map(fields.map((f) => [f.id, f])),
    terrain: terrain ? terrainFromBase64(terrain) : null,
    fx: [], notices: [],
  } as GameState;
  if (!s.terrain || !s.terrainInfo) s.terrainInfo = null; // format 1 saves: open ground
  for (const u of s.units.values()) u.selected = false;
  return createWorld(s); // grid (with terrain costs) + spatial hash are rebuilt from entities
}
