// Quick estimates for the garage: what a setup does to top speed, acceleration and lap times.
// Uses the car's real constants from the engine, on three real generated tracks.
// Lap times come from a speed profile (corner limits, braking and acceleration), not a full
// race, so they show differences between setups, not what a bot will actually drive.

import {
  DEFAULT_SETUP, GRIP_FLOOR, carConstants, cornerRadii, generateTrack, tyreGrip,
  type CarConstants, type CarSetup,
} from "@ram/engine";

const G = 9.81;
/** Middle of the hidden grip ranges: asphalt, gravel. */
const MU = [1.05, 0.65];

export const SAMPLE_TRACKS = [
  { id: "fast", seed: "garage-176", name: "Hızlı pist", blurb: "Uzun düzlükler, hızlı virajlar" },
  { id: "twisty", seed: "garage-274", name: "Virajlı pist", blurb: "Sıkı virajlar, kısa düzlükler" },
  { id: "gravel", seed: "garage-29", name: "Çakıllı pist", blurb: "Pistin dörtte biri çakıl" },
].map((t) => {
  const data = generateTrack(t.seed);
  const radii = cornerRadii(data.points);
  const n = data.points.length;
  const seg = data.points.map((p, i) => {
    const q = data.points[(i + 1) % n]!;
    return Math.hypot(q[0] - p[0], q[1] - p[1]);
  });
  return { ...t, radii, surfaces: data.points.map((p) => p[3]), seg, length: seg.reduce((a, b) => a + b, 0) };
});
type Sample = (typeof SAMPLE_TRACKS)[number];

const downforce = (k: CarConstants, v: number) => Math.max(GRIP_FLOOR, 1 + k.DOWNFORCE * v * v);

function topSpeed(k: CarConstants, extraPower: number): number {
  let lo = 1, hi = 120;
  for (let i = 0; i < 60; i++) {
    const v = (lo + hi) / 2;
    const push = Math.min(k.ENGINE_ACCEL + (extraPower ? k.ENGINE_ACCEL : 0), (k.ENGINE_POWER + extraPower) / v);
    if (push - k.DRAG * v * v - 0.01 * v > 0) lo = v;
    else hi = v;
  }
  return Math.min(lo, k.REV_LIMIT_SPEED);
}

/** Single numbers for the car panel. */
export function carStats(k: CarConstants) {
  let v = 0, t = 0;
  while (v < 27.78 && t < 30) {
    const a = Math.min(k.ENGINE_ACCEL, k.ENGINE_POWER / Math.max(v, 1), MU[0]! * k.TYRE_GRIP * G * downforce(k, v)) - k.DRAG * v * v - 0.01 * v;
    v += a * 0.005;
    t += 0.005;
  }
  const extra = k.BOOST_SYSTEM === 1 ? k.ENGINE_POWER * k.OVERBOOST_SHARE : k.BOOST_POWER;
  return {
    top: topSpeed(k, 0) * 3.6,
    topBoost: topSpeed(k, extra) * 3.6,
    zeroTo100: t,
    gripFast: MU[0]! * k.TYRE_GRIP * downforce(k, 55.56),
    tyreLifeKm: k.TYRE_LIFE / 1000,
    mass: k.MASS,
    hitsSurvived: 1 / (k.WALL_DAMAGE * Math.max(0.1, 15 - k.DAMAGE_THRESHOLD)),
    revLimit: k.REV_LIMIT_SPEED * 3.6,
    boostSeconds: k.BOOST_SYSTEM === 1 ? k.OVERBOOST_TICKS * k.DT : 1 / k.BOOST_DRAIN,
    boostEvery: k.BOOST_SYSTEM === 1 ? (k.OVERBOOST_TICKS + k.OVERBOOST_RECHARGE_TICKS) * k.DT : null,
  };
}

