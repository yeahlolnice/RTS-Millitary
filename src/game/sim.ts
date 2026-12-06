import { updateAI } from './ai';
import { DT } from './defs';
import type { World } from './state';
import { cleanupDead, updateCombat } from './systems/combat';
import { updateEconomy, updateVictory } from './systems/economy';
import { separate } from './systems/movement';
import { updateOrders } from './systems/orders';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Advance the simulation by exactly one fixed step (DT seconds). Order of systems matters. */
export function tick(w: World, aiEnabled = true) {
  const t0 = now();
  const s = w.s;
  if (s.winner !== null) return;
  s.tick++;
  s.time += DT;
  for (const u of s.units.values()) { u.px = u.x; u.py = u.y; }
  w.hash.rebuild(s.units.values());
  if (aiEnabled) for (const mem of s.ai) updateAI(w, mem, DT);
  updateEconomy(w, DT);
  updateOrders(w, DT);
  separate(w);
  updateCombat(w, DT);
  cleanupDead(w);
  updateVictory(w);
  // expire transient effects
  if (s.fx.length) s.fx = s.fx.filter((f) => s.time - f.t < (f.type === 'tracer' ? 0.25 : 1.2));
  const ms = now() - t0;
  w.perf.simMs = w.perf.simMs * 0.9 + ms * 0.1;
  w.perf.ticks++;
}
