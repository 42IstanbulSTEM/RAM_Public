// Car setup: the five choices in car.json, and the per-car constants they produce.
// The default setup gives the base constants from constants.ts, so a car without
// car.json drives exactly like before (apart from tyre wear, which every car has).

import { CONSTANTS } from "./constants.ts";

export type BoostSystem = "hybrid" | "overboost";
/** A key of TYRES: "soft", "medium" or "hard". Rule changes can add more. */
export type Tyres = string;
export type Body = "light" | "standard" | "reinforced";

export interface CarSetup {
  /** 0..10. More wing: more grip at speed, more drag. */
  wing: number;
  /** Final drive ratio, 3.4..4.4. Shorter (higher) gears: more acceleration, lower rev limit. */
  gearing: number;
  boost: BoostSystem;
  /** Hybrid only: battery size in kJ, 400..1200. */
  batteryKJ: number;
  /** Overboost only: seconds to recharge after a push, 6..10. */
  rechargeS: number;
  tyres: Tyres;
  body: Body;
}

export const DEFAULT_SETUP: Readonly<CarSetup> = Object.freeze({
  wing: 5, gearing: 3.9, boost: "hybrid", batteryKJ: 740, rechargeS: 10, tyres: "medium", body: "standard",
});

/** Limits for each number in the setup. */
export const SETUP_LIMITS = {
  wing: [0, 10],
  gearing: [3.4, 4.4],
  batteryKJ: [400, 1200],
  rechargeS: [6, 10],
} as const;

/** Tyre compounds. A rule change during the event may add one; validation accepts every key here. */
export const TYRES: Record<string, { grip: number; lifeKm: number }> = {
  soft: { grip: 1.04, lifeKm: 5 },
  medium: { grip: 1.0, lifeKm: 8 },
  hard: { grip: 0.98, lifeKm: 14 },
};

export const BODIES: Record<Body, { massDelta: number; threshold: number; damage: number }> = {
  light: { massDelta: -10, threshold: 2.0, damage: 0.016 },
  standard: { massDelta: 0, threshold: 3.0, damage: 0.012 },
  reinforced: { massDelta: 18, threshold: 4.5, damage: 0.007 },
};

/** Constants for one car. Sent to its bot in the init message. */
export type CarConstants = { -readonly [K in keyof typeof CONSTANTS]: number } & {
  /** kg. Heavier cars accelerate and brake less, and push lighter cars aside in contact. */
  MASS: number;
  /** Grip at speed v is multiplied by 1 + DOWNFORCE * v² (never below GRIP_FLOOR). */
  DOWNFORCE: number;
  /** Engine and boost give no push above this forward speed (m/s). */
  REV_LIMIT_SPEED: number;
  /** 0 = hybrid battery, 1 = overboost. */
  BOOST_SYSTEM: number;
  /** Overboost: extra power as a share of ENGINE_POWER while it is on. */
  OVERBOOST_SHARE: number;
  OVERBOOST_TICKS: number;
  OVERBOOST_RECHARGE_TICKS: number;
  /** Tyre grip multiplier when new. */
  TYRE_GRIP: number;
  /** Distance (m) over which the tyre loses TYRE_WEAR of its grip. After that it falls off a cliff. */
  TYRE_LIFE: number;
  TYRE_WEAR: number;
  TYRE_CLIFF: number;
  TYRE_CLIFF_LENGTH: number;
};

export const REF_MASS = 740;
export const GRIP_FLOOR = 0.5;
const OVERBOOST_SECONDS = 3;

