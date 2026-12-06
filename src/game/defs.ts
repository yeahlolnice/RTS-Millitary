import type { Mobility } from './terrain';
import type { ArmourClass, BuildingType, Cost, Resources, UnitType } from './types';

export const CELL = 40;           // metres per gameplay grid cell
export const TICK_RATE = 20;      // simulation ticks per second
export const DT = 1 / TICK_RATE;
export const MAX_POP = 200;
export const MAX_QUEUE = 5;

export interface WeaponDef { dps: number; range: number; vs: Record<ArmourClass, number>; heavy: boolean }

export interface UnitDef {
  type: UnitType;
  name: string;
  short: string;
  hp: number;
  speed: number;       // m/s on open ground (abstract, game-scaled)
  mobility: Mobility;  // terrain speed table: foot (crews, infantry) or vehicle
  cost: Cost;
  buildTime: number;   // seconds
  pop: number;
  armour: ArmourClass;
  radius: number;      // metres, for separation and picking
  weapon?: WeaponDef;
  canBuild?: boolean;
  gather?: { capacity: number; rate: number };
  haul?: { capacity: number };
  description: string;
}

export const UNIT_DEFS: Record<UnitType, UnitDef> = {
  crew: {
    type: 'crew', name: 'Construction Crew', short: 'CRW', hp: 80, speed: 22, mobility: 'foot',
    cost: { credits: 50, personnel: 5 }, buildTime: 10, pop: 1, armour: 'light', radius: 7,
    canBuild: true, gather: { capacity: 10, rate: 2.5 },
    description: 'Builds and repairs structures. Gathers materials and fuel from resource fields.',
  },
  infantry: {
    type: 'infantry', name: 'Infantry Squad', short: 'INF', hp: 110, speed: 26, mobility: 'foot',
    cost: { credits: 60, personnel: 20 }, buildTime: 12, pop: 1, armour: 'light', radius: 7,
    weapon: { dps: 9, range: 110, vs: { light: 1, heavy: 0.45, structure: 0.6 }, heavy: false },
    description: 'Cheap, moderately fast line unit.',
  },
  armour: {
    type: 'armour', name: 'Armoured Vehicle', short: 'ARM', hp: 420, speed: 20, mobility: 'vehicle',
    cost: { credits: 180, materials: 60, fuel: 40, personnel: 10 }, buildTime: 22, pop: 2,
    armour: 'heavy', radius: 10,
    weapon: { dps: 24, range: 170, vs: { light: 1.1, heavy: 1, structure: 1.3 }, heavy: true },
    description: 'Slow, expensive and durable. Effective against structures.',
  },
  logistics: {
    type: 'logistics', name: 'Logistics Vehicle', short: 'LOG', hp: 160, speed: 32, mobility: 'vehicle',
    cost: { credits: 100, materials: 30, fuel: 20 }, buildTime: 14, pop: 1, armour: 'light', radius: 9,
    gather: { capacity: 40, rate: 6 }, haul: { capacity: 80 },
    description: 'Hauls stockpiles from Processing Facilities to the HQ or Depots. Can also gather.',
  },
};

export interface BuildingDef {
  type: BuildingType;
  name: string;
  short: string;
  w: number; h: number;          // footprint, cells
  hp: number;
  cost: Cost;
  buildTime: number;
  produces: UnitType[];
  income: Partial<Resources>;    // per second, when built
  popCap: number;
  dropoff: boolean;
  requires?: BuildingType;
  weapon?: WeaponDef;
  extract?: { radius: number; rate: number; cap: number };
  description: string;
  hotkey: string;
}

export const BUILDING_DEFS: Record<BuildingType, BuildingDef> = {
  hq: {
    type: 'hq', name: 'Headquarters', short: 'HQ', w: 3, h: 3, hp: 2000,
    cost: { credits: 600, materials: 400 }, buildTime: 60, produces: ['crew'],
    income: { credits: 4, materials: 1, personnel: 0.5 }, popCap: 10, dropoff: true,
    weapon: { dps: 12, range: 180, vs: { light: 1, heavy: 0.6, structure: 0 }, heavy: false },
    description: 'Command centre. Trains crews, generates income, accepts resource drop-offs.', hotkey: 'Q',
  },
  barracks: {
    type: 'barracks', name: 'Barracks', short: 'BRK', w: 2, h: 2, hp: 700,
    cost: { credits: 150, materials: 120 }, buildTime: 25, produces: ['infantry'],
    income: { personnel: 0.6 }, popCap: 0, dropoff: false,
    description: 'Trains infantry squads and recruits personnel.', hotkey: 'W',
  },
  factory: {
    type: 'factory', name: 'Vehicle Factory', short: 'VF', w: 3, h: 3, hp: 1000,
    cost: { credits: 300, materials: 250 }, buildTime: 40, produces: ['armour', 'logistics'],
    income: {}, popCap: 0, dropoff: false, requires: 'power',
    description: 'Builds armoured and logistics vehicles. Requires a Power Generator.', hotkey: 'E',
  },
  depot: {
    type: 'depot', name: 'Supply Depot', short: 'SD', w: 2, h: 2, hp: 500,
    cost: { credits: 80, materials: 100 }, buildTime: 18, produces: [],
    income: {}, popCap: 10, dropoff: true,
    description: 'Raises population capacity by 10. Resource drop-off point.', hotkey: 'R',
  },
  power: {
    type: 'power', name: 'Power Generator', short: 'PWR', w: 2, h: 2, hp: 500,
    cost: { credits: 150, materials: 120 }, buildTime: 20, produces: [],
    income: { fuel: 1.2 }, popCap: 0, dropoff: false,
    description: 'Generates fuel. Required for the Vehicle Factory.', hotkey: 'T',
  },
  processing: {
    type: 'processing', name: 'Resource Processing Facility', short: 'RPF', w: 3, h: 3, hp: 900,
    cost: { credits: 250, materials: 150 }, buildTime: 30, produces: [],
    income: { materials: 1.5, credits: 2 }, popCap: 0, dropoff: true,
    extract: { radius: 320, rate: 2, cap: 500 },
    description: 'Boosts income. Extracts from a nearby resource field into a stockpile for Logistics Vehicles.',
    hotkey: 'Y',
  },
};

export const BUILD_MENU: BuildingType[] = ['hq', 'barracks', 'factory', 'depot', 'power', 'processing'];

export const STARTING_RESOURCES: Record<'low' | 'standard' | 'high', Resources> = {
  low: { credits: 300, materials: 200, fuel: 60, personnel: 30 },
  standard: { credits: 600, materials: 400, fuel: 150, personnel: 60 },
  high: { credits: 1500, materials: 1000, fuel: 400, personnel: 150 },
};

export const RESOURCE_LABELS: Record<keyof Resources, string> = {
  credits: 'Credits', materials: 'Materials', fuel: 'Fuel', personnel: 'Personnel',
};

export function canAfford(have: Resources, cost: Cost): boolean {
  for (const k in cost) if ((have as any)[k] < ((cost as any)[k] ?? 0)) return false;
  return true;
}
export function missingResources(have: Resources, cost: Cost): string[] {
  const out: string[] = [];
  for (const k in cost) if ((have as any)[k] < ((cost as any)[k] ?? 0)) out.push(RESOURCE_LABELS[k as keyof Resources]);
  return out;
}
export function pay(have: Resources, cost: Cost): void {
  for (const k in cost) (have as any)[k] -= (cost as any)[k] ?? 0;
}
export function refund(have: Resources, cost: Cost, frac = 1): void {
  for (const k in cost) (have as any)[k] += ((cost as any)[k] ?? 0) * frac;
}
