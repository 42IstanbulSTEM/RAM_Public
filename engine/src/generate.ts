// Track generator.
//
// 1. A random polygon (some corners pinched inwards for hairpins).
// 2. Each polygon corner is rounded with a random radius: hairpins, medium
//    corners and fast sweepers, joined by real straights.
// 3. Some long straights get a chicane.
// 4. Width follows the layout: wide on straights, narrower in tight corners.
// 5. Kerbs on the inside of tighter corners, gravel sections, start line.
//
// Every track is checked so that no corner is too tight for its width and
// separate parts of the track never get close enough to touch.

import { CONSTANTS, KERB_LEFT, KERB_NONE, KERB_RIGHT, SURFACE_ASPHALT, SURFACE_GRAVEL } from "./constants.ts";
import { makeRng, type Rng } from "./rng.ts";
import type { TrackData, TrackPoint } from "./track.ts";

type P = [number, number];

const SPACING = 5;
const MIN_LENGTH = 1500;
const MAX_LENGTH = 3500;
export const MIN_WIDTH = 12;
export const MAX_WIDTH = 30;
/** Most the width changes from one point to the next (5 m). */
const MAX_WIDTH_STEP = 0.6;
const CHECKPOINT_EVERY = 20;
const MAX_GRAVEL_SHARE = 0.25;
/** Corners tighter than this get a kerb on the inside. */
const KERB_MAX_RADIUS = 90;
/** Extra room between walls of different track parts, and around tight corners. */
const MARGIN = 8;
/** The tightest corner a track may have (centerline radius). */
const MIN_RADIUS = MIN_WIDTH / 2 + CONSTANTS.VERGE + MARGIN / 2;

function loopLength(pts: P[]): number {
  let len = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    len += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return len;
}

/** Evenly spaced points along a closed polyline, about SPACING apart. */
function resample(pts: P[]): P[] {
  const total = loopLength(pts);
  const count = Math.max(3, Math.round(total / SPACING));
  const step = total / count;
  const out: P[] = [];
  let seg = 0;
  let segStart = 0;
  let a = pts[0]!, b = pts[1 % pts.length]!;
  let segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let k = 0; k < count; k++) {
    const d = k * step;
    while (d > segStart + segLen && seg < pts.length - 1) {
      segStart += segLen;
      seg++;
      a = pts[seg]!;
      b = pts[(seg + 1) % pts.length]!;
      segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const u = segLen > 0 ? (d - segStart) / segLen : 0;
    out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
  }
  return out;
}

/** Corner radius at each point, from the circle through points i-2, i, i+2. */
export function cornerRadii(pts: readonly (readonly number[])[]): number[] {
  const n = pts.length;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 2 + n) % n]!, b = pts[i]!, c = pts[(i + 2) % n]!;
    const ab = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    const bc = Math.hypot(c[0]! - b[0]!, c[1]! - b[1]!);
    const ca = Math.hypot(a[0]! - c[0]!, a[1]! - c[1]!);
    const cross = Math.abs((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!));
    out.push(cross < 1e-12 ? Infinity : (ab * bc * ca) / (2 * cross));
  }
  return out;
}

/** Which way the track turns at each point: +1 left, -1 right, 0 straight. */
function turnSide(pts: P[], i: number): number {
  const n = pts.length;
  const a = pts[(i - 2 + n) % n]!, b = pts[i]!, c = pts[(i + 2) % n]!;
  const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
  return cross > 1e-9 ? 1 : cross < -1e-9 ? -1 : 0;
}

