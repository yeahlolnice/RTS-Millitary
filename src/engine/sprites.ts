import type { BuildingType, UnitType } from '../game/types';

const cache = new Map<string, HTMLCanvasElement>();

/**
 * Procedurally drawn, cached top-down unit markers in a NATO-like style (fictional symbology):
 * friendly = rectangle frame, hostile = diamond frame. Drawn once per (type, colour, size).
 */
export function unitSprite(type: UnitType, color: string, hostile: boolean, size: number, dpr: number): HTMLCanvasElement {
  const key = `${type}|${color}|${hostile}|${size}|${dpr}`;
  let c = cache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  const px = Math.ceil(size * dpr);
  c.width = c.height = px;
  const g = c.getContext('2d')!;
  g.scale(dpr, dpr);
  const s = size, m = s / 2;
  g.lineJoin = 'round';
  // frame
  g.beginPath();
  if (hostile) {
    g.moveTo(m, 1.5); g.lineTo(s - 1.5, m); g.lineTo(m, s - 1.5); g.lineTo(1.5, m); g.closePath();
  } else {
    g.rect(1.5, s * 0.2, s - 3, s * 0.6);
  }
  g.fillStyle = color;
  g.globalAlpha = 0.92;
  g.fill();
  g.globalAlpha = 1;
  g.lineWidth = 1.5;
  g.strokeStyle = 'rgba(0,0,0,0.85)';
  g.stroke();
  // symbol
  g.strokeStyle = '#f8fafc';
  g.fillStyle = '#f8fafc';
  g.lineWidth = Math.max(1.2, s / 14);
  const fx0 = hostile ? s * 0.3 : 4, fx1 = hostile ? s * 0.7 : s - 4;
  const fy0 = hostile ? s * 0.36 : s * 0.28, fy1 = hostile ? s * 0.64 : s * 0.72;
  g.beginPath();
  switch (type) {
    case 'infantry': // crossed lines
      g.moveTo(fx0, fy0); g.lineTo(fx1, fy1); g.moveTo(fx1, fy0); g.lineTo(fx0, fy1);
      g.stroke();
      break;
    case 'armour': // track oval
      g.ellipse(m, m, (fx1 - fx0) * 0.42, (fy1 - fy0) * 0.36, 0, 0, Math.PI * 2);
      g.stroke();
      break;
    case 'crew': // engineer "bridge"
      g.moveTo(fx0 + 1, fy1 - 1); g.lineTo(fx0 + 1, fy0 + 2); g.lineTo(fx1 - 1, fy0 + 2); g.lineTo(fx1 - 1, fy1 - 1);
      g.moveTo(m, fy0 + 2); g.lineTo(m, fy1 - 1);
      g.stroke();
      break;
    case 'logistics': // supply bar + wheels
      g.moveTo(fx0 + 1, m - 1); g.lineTo(fx1 - 1, m - 1);
      g.stroke();
      g.beginPath();
      g.arc(m - (fx1 - fx0) * 0.22, fy1 - 2.5, 1.6, 0, Math.PI * 2);
      g.arc(m + (fx1 - fx0) * 0.22, fy1 - 2.5, 1.6, 0, Math.PI * 2);
      g.fill();
      break;
  }
  cache.set(key, c);
  return c;
}

export const BUILDING_GLYPH: Record<BuildingType, string> = {
  hq: '★', barracks: '✕', factory: '⬭', depot: '▤', power: 'ϟ', processing: '⚙',
};

export function hexToRgba(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
