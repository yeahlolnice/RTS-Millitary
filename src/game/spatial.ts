import type { Unit } from './types';

/** Uniform spatial hash for unit neighbour / target queries. Rebuilt every tick. */
export class SpatialHash {
  private buckets = new Map<number, Unit[]>();
  private pool: Unit[][] = [];
  constructor(readonly size: number, private readonly cols: number) {}

  private key(bx: number, by: number) { return by * this.cols + bx; }

  rebuild(units: Iterable<Unit>) {
    for (const arr of this.buckets.values()) { arr.length = 0; this.pool.push(arr); }
    this.buckets.clear();
    for (const u of units) {
      const k = this.key(Math.floor(u.x / this.size), Math.floor(u.y / this.size));
      let arr = this.buckets.get(k);
      if (!arr) { arr = this.pool.pop() ?? []; this.buckets.set(k, arr); }
      arr.push(u);
    }
  }

  /** Calls fn for every unit whose bucket intersects the circle; fn filters exact distance. */
  query(x: number, y: number, r: number, fn: (u: Unit) => void) {
    const b0x = Math.floor((x - r) / this.size), b1x = Math.floor((x + r) / this.size);
    const b0y = Math.floor((y - r) / this.size), b1y = Math.floor((y + r) / this.size);
    for (let by = b0y; by <= b1y; by++) for (let bx = b0x; bx <= b1x; bx++) {
      if (bx < 0 || by < 0 || bx >= this.cols) continue;
      const arr = this.buckets.get(this.key(bx, by));
      if (arr) for (let i = 0; i < arr.length; i++) fn(arr[i]);
    }
  }
}
