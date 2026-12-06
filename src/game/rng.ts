// Mulberry32: tiny, fast, deterministic PRNG whose whole state is one uint32 (saved with the game).
export function nextRandom(state: { rng: number }): number {
  let t = (state.rng = (state.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const randRange = (s: { rng: number }, a: number, b: number) => a + (b - a) * nextRandom(s);
export const randInt = (s: { rng: number }, a: number, b: number) => Math.floor(randRange(s, a, b + 1));