/** Turns a validated setup into the constants for one car. */
export function carConstants(s: CarSetup = DEFAULT_SETUP): CarConstants {
  const body = BODIES[s.body], tyre = TYRES[s.tyres];
  const hybrid = s.boost === "hybrid";
  // The hybrid battery weighs 30 kg per 1000 kJ; the overboost hardware weighs the same as the default battery.
  const mass = REF_MASS + body.massDelta + (hybrid ? 0.03 * (s.batteryKJ - DEFAULT_SETUP.batteryKJ) : 0);
  const mf = REF_MASS / mass;
  // Faster overboost recharge needs a bigger intercooler: more drag.
  const coolerDrag = hybrid ? 1 : 1 + 0.05 * (10 - s.rechargeS);
  return {
    ...CONSTANTS,
    MASS: mass,
    ENGINE_ACCEL: CONSTANTS.ENGINE_ACCEL * Math.sqrt(s.gearing / DEFAULT_SETUP.gearing) * mf,
    ENGINE_POWER: CONSTANTS.ENGINE_POWER * mf,
    BRAKE_ACCEL: CONSTANTS.BRAKE_ACCEL * mf,
    BOOST_ACCEL: hybrid ? CONSTANTS.BOOST_ACCEL * mf : 0,
    BOOST_POWER: hybrid ? CONSTANTS.BOOST_POWER * mf : 0,
    BOOST_DRAIN: hybrid ? (CONSTANTS.BOOST_DRAIN * DEFAULT_SETUP.batteryKJ) / s.batteryKJ : 0,
    BOOST_REGEN: hybrid ? (CONSTANTS.BOOST_REGEN * DEFAULT_SETUP.batteryKJ) / s.batteryKJ : 0,
    START_ENERGY: hybrid ? CONSTANTS.START_ENERGY : 1,
    DRAG: CONSTANTS.DRAG * (1 + 0.1 * (s.wing - 5)) * coolerDrag,
    DOWNFORCE: 0.8e-5 * (s.wing - 5),
    REV_LIMIT_SPEED: (75 * DEFAULT_SETUP.gearing) / s.gearing,
    BOOST_SYSTEM: hybrid ? 0 : 1,
    OVERBOOST_SHARE: hybrid ? 0 : 0.35,
    OVERBOOST_TICKS: hybrid ? 0 : Math.round(OVERBOOST_SECONDS / CONSTANTS.DT),
    OVERBOOST_RECHARGE_TICKS: hybrid ? 0 : Math.round(s.rechargeS / CONSTANTS.DT),
    TYRE_GRIP: tyre.grip,
    TYRE_LIFE: tyre.lifeKm * 1000,
    TYRE_WEAR: 0.03,
    TYRE_CLIFF: 0.2,
    TYRE_CLIFF_LENGTH: 800,
    DAMAGE_THRESHOLD: body.threshold,
    WALL_DAMAGE: body.damage,
    CAR_DAMAGE: body.damage,
  };
}

/** Tyre grip multiplier after driving `distance` meters. */
export function tyreGrip(k: CarConstants, distance: number): number {
  const used = Math.min(distance, k.TYRE_LIFE) / k.TYRE_LIFE;
  let g = k.TYRE_GRIP * (1 - k.TYRE_WEAR * used);
  if (distance > k.TYRE_LIFE) g *= 1 - k.TYRE_CLIFF * Math.min(1, (distance - k.TYRE_LIFE) / k.TYRE_CLIFF_LENGTH);
  return g;
}

export interface SetupOptions {
  /** Choices the organizers turned off, as "boost:overboost", "tyres:soft", "body:light". */
  disabled?: Iterable<string>;
}

const ENUMS = (): Record<"boost" | "tyres" | "body", readonly string[]> => ({
  boost: ["hybrid", "overboost"],
  tyres: Object.keys(TYRES),
  body: ["light", "standard", "reinforced"],
});

/**
 * Checks a setup from car.json. Missing fields get the default. Returns the full setup,
 * or the list of problems (in plain words, one per field).
 */
export function validateSetup(raw: unknown, opts: SetupOptions = {}): { setup: CarSetup; errors: string[] } {
  const errors: string[] = [];
  const setup: CarSetup = { ...DEFAULT_SETUP };
  if (raw === undefined || raw === null) return { setup, errors };
  if (typeof raw !== "object" || Array.isArray(raw)) return { setup, errors: ["setup: nesne olmalı"] };
  const r = raw as Record<string, unknown>;
  const known = new Set(Object.keys(DEFAULT_SETUP));
  for (const key of Object.keys(r)) if (!known.has(key)) errors.push(`setup.${key}: bilinmeyen alan`);

  for (const [key, [lo, hi]] of Object.entries(SETUP_LIMITS) as [keyof typeof SETUP_LIMITS, readonly [number, number]][]) {
    if (r[key] === undefined) continue;
    const v = r[key];
    if (typeof v !== "number" || !Number.isFinite(v)) errors.push(`setup.${key}: sayı olmalı`);
    else if (v < lo || v > hi) errors.push(`setup.${key}: ${lo} ile ${hi} arasında olmalı (${v} verildi)`);
    else setup[key] = v;
  }
  if (r.wing !== undefined && typeof r.wing === "number" && !Number.isInteger(r.wing)) {
    errors.push(`setup.wing: tam sayı olmalı (${r.wing} verildi)`);
  }
  for (const [key, values] of Object.entries(ENUMS()) as ["boost" | "tyres" | "body", readonly string[]][]) {
    if (r[key] === undefined) continue;
    const v = r[key];
    if (typeof v !== "string" || !values.includes(v)) errors.push(`setup.${key}: şunlardan biri olmalı: ${values.join(", ")}`);
    else (setup as unknown as Record<string, string>)[key] = v;
  }
  const disabled = new Set(opts.disabled ?? []);
  for (const key of ["boost", "tyres", "body"] as const) {
    if (disabled.has(`${key}:${setup[key]}`)) errors.push(`setup.${key}: ${setup[key]} bu etkinlikte kullanılamaz`);
  }
  return { setup, errors };
}
