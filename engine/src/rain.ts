// Rain: a race modifier. Weather is drawn from the hidden conditions seed (RULES.md section 8).

import { CONSTANTS } from "./constants.ts";
import { makeRng } from "./rng.ts";
import type { Race, RaceModifier } from "./race.ts";

/** Share of the rain grip loss that wet tyres still suffer (0.3 = 70% less). */
export const WET_TYRE_LOSS = 0.3;

/** Ticks it takes for rain to build up or dry out. */
export const RAIN_RAMP_TICKS = 400;

/** Range of grip lost per surface at full rain. Actual value per race is hidden. */
export const WET_LOSS_RANGE: readonly (readonly [number, number])[] = [
  [0.25, 0.4], // asphalt
  [0.1, 0.2], // gravel
  [0.2, 0.3], // grass
];

export type RainPattern = "dry" | "wet" | "starts" | "stops";

export interface RainPlan {
  pattern: RainPattern;
  /** Rain intensity at its peak, 0..1. */
  peak: number;
  /** Tick at which the rain starts building up (wet races: 0). */
  startTick: number;
  /** Tick at which it starts drying (Infinity if it never does). */
  endTick: number;
  /** Grip lost per surface at intensity 1. Hidden from bots. */
  wetLoss: [number, number, number];
}

/**
 * Draws the weather for one race. Uses the hidden conditions seed, so bots
 * can't predict it from the track.
 */
export function planRain(conditionsSeed: string, expectedTicks: number): RainPlan {
  const rng = makeRng("rain:" + conditionsSeed);
  const wetLoss = WET_LOSS_RANGE.map(([lo, hi]) => rng.range(lo, hi)) as [number, number, number];
  const peak = rng.range(0.5, 1);
  const r = rng.next();
  if (r < 0.2) return { pattern: "dry", peak: 0, startTick: Infinity, endTick: Infinity, wetLoss };
  if (r < 0.4) return { pattern: "wet", peak, startTick: -RAIN_RAMP_TICKS, endTick: Infinity, wetLoss };
  if (r < 0.8) {
    const startTick = Math.round(rng.range(0, 1) * expectedTicks);
    return { pattern: "starts", peak, startTick, endTick: Infinity, wetLoss };
  }
  const endTick = Math.round(rng.range(0, 1) * expectedTicks);
  return { pattern: "stops", peak, startTick: -RAIN_RAMP_TICKS, endTick, wetLoss };
}

/** Rain intensity at a tick, rounded to 0.01. Bots see this exact value. */
export function rainIntensity(plan: RainPlan, tick: number): number {
  if (plan.pattern === "dry") return 0;
  const up = Math.min(1, Math.max(0, (tick - plan.startTick) / RAIN_RAMP_TICKS));
  const down = Math.min(1, Math.max(0, (tick - plan.endTick) / RAIN_RAMP_TICKS));
  return Math.round(plan.peak * up * (1 - down) * 100) / 100;
}

/** Race modifier. `conditionsSeed` must be the same secret seed used for the grip. */
export function rain(conditionsSeed: string): RaceModifier & { plan(): RainPlan } {
  let plan: RainPlan | null = null;
  let wetCars: boolean[] = [];
  return {
    plan: () => plan!,
    setup(race: Race) {
      wetCars = race.setups.map((s) => s.tyres === "wet");
      // The leader's race length, at a fast pace of 36 m/s: rain can start or stop at any moment
      // between the start and the leader's finish.
      const expectedTicks = Math.round((race.laps * race.track.length) / 36 / CONSTANTS.DT);
      plan = planRain(conditionsSeed, expectedTicks);
    },
    grip(tick, mu) {
      const w = rainIntensity(plan!, tick);
      for (let s = 0; s < mu.length; s++) mu[s] = mu[s]! * (1 - w * plan!.wetLoss[s]!);
    },
    carGrip(tick, carId, mu) {
      if (!wetCars[carId]) return;
      const w = rainIntensity(plan!, tick);
      if (w === 0) return;
      // `mu` already lost the full rain loss in grip(); give wet tyres most of it back.
      for (let s = 0; s < mu.length; s++) {
        const loss = w * plan!.wetLoss[s]!;
        mu[s] = (mu[s]! * (1 - loss * WET_TYRE_LOSS)) / (1 - loss);
      }
    },
    tickFields(tick) {
      return { rain: rainIntensity(plan!, tick) };
    },
  };
}
