// Coordinate conversions between geographic, Web Mercator and game space.
//
// Game space = Web Mercator metres × cos(φ0), offset so (0,0) is the region's south-west
// corner. Game → Mercator is therefore an exact affine map (units line up with imagery), and
// game metres equal true ground metres at the region's centre latitude φ0.

export const EARTH_R = 6378137;
const D2R = Math.PI / 180;
export const MAX_MERC_LAT = 85.0511287798;

export type LngLat = [number, number];
export type Bounds = [number, number, number, number]; // W, S, E, N

export function lngLatToMercator(lng: number, lat: number): [number, number] {
  const la = Math.max(-MAX_MERC_LAT, Math.min(MAX_MERC_LAT, lat));
  return [EARTH_R * lng * D2R, EARTH_R * Math.log(Math.tan(Math.PI / 4 + (la * D2R) / 2))];
}
export function mercatorToLngLat(x: number, y: number): LngLat {
  return [x / EARTH_R / D2R, (2 * Math.atan(Math.exp(y / EARTH_R)) - Math.PI / 2) / D2R];
}

/** Great-circle distance in metres (haversine). */
export function haversine(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * D2R, dLng = (b[0] - a[0]) * D2R;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * D2R) * Math.cos(b[1] * D2R) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.sqrt(h));
}

/** Approximate ground dimensions of a lng/lat rectangle, in metres. */
export function boundsSizeM(b: Bounds): { width: number; height: number } {
  const midLat = (b[1] + b[3]) / 2;
  return {
    width: haversine([b[0], midLat], [b[2], midLat]),
    height: haversine([b[0], b[1]], [b[0], b[3]]),
  };
}

/** A rectangle of the given ground size (metres) centred on a point. */
export function boundsAround(center: LngLat, widthM: number, heightM: number): Bounds {
  const dLat = heightM / 2 / (EARTH_R * D2R);
  const dLng = widthM / 2 / (EARTH_R * D2R * Math.cos(center[1] * D2R));
  return [center[0] - dLng, center[1] - dLat, center[0] + dLng, center[1] + dLat];
}

export class GeoFrame {
  readonly scale: number;      // game metres per mercator metre
  readonly originX: number;    // mercator x of game (0,0)
  readonly originY: number;
  readonly lat0: number;

  /** sw = south-west corner of the playable region, lat0 = reference latitude. */
  constructor(sw: LngLat, lat0: number) {
    this.lat0 = lat0;
    this.scale = Math.cos(lat0 * D2R);
    [this.originX, this.originY] = lngLatToMercator(sw[0], sw[1]);
  }

  static forBounds(b: Bounds): GeoFrame { return new GeoFrame([b[0], b[1]], (b[1] + b[3]) / 2); }

  gameToMercator(x: number, y: number): [number, number] {
    return [this.originX + x / this.scale, this.originY + y / this.scale];
  }
  mercatorToGame(mx: number, my: number): [number, number] {
    return [(mx - this.originX) * this.scale, (my - this.originY) * this.scale];
  }
  gameToLngLat(x: number, y: number): LngLat { return mercatorToLngLat(...this.gameToMercator(x, y)); }
  lngLatToGame(lng: number, lat: number): [number, number] { return this.mercatorToGame(...lngLatToMercator(lng, lat)); }

  /** Geographic bounds of a game rectangle [0,w]×[0,h]. */
  boundsOf(w: number, h: number): Bounds {
    const sw = this.gameToLngLat(0, 0), ne = this.gameToLngLat(w, h);
    return [sw[0], sw[1], ne[0], ne[1]];
  }
}
