// Track data and geometry queries. Everything here works from the exact
// data a bot receives in the init message, so bots can reuse it as is.

import { CONSTANTS, KERB_LEFT, KERB_RIGHT, SURFACE_GRASS, SURFACE_KERB } from "./constants.ts";

/** [x, y, width, surface, kerb]. kerb: 0 none, 1 left side, 2 right side. */
export type TrackPoint = [number, number, number, number, number];

export interface TrackData {
  points: TrackPoint[];
  checkpoints: number[];
  verge: number;
}

export interface Projection {
  /** Segment index: from points[seg] to points[seg + 1] (wrapping). */
  seg: number;
  /** Position along the segment, 0..1. */
  t: number;
  /** Closest point on the centerline. */
  px: number;
  py: number;
  /** Distance from the centerline. */
  dist: number;
  /** Unit vector from the closest point towards the car. */
  nx: number;
  ny: number;
  /** Track width at the closest point. */
  width: number;
  /** +1 if the car is left of the centerline (seen along the track), -1 if right. */
  side: number;
}

export class Track {
  readonly data: TrackData;
  readonly n: number;
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly ws: Float64Array;
  readonly surfaces: Uint8Array;
  readonly kerbs: Uint8Array;
  readonly segDx: Float64Array;
  readonly segDy: Float64Array;
  readonly segLen2: Float64Array;
  /** Cumulative distance along the centerline at each point. */
  readonly arc: Float64Array;
  readonly length: number;

  constructor(data: TrackData) {
    this.data = data;
    const n = data.points.length;
    this.n = n;
    this.xs = new Float64Array(n);
    this.ys = new Float64Array(n);
    this.ws = new Float64Array(n);
    this.surfaces = new Uint8Array(n);
    this.kerbs = new Uint8Array(n);
    this.segDx = new Float64Array(n);
    this.segDy = new Float64Array(n);
    this.segLen2 = new Float64Array(n);
    this.arc = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = data.points[i]!;
      this.xs[i] = p[0];
      this.ys[i] = p[1];
      this.ws[i] = p[2];
      this.surfaces[i] = p[3];
      this.kerbs[i] = p[4];
    }
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const dx = this.xs[j]! - this.xs[i]!;
      const dy = this.ys[j]! - this.ys[i]!;
      this.segDx[i] = dx;
      this.segDy[i] = dy;
      this.segLen2[i] = dx * dx + dy * dy;
      this.arc[i] = acc;
      acc += Math.sqrt(dx * dx + dy * dy);
    }
    this.length = acc;
  }

  /** Closest point on the centerline. Searches every segment; the first one wins ties. */
  project(x: number, y: number): Projection {
    let best = Infinity;
    let bestSeg = 0;
    let bestT = 0;
    const { xs, ys, segDx, segDy, segLen2, n } = this;
    for (let i = 0; i < n; i++) {
      const ax = xs[i]!, ay = ys[i]!;
      const dx = segDx[i]!, dy = segDy[i]!;
      let t = ((x - ax) * dx + (y - ay) * dy) / segLen2[i]!;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const qx = ax + dx * t - x;
      const qy = ay + dy * t - y;
      const d2 = qx * qx + qy * qy;
      if (d2 < best) {
        best = d2;
        bestSeg = i;
        bestT = t;
      }
    }
    const px = xs[bestSeg]! + segDx[bestSeg]! * bestT;
    const py = ys[bestSeg]! + segDy[bestSeg]! * bestT;
    const dist = Math.sqrt(best);
    let nx: number, ny: number;
    if (dist > 1e-9) {
      nx = (x - px) / dist;
      ny = (y - py) / dist;
    } else {
      const len = Math.sqrt(segLen2[bestSeg]!);
      nx = -segDy[bestSeg]! / len;
      ny = segDx[bestSeg]! / len;
    }
    const j = (bestSeg + 1) % n;
    const width = this.ws[bestSeg]! + (this.ws[j]! - this.ws[bestSeg]!) * bestT;
    const cross = segDx[bestSeg]! * (y - py) - segDy[bestSeg]! * (x - px);
    const side = cross >= 0 ? 1 : -1;
    return { seg: bestSeg, t: bestT, px, py, dist, nx, ny, width, side };
  }

  /** 0 asphalt, 1 gravel, 2 grass, 3 kerb. */
  surfaceAt(proj: Projection): number {
    if (proj.dist <= proj.width / 2) return this.surfaces[proj.seg]!;
    if (proj.dist <= proj.width / 2 + CONSTANTS.KERB_WIDTH) {
      const kerb = this.kerbs[proj.seg]!;
      if ((kerb === KERB_LEFT && proj.side > 0) || (kerb === KERB_RIGHT && proj.side < 0)) return SURFACE_KERB;
    }
    return SURFACE_GRASS;
  }

  /** Distance from the centerline to the wall at this projection. */
  wallDistance(proj: Projection): number {
    return proj.width / 2 + this.data.verge;
  }

  /** Unit tangent at point i (central difference). */
  tangent(i: number): [number, number] {
    const n = this.n;
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    const dx = this.xs[b]! - this.xs[a]!;
    const dy = this.ys[b]! - this.ys[a]!;
    const len = Math.sqrt(dx * dx + dy * dy);
    return [dx / len, dy / len];
  }

  /**
   * If moving from (x0, y0) to (x1, y1) crosses checkpoint k forwards,
   * returns the fraction 0..1 of the move at which it crosses. Otherwise -1.
   */
  crossCheckpoint(k: number, x0: number, y0: number, x1: number, y1: number): number {
    const i = this.data.checkpoints[k]!;
    const cx = this.xs[i]!, cy = this.ys[i]!;
    const [tx, ty] = this.tangent(i);
    const s0 = (x0 - cx) * tx + (y0 - cy) * ty;
    const s1 = (x1 - cx) * tx + (y1 - cy) * ty;
    if (!(s0 < 0 && s1 >= 0)) return -1;
    const f = s0 / (s0 - s1);
    const ix = x0 + (x1 - x0) * f;
    const iy = y0 + (y1 - y0) * f;
    // Distance along the checkpoint line from the centerline point.
    const lateral = Math.abs((ix - cx) * -ty + (iy - cy) * tx);
    if (lateral > this.ws[i]! / 2 + this.data.verge) return -1;
    return f;
  }
}
