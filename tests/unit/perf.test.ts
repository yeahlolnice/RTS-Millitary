import { describe, expect, it } from 'vitest';
import { applyCommand } from '../../src/game/commands';
import { createScenario } from '../../src/game/scenario';
import { tick } from '../../src/game/sim';
import { spawnUnit } from '../../src/game/state';

describe('performance', () => {
  it('simulates 500 attacking vs 300 defending units well within the 50 ms tick budget', () => {
    const w = createScenario({
      region: { name: 'Perf', bounds: [0, 0, 0.06, 0.06], packIds: [] }, widthM: 6400, heightM: 6400,
      settings: { difficulty: 'normal', startingResources: 'standard', resourceDensity: 'normal', aiEnabled: true, playerColor: '#00f', enemyColor: '#f00', seed: 7 },
    });
    const ids: number[] = [];
    for (let i = 0; i < 500; i++) ids.push(spawnUnit(w, i % 3 ? 'infantry' : 'armour', 0, 1500 + (i % 25) * 15, 1500 + Math.floor(i / 25) * 15).id);
    for (let i = 0; i < 300; i++) spawnUnit(w, 'infantry', 1, 4200 + (i % 20) * 15, 4200 + Math.floor(i / 20) * 15);
    applyCommand(w, { t: 'move', faction: 0, ids, x: 4300, y: 4300, attackMove: true });
    const t0 = performance.now();
    const N = 4000; // 200 s of game time: the armies meet and fight
    let worst = 0;
    for (let i = 0; i < N; i++) { const a = performance.now(); tick(w); worst = Math.max(worst, performance.now() - a); }
    const avg = (performance.now() - t0) / N;
    console.log(`[perf] ${w.s.units.size} units remaining · avg ${avg.toFixed(2)} ms/tick · worst ${worst.toFixed(2)} ms · flow fields ${w.grid.flowComputations}`);
    expect(avg).toBeLessThan(25);
  }, 60000);
});