/** A star-shaped random polygon, scaled so its perimeter is `perimeter`. */
function randomPolygon(rng: Rng, perimeter: number): P[] {
  const count = rng.int(5, 11);
  const poly: P[] = [];
  for (let i = 0; i < count; i++) {
    const a = ((i + rng.range(-0.3, 0.3)) * 2 * Math.PI) / count;
    // Some corners are pulled far inwards: these become hairpins.
    const r = rng.next() < 0.2 ? rng.range(0.2, 0.4) : rng.range(0.55, 1);
    poly.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const k = perimeter / loopLength(poly);
  return poly.map(([x, y]) => [x * k, y * k]);
}

function cornerRadius(rng: Rng): number {
  const r = rng.next();
  if (r < 0.25) return rng.range(MIN_RADIUS + 1, 26); // hairpin
  if (r < 0.7) return rng.range(30, 70); // medium
  return rng.range(90, 220); // fast sweeper
}

/**
 * Rounds every polygon corner with an arc. Returns points about 1 m apart,
 * plus the straights between the arcs, or null if a corner doesn't fit.
 */
function roundCorners(
  poly: P[],
  rng: Rng,
): { pts: P[]; straights: { from: number; to: number }[] } | null {
  const n = poly.length;
  const dirs: P[] = [];
  const lens: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i]!, b = poly[(i + 1) % n]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    lens.push(len);
    dirs.push([(b[0] - a[0]) / len, (b[1] - a[1]) / len]);
  }
  // Corner i joins edge i-1 (incoming) and edge i (outgoing).
  const corners = [];
  for (let i = 0; i < n; i++) {
    const u = dirs[(i - 1 + n) % n]!, v = dirs[i]!;
    const turn = Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
    const half = Math.tan(Math.abs(turn) / 2);
    const room = 0.5 * Math.min(lens[(i - 1 + n) % n]!, lens[i]!);
    let r = cornerRadius(rng);
    if (r * half > room) r = room / half;
    if (r < MIN_RADIUS + 0.5) return null;
    corners.push({ turn, r, d: r * half, u, v });
  }
  const pts: P[] = [];
  const straights: { from: number; to: number }[] = [];
  for (let i = 0; i < n; i++) {
    const { turn, r, d, u, v } = corners[i]!;
    const p = poly[i]!;
    const ax = p[0] - u[0] * d, ay = p[1] - u[1] * d;
    // Arc centre: to the left of the incoming direction for a left turn.
    const side = Math.sign(turn) || 1;
    const cx = ax - u[1] * r * side, cy = ay + u[0] * r * side;
    const a0 = Math.atan2(ay - cy, ax - cx);
    const steps = Math.max(1, Math.ceil(Math.abs(turn) * r));
    for (let s = 0; s <= steps; s++) {
      const a = a0 + (turn * s) / steps;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    // Straight to the next corner, sampled every metre.
    const bx = p[0] + v[0] * d, by = p[1] + v[1] * d;
    const next = corners[(i + 1) % n]!;
    const q = poly[(i + 1) % n]!;
    const ex = q[0] - v[0] * next.d, ey = q[1] - v[1] * next.d;
    const len = Math.hypot(ex - bx, ey - by);
    const from = pts.length;
    for (let s = 1; s < Math.floor(len); s++) pts.push([bx + v[0] * s, by + v[1] * s]);
    straights.push({ from, to: pts.length });
  }
  return { pts, straights };
}

/** Puts an S-bend in the middle of a straight. */
function addChicane(pts: P[], from: number, to: number, rng: Rng): void {
  const length = Math.round(rng.range(110, 160));
  const mid = Math.floor((from + to) / 2);
  const start = mid - Math.floor(length / 2);
  const amp = rng.range(9, 14) * (rng.next() < 0.5 ? -1 : 1);
  const a = pts[from]!, b = pts[to - 1]!;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
  for (let k = 0; k <= length; k++) {
    const u = k / length;
    // Zero offset and zero slope at both ends.
    const off = amp * Math.sin(2 * Math.PI * u) * (1 - Math.cos(2 * Math.PI * u)) / 2;
    const p = pts[start + k]!;
    pts[start + k] = [p[0] + nx * off, p[1] + ny * off];
  }
}

/** Wide on straights, narrower in corners, never too wide for a corner. */
function trackWidths(radii: number[], rng: Rng): number[] {
  const n = radii.length;
  const straight = rng.range(20, MAX_WIDTH);
  const corner = rng.range(MIN_WIDTH, 16);
  let w = radii.map((r) => corner + (straight - corner) * Math.min(1, Math.max(0, (r - 30) / 150)));
  // Smooth over about 50 m each way.
  for (let pass = 0; pass < 3; pass++) {
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -10; k <= 10; k++) sum += w[(i + k + n) % n]!;
      out.push(sum / 21);
    }
    w = out;
  }
  // Never wider than the corner allows, and no sudden changes.
  w = w.map((x, i) => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, x, 2 * (radii[i]! - CONSTANTS.VERGE - MARGIN / 2))));
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 2 * n; i++) w[i % n] = Math.min(w[i % n]!, w[(i - 1 + n) % n]! + MAX_WIDTH_STEP);
    for (let i = 2 * n; i > 0; i--) w[i % n] = Math.min(w[i % n]!, w[(i + 1) % n]! + MAX_WIDTH_STEP);
  }
  return w;
}

function cornersOk(radii: number[], widths: number[]): boolean {
  return radii.every((r, i) => r >= widths[i]! / 2 + CONSTANTS.VERGE + MARGIN / 2 - 0.5);
}