/** Time for `laps` laps from a standing start. Returns the time after each lap. */
function race(k: CarConstants, tr: Sample, laps: number): number[] {
  const n = tr.radii.length;
  let v = 0, energy = k.START_ENERGY, dist = 0, time = 0, obLeft = 0, obWait = 0;
  const out: number[] = [];
  for (let lap = 0; lap < laps; lap++) {
    // Tyre grip at each point of this lap.
    const wear = new Float64Array(n);
    for (let i = 0, d = dist; i < n; d += tr.seg[i]!, i++) wear[i] = tyreGrip(k, d);
    const mu = (i: number) => MU[tr.surfaces[i]! === 1 ? 1 : 0]! * wear[i]!;
    // Corner speed limit, with downforce: v² = mu g r (1 + D v²).
    const vmax = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = tr.radii[i]!, c = mu(i) * G * r;
      if (!isFinite(r)) { vmax[i] = k.REV_LIMIT_SPEED; continue; }
      const den = 1 - c * k.DOWNFORCE;
      const v2 = den > 0 ? c / den : 1e9;
      vmax[i] = Math.min(k.REV_LIMIT_SPEED, Math.sqrt(Math.max(c * GRIP_FLOOR, v2)));
    }
    // Braking limit, backwards round the loop twice.
    const vb = Float64Array.from(vmax);
    for (let round = 0; round < 2; round++) {
      for (let j = n - 1; j >= 0; j--) {
        const nx = vb[(j + 1) % n]!;
        const dec = Math.min(k.BRAKE_ACCEL, mu(j) * G * downforce(k, nx)) + k.DRAG * nx * nx;
        vb[j] = Math.min(vmax[j]!, Math.sqrt(nx * nx + 2 * dec * tr.seg[j]!));
      }
    }
    let lapTime = 0;
    for (let i = 0; i < n; i++) {
      const ds = tr.seg[i]!, next = (i + 1) % n;
      const accelerating = v < vb[next]! - 0.05;
      let push = v < k.REV_LIMIT_SPEED ? Math.min(k.ENGINE_ACCEL, k.ENGINE_POWER / Math.max(v, 1)) : 0;
      let boosting = false;
      if (k.BOOST_SYSTEM === 0 && energy > 0 && v > 20 && accelerating && tr.radii[i]! > 150) {
        push += Math.min(k.BOOST_ACCEL, k.BOOST_POWER / v);
        boosting = true;
      }
      if (k.BOOST_SYSTEM === 1) {
        if (!obLeft && obWait <= 0 && v > 20 && accelerating && tr.radii[i]! > 150) obLeft = k.OVERBOOST_TICKS * k.DT;
        if (obLeft > 0) push += Math.min(k.ENGINE_ACCEL, k.ENGINE_POWER / Math.max(v, 1)) * k.OVERBOOST_SHARE;
      }
      const a = Math.min(push, mu(i) * G * downforce(k, v)) - k.DRAG * v * v - 0.01 * v;
      let vn = Math.sqrt(Math.max(0.01, v * v + 2 * a * ds));
      vn = Math.min(vn, vb[next]!, vmax[next]!);
      const dt = (2 * ds) / Math.max(0.5, v + vn);
      if (vn < v) energy = Math.min(1, energy + k.BOOST_REGEN * (v - vn));
      if (boosting) energy = Math.max(0, energy - k.BOOST_DRAIN * dt);
      if (k.BOOST_SYSTEM === 1) {
        if (obLeft > 0) { obLeft -= dt; if (obLeft <= 0) { obLeft = 0; obWait = k.OVERBOOST_RECHARGE_TICKS * k.DT; } }
        else obWait -= dt;
      }
      lapTime += dt;
      dist += ds;
      v = vn;
    }
    time += lapTime;
    out.push(time);
  }
  return out;
}

/** Everything the garage shows for one setup, next to the default setup. */
export function estimate(setup: CarSetup) {
  const k = carConstants(setup), base = carConstants(DEFAULT_SETUP);
  return {
    constants: k,
    stats: carStats(k),
    baseStats: carStats(base),
    tracks: SAMPLE_TRACKS.map((t) => {
      const mine = race(k, t, 3), ref = race(base, t, 3);
      return {
        id: t.id, name: t.name, blurb: t.blurb, km: t.length / 1000,
        quali: mine[1]!, final: mine[2]!, baseQuali: ref[1]!, baseFinal: ref[2]!,
      };
    }),
  };
}
