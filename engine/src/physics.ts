// Car physics. Follows section 3 of RULES.md step by step.

import { CONSTANTS, ROLL, MU_RANGE, SURFACE_ASPHALT, SURFACE_KERB } from "./constants.ts";
import { makeRng } from "./rng.ts";
import { GRIP_FLOOR, REF_MASS, carConstants, tyreGrip, type CarConstants } from "./setup.ts";
import type { Track } from "./track.ts";

export interface CarBody {
  x: number;
  y: number;
  heading: number;
  vx: number;
  vy: number;
  /** Boost battery, 0..1. */
  energy: number;
  /** 0 = undamaged, 1 = wrecked. */
  damage: number;
  /** This car's constants, from its setup. Default: the base car. */
  k?: CarConstants;
  /** Meters driven, for tyre wear. */
  distance?: number;
  /** Overboost: ticks of push left, and ticks until it can be used again. */
  overboostTicks?: number;
  overboostCooldown?: number;
  /** Set by moveCar: true if boost (either system) added power this tick. */
  boosted?: boolean;
}

/** Constants of a car with the default setup. */
export const DEFAULT_CAR = carConstants();

export interface Command {
  throttle: number;
  steer: number;
  /** 0..1, optional. */
  boost?: number;
}

/** Hidden race conditions. Never sent to bots. */
export interface Conditions {
  /** Grip per surface: asphalt, gravel, grass. */
  mu: [number, number, number];
}

