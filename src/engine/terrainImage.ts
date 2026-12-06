import { TERRAIN, TERRAIN_DEFS } from '../game/terrain';
import type { GameState } from '../game/types';

/**
 * The terrain grid as a cols × rows image (north row first). Used for the terrain overlay
 * (open ground transparent) and as a fallback minimap background.
 */
export function terrainCanvas(s: GameState, overlay: boolean): HTMLCanvasElement | null {
  if (!s.terrain) return null;
  const c = document.createElement('canvas');
  c.width = s.cols; c.height = s.rows;
  const g = c.getContext('2d')!;
  const img = g.createImageData(s.cols, s.rows);
  const rgb = TERRAIN_DEFS.map((d) => [1, 3, 5].map((i) => parseInt(d.color.slice(i, i + 2), 16)));
  for (let y = 0; y < s.rows; y++) for (let x = 0; x < s.cols; x++) {
    const t = s.terrain[y * s.cols + x];
    const o = ((s.rows - 1 - y) * s.cols + x) * 4;
    const [r, gg, b] = rgb[t] ?? rgb[0];
    img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b;
    img.data[o + 3] = !overlay ? 255 : t === TERRAIN.OPEN ? 0 : t === TERRAIN.ROAD_MAJOR || t === TERRAIN.ROAD_MINOR || t === TERRAIN.WATER ? 200 : 140;
  }
  g.putImageData(img, 0, 0);
  return c;
}
