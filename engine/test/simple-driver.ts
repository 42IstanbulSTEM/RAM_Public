// A basic driver used by the tests: follow the centerline, slow down for corners.
import { cornerRadii, type Command, type Race } from "../src/index.ts";

/** `mu` is the grip the driver assumes per surface: a number for all, or [asphalt, gravel]. */
export function makeSimpleDriver(race: Race, id: number, mu: number | readonly number[] = [0.9, 0.55]) {
  const muOf = (s: number) => (typeof mu === "number" ? mu : mu[s]!);
  const t = race.track;
  const radii = cornerRadii(race.trackData.points);
  return (): Command => {
    const c = race.cars[id]!;
    const speed = Math.hypot(c.vx, c.vy);
    const p = t.project(c.x, c.y);
    const look = 2 + Math.floor(speed / 8);
    const target = (p.seg + look) % t.n;
    const want = Math.atan2(t.ys[target]! - c.y, t.xs[target]! - c.x);
    let diff = want - c.heading;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    // Slowest corner within braking distance.
    const here = muOf(t.surfaces[p.seg]!) * 9.81;
    let vMax = Infinity;
    for (let k = 0; k < 60; k++) {
      const i = (p.seg + k) % t.n;
      const dist = Math.max(0, k * 5 - speed * 0.1);
      const grip = muOf(t.surfaces[i]!) * 9.81;
      const vCorner = Math.sqrt(grip * radii[i]!);
      const vAllowed = Math.sqrt(vCorner * vCorner + 2 * Math.min(grip, here) * 0.85 * dist);
      vMax = Math.min(vMax, vAllowed);
    }
    // Brake only as hard as the grip allows: harder just makes the tires slide.
    const throttle = speed < vMax ? 1 : -Math.min(1, (here * 0.95) / 14);
    return { throttle, steer: Math.max(-1, Math.min(1, diff * 3)) };
  };
}