/** Draws hidden conditions. Uses its own seed, separate from the track seed. */
export function generateConditions(seed: string): Conditions {
  const rng = makeRng("conditions:" + seed);
  const mu = MU_RANGE.map(([lo, hi]) => rng.range(lo, hi)) as [number, number, number];
  return { mu };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

/** Grip of a surface. Kerbs have a share of the asphalt grip. */
export function gripOf(surface: number, cond: Conditions): number {
  return surface === SURFACE_KERB ? cond.mu[SURFACE_ASPHALT] * CONSTANTS.KERB_GRIP : cond.mu[surface]!;
}

function addDamage(car: CarBody, impact: number, perMs: number): void {
  const threshold = (car.k ?? DEFAULT_CAR).DAMAGE_THRESHOLD;
  if (impact <= threshold) return;
  car.damage = Math.min(1, car.damage + perMs * (impact - threshold));
}

/** Steps 1-10: controls, grip, drag and movement. Mutates the car. Returns the surface used. */
export function moveCar(car: CarBody, cmd: Command, track: Track, cond: Conditions): number {
  const k = car.k ?? DEFAULT_CAR;
  const { DT, G, ENGINE_ACCEL, BRAKE_ACCEL, REVERSE_ACCEL, YAW_MAX, YAW_FULL_SPEED, YAW_GRIP, DRAG, SLIDE_FACTOR } = k;
  const overboost = k.BOOST_SYSTEM === 1;

  // 1. Clamp inputs. NaN counts as 0.
  const throttle = clamp(Number.isFinite(cmd.throttle) ? cmd.throttle : 0, -1, 1);
  const steer = clamp(Number.isFinite(cmd.steer) ? cmd.steer : 0, -1, 1);
  let boost = clamp(Number.isFinite(cmd.boost) ? cmd.boost! : 0, 0, 1);
  if (throttle <= 0 || car.energy <= 0) boost = 0;
  // Overboost: asking for boost when it is ready starts a push that runs its full length.
  if (overboost) {
    if (boost > 0 && !car.overboostTicks && !car.overboostCooldown) car.overboostTicks = k.OVERBOOST_TICKS;
    boost = 0;
  }
  const pushing = overboost && (car.overboostTicks ?? 0) > 0;

  // 2. Surface under the car. Tyre wear lowers the grip.
  const surface = track.surfaceAt(track.project(car.x, car.y));
  const roll = ROLL[surface]!;

  // 3. Steer.
  let fx = Math.cos(car.heading), fy = Math.sin(car.heading);
  let vLong = car.vx * fx + car.vy * fy;
  // Wings press the car down: more grip the faster it goes (less with a small wing).
  const mu = gripOf(surface, cond) * tyreGrip(k, car.distance ?? 0) * Math.max(GRIP_FLOOR, 1 + k.DOWNFORCE * vLong * vLong);
  const turnScale = Math.min(1, Math.abs(vLong) / YAW_FULL_SPEED);
  // The tires limit how fast the car can turn: too fast into a corner and it runs wide.
  const gripYaw = (YAW_GRIP * mu * G) / Math.max(Math.abs(vLong), 1);
  const yaw = clamp(steer * YAW_MAX * turnScale, -gripYaw, gripYaw);
  car.heading = wrapAngle(car.heading + yaw * Math.sign(vLong) * DT);
  fx = Math.cos(car.heading);
  fy = Math.sin(car.heading);
  const nx = -fy, ny = fx;

  // 4. Split velocity.
  vLong = car.vx * fx + car.vy * fy;
  let vSide = car.vx * nx + car.vy * ny;

  // 5. Demand.
  let aLong: number;
  const braking = throttle < 0 && vLong > 0.5;
  const power = 1 - k.DAMAGE_POWER_LOSS * car.damage;
  // The engine (and boost) are limited by power: strong at low speed, weaker at high speed.
  // At the rev limit they give nothing more.
  const v = Math.max(Math.abs(vLong), 1);
  const revs = vLong < k.REV_LIMIT_SPEED ? 1 : 0;
  const engine = Math.min(ENGINE_ACCEL, k.ENGINE_POWER / v) * revs;
  let extra = Math.min(k.BOOST_ACCEL, k.BOOST_POWER / v) * revs;
  if (pushing) {
    extra = Math.min(ENGINE_ACCEL, k.ENGINE_POWER / v) * k.OVERBOOST_SHARE * revs;
    boost = throttle > 0 ? 1 : 0;
  }
  car.boosted = boost > 0 && extra > 0;
  if (throttle >= 0) aLong = (throttle * engine + boost * extra) * power;
  else if (braking) aLong = throttle * BRAKE_ACCEL;
  else aLong = throttle * REVERSE_ACCEL;
  let aSide = -vSide / DT;

  // 6. Friction circle.
  const maxA = mu * G;
  const total = Math.sqrt(aLong * aLong + aSide * aSide);
  if (total > maxA) {
    const scale = (maxA * SLIDE_FACTOR) / total;
    aLong *= scale;
    aSide *= scale;
  }

  // 7. Boost. Hybrid battery: spent by boosting, charged by braking.
  // Overboost: the push runs out, then it recharges. `energy` shows how ready it is.
  if (overboost) {
    if (car.overboostTicks) {
      car.overboostTicks--;
      if (car.overboostTicks === 0) car.overboostCooldown = k.OVERBOOST_RECHARGE_TICKS;
      car.energy = car.overboostTicks / k.OVERBOOST_TICKS;
    } else {
      if (car.overboostCooldown) car.overboostCooldown--;
      car.energy = 1 - (car.overboostCooldown ?? 0) / k.OVERBOOST_RECHARGE_TICKS;
    }
  } else {
    car.energy -= boost * k.BOOST_DRAIN * DT;
    if (braking) car.energy -= k.BOOST_REGEN * aLong * DT;
    car.energy = clamp(car.energy, 0, 1);
  }

  // 8. Apply.
  vLong += aLong * DT;
  vSide += aSide * DT;
  if (braking && vLong < 0) vLong = 0;
  car.vx = vLong * fx + vSide * nx;
  car.vy = vLong * fy + vSide * ny;

  // 9. Drag and rolling resistance.
  const speed = Math.sqrt(car.vx * car.vx + car.vy * car.vy);
  const keep = Math.max(0, 1 - (DRAG * speed + roll) * DT);
  car.vx *= keep;
  car.vy *= keep;

  // 10. Move.
  car.x += car.vx * DT;
  car.y += car.vy * DT;
  car.distance = (car.distance ?? 0) + Math.sqrt(car.vx * car.vx + car.vy * car.vy) * DT;
  return surface;
}

/** Step 11: keep the car inside the walls. Hitting one causes damage. Returns true if it hit a wall. */
export function applyWalls(car: CarBody, track: Track): boolean {
  const proj = track.project(car.x, car.y);
  const limit = track.wallDistance(proj);
  if (proj.dist <= limit) return false;
  car.x = proj.px + proj.nx * limit;
  car.y = proj.py + proj.ny * limit;
  const vn = car.vx * proj.nx + car.vy * proj.ny;
  if (vn > 0) {
    addDamage(car, vn, (car.k ?? DEFAULT_CAR).WALL_DAMAGE);
    const tx = car.vx - vn * proj.nx;
    const ty = car.vy - vn * proj.ny;
    car.vx = tx * CONSTANTS.WALL_FRICTION - vn * CONSTANTS.WALL_BOUNCE * proj.nx;
    car.vy = ty * CONSTANTS.WALL_FRICTION - vn * CONSTANTS.WALL_BOUNCE * proj.ny;
  }
  return true;
}

/**
 * Step 12: car-to-car collisions. Pairs in order of index. Both cars are damaged.
 * The heavier car is pushed less.
 */
export function applyCollisions(cars: CarBody[]): void {
  const r2 = 2 * CONSTANTS.CAR_RADIUS;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i]!, b = cars[j]!;
      let dx = b.x - a.x, dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist >= r2) continue;
      if (dist > 1e-9) {
        dx /= dist;
        dy /= dist;
      } else {
        dx = 1;
        dy = 0;
      }
      const push = (r2 - dist) / 2;
      a.x -= dx * push;
      a.y -= dy * push;
      b.x += dx * push;
      b.y += dy * push;
      const rel = (b.vx - a.vx) * dx + (b.vy - a.vy) * dy;
      if (rel < 0) {
        addDamage(a, -rel, (a.k ?? DEFAULT_CAR).CAR_DAMAGE);
        addDamage(b, -rel, (b.k ?? DEFAULT_CAR).CAR_DAMAGE);
        // Share of the bounce each car takes: the other car's mass over both (half each when equal).
        const ma = (a.k ?? DEFAULT_CAR).MASS / REF_MASS, mb = (b.k ?? DEFAULT_CAR).MASS / REF_MASS;
        const j = -(1 + CONSTANTS.CAR_RESTITUTION) * rel;
        const ja = (j * mb) / (ma + mb), jb = (j * ma) / (ma + mb);
        a.vx -= ja * dx;
        a.vy -= ja * dy;
        b.vx += jb * dx;
        b.vy += jb * dy;
      }
    }
  }
}
