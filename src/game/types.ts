// Core simulation types. Everything here is plain, serialisable data.
import type { TerrainInfo } from './terrain';

export type FactionId = number; // 0 = player, 1.. = AI
export const RESOURCE_KINDS = ['credits', 'materials', 'fuel', 'personnel'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];
export type Resources = Record<ResourceKind, number>;
export type Cost = Partial<Resources>;

export type UnitType = 'crew' | 'infantry' | 'armour' | 'logistics';
export type BuildingType = 'hq' | 'barracks' | 'factory' | 'depot' | 'power' | 'processing';
export type ArmourClass = 'light' | 'heavy' | 'structure';
export type FieldKind = 'materials' | 'fuel';

export type UnitState =
  | 'idle' | 'moving' | 'attacking' | 'building' | 'repairing'
  | 'gathering' | 'returning' | 'hauling';

export interface Vec2 { x: number; y: number }

export type Order =
  | { type: 'idle' }
  | { type: 'move'; x: number; y: number; attackMove: boolean; fx?: number; fy?: number } // fx/fy: shared group path goal
  | { type: 'attack'; targetId: number }
  | { type: 'build'; buildingId: number }
  | { type: 'repair'; buildingId: number }
  | { type: 'gather'; fieldId: number; phase: 'toField' | 'harvest' | 'toDropoff'; dropoffId: number | null }
  | { type: 'haul'; fromId: number; phase: 'toSource' | 'toDropoff'; dropoffId: number | null };

export interface Unit {
  kind: 'unit';
  id: number;
  type: UnitType;
  faction: FactionId;
  x: number; y: number;      // current position (game metres)
  px: number; py: number;    // position at the previous tick (render interpolation)
  dest: Vec2 | null;         // current steering destination
  speed: number;             // m/s
  hp: number; maxHp: number;
  state: UnitState;
  selected: boolean;         // mirrored from the UI selection set (player units only)
  cost: Cost;                // production cost, for display / refunds
  order: Order;
  targetId: number | null;   // current combat target (explicit or auto-acquired)
  cooldown: number;          // seconds until next tracer effect
  acquireTimer: number;      // seconds until next auto-target scan
  losTimer: number;          // seconds until next line-of-sight path check
  direct: boolean;           // straight line to dest is clear
  carry: { kind: FieldKind | 'mixed'; amount: number; materials: number; fuel: number } | null;
  heading: number;           // radians, for sprite orientation
}

export interface QueueItem { type: UnitType; progress: number; total: number; paid: Cost }

export interface Building {
  kind: 'building';
  id: number;
  type: BuildingType;
  faction: FactionId;
  cx: number; cy: number;    // footprint origin (grid cell, south-west corner)
  w: number; h: number;      // footprint in cells
  x: number; y: number;      // centre (game metres)
  hp: number; maxHp: number;
  built: boolean;
  progress: number;          // 0..1 while under construction
  queue: QueueItem[];
  rally: Vec2 | null;
  stockpile: number;         // processing facility: resources waiting for logistics pick-up
  cooldown: number;
  targetId: number | null;
  acquireTimer: number;
}

export interface ResourceField {
  id: number;
  kind: FieldKind;
  x: number; y: number;
  amount: number; maxAmount: number;
  radius: number;            // metres
}

export interface Faction {
  id: FactionId;
  name: string;
  color: string;
  isAI: boolean;
  resources: Resources;
  incomeMult: number;
  popUsed: number;
  popCap: number;
  defeated: boolean;
  stats: { unitsBuilt: number; unitsLost: number; kills: number; buildingsBuilt: number };
}

export interface RegionInfo {
  name: string;
  bounds: [number, number, number, number]; // W, S, E, N (degrees)
  packIds: string[];
}

export interface AIMemory {
  faction: FactionId;
  thinkTimer: number;
  buildIndex: number;
  nextWaveAt: number;
  waveSize: number;
  waves: number;
  difficulty: Difficulty;
}

export type Difficulty = 'easy' | 'normal' | 'hard';
export type TerrainMode = 'osm' | 'procedural' | 'none';
export type MapView = 'satellite' | 'schematic' | 'hybrid';

export interface MatchSettings {
  difficulty: Difficulty;
  startingResources: 'low' | 'standard' | 'high';
  resourceDensity: 'sparse' | 'normal' | 'rich';
  aiEnabled: boolean;
  playerColor: string;
  enemyColor: string;
  seed: number;
  terrain?: TerrainMode;     // roads & terrain source (absent in pre-terrain saves = none)
  mapView?: MapView;         // initial map style
}

export interface GameState {
  version: 1;
  tick: number;
  time: number;              // simulated seconds
  rng: number;               // PRNG state
  nextId: number;
  region: RegionInfo;
  width: number; height: number; // metres
  cols: number; rows: number;
  cell: number;              // metres per grid cell
  settings: MatchSettings;
  factions: Faction[];
  units: Map<number, Unit>;
  buildings: Map<number, Building>;
  fields: Map<number, ResourceField>;
  terrain: Uint8Array | null;    // cols × rows terrain classes (see terrain.ts), null = open ground
  terrainInfo: TerrainInfo | null;
  ai: AIMemory[];
  winner: FactionId | null;
  // ---- transient (not saved) ----
  fx: Effect[];
  notices: Notice[];
}

export type Effect =
  | { type: 'tracer'; x1: number; y1: number; x2: number; y2: number; t: number; faction: FactionId; heavy: boolean }
  | { type: 'explosion'; x: number; y: number; t: number; size: number };

export interface Notice { id: number; faction: FactionId; text: string; level: 'info' | 'warn' | 'good' | 'bad'; time: number }

export type Entity = Unit | Building;