function separationOk(pts: P[], widths: number[]): boolean {
  const n = pts.length;
  const half = widths.map((w) => w / 2 + CONSTANTS.VERGE);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const need = half[i]! + half[j]! + MARGIN;
      const gap = Math.min(j - i, n - (j - i)) * SPACING;
      // Nearby points along the track are covered by the corner check.
      if (gap <= 1.6 * need) continue;
      const a = pts[i]!, b = pts[j]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < need) return false;
    }
  }
  return true;
}

function rotate<T>(arr: T[], start: number): T[] {
  return arr.slice(start).concat(arr.slice(0, start));
}

/** Generates a track from a seed. The same seed always gives the same track. */
export function generateTrack(seed: string): TrackData {
  const rng = makeRng("track:" + seed);
  for (let attempt = 0; attempt < 1000; attempt++) {
    const length = rng.range(MIN_LENGTH, MAX_LENGTH);
    const rounded = roundCorners(randomPolygon(rng, length * 1.1), rng);
    if (!rounded) continue;
    const dense = rounded.pts;

    let chicanes = 0;
    for (const s of rounded.straights) {
      if (s.to - s.from > 280 && chicanes < 2 && rng.next() < 0.5) {
        addChicane(dense, s.from, s.to, rng);
        chicanes++;
      }
    }

    let pts = resample(dense);
    const total = loopLength(pts);
    if (total < MIN_LENGTH || total > MAX_LENGTH) continue;
    if (rng.next() < 0.5) pts.reverse();

    let radii = cornerRadii(pts);
    let widths = trackWidths(radii, rng);
    if (!cornersOk(radii, widths) || !separationOk(pts, widths)) continue;

    // Start/finish on the straightest stretch: room for the grid behind it.
    const n = pts.length;
    let bestStart = 0;
    let bestScore = Infinity;
    for (let i = 0; i < n; i++) {
      let score = 0;
      for (let k = -14; k <= 4; k++) score = Math.max(score, 1 / radii[(i + k + n) % n]!);
      if (score < bestScore) {
        bestScore = score;
        bestStart = i;
      }
    }
    pts = rotate(pts, bestStart);
    widths = rotate(widths, bestStart);
    radii = rotate(radii, bestStart);

    // Kerbs on the inside of tighter corners; drop very short ones.
    const kerbs: number[] = pts.map((_, i) => {
      if (radii[i]! >= KERB_MAX_RADIUS) return KERB_NONE;
      const side = turnSide(pts, i);
      return side > 0 ? KERB_LEFT : side < 0 ? KERB_RIGHT : KERB_NONE;
    });
    for (let i = 0; i < n; i++) {
      if (kerbs[i] === KERB_NONE) continue;
      let run = 0;
      while (run < 4 && kerbs[(i + run) % n] === kerbs[i]) run++;
      let back = 0;
      while (back < 4 && kerbs[(i - back - 1 + n) % n] === kerbs[i]) back++;
      if (run + back < 4) kerbs[i] = KERB_NONE;
    }

    // Gravel sections, away from the start.
    const surfaces: number[] = new Array(n).fill(SURFACE_ASPHALT);
    const gravelCount = rng.int(0, 3);
    let gravelLeft = Math.floor(n * MAX_GRAVEL_SHARE);
    for (let g = 0; g < gravelCount; g++) {
      for (let tryNo = 0; tryNo < 10; tryNo++) {
        const len = Math.min(rng.int(20, 80), gravelLeft);
        if (len < 20) break;
        const start = rng.int(30, n - 20 - len);
        if (start < 30) break;
        let free = true;
        for (let i = start - 10; i < start + len + 10; i++) {
          if (surfaces[(i + n) % n] !== SURFACE_ASPHALT) free = false;
        }
        if (!free) continue;
        for (let i = start; i < start + len; i++) surfaces[i] = SURFACE_GRAVEL;
        gravelLeft -= len;
        break;
      }
    }

    let minX = Infinity, minY = Infinity;
    for (const [x, y] of pts) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
    }
    const round2 = (v: number) => Math.round(v * 100) / 100;
    const points: TrackPoint[] = pts.map(([x, y], i) => [
      round2(x - minX + 100),
      round2(y - minY + 100),
      Math.floor(widths[i]! * 10) / 10,
      surfaces[i]!,
      kerbs[i]!,
    ]);

    const checkpoints: number[] = [];
    for (let i = 0; i <= n - CHECKPOINT_EVERY / 2; i += CHECKPOINT_EVERY) checkpoints.push(i);

    return { points, checkpoints, verge: CONSTANTS.VERGE };
  }
  throw new Error(`could not generate a track for seed ${seed}`);
}
