// Replay file format. The viewer reads this.

import type { CarResult, CarSetup, TrackData } from "@ram/engine";
import type { CarLook } from "./bot.ts";

/**
 * [x, y, heading, speed, checkpointsPassed, state, energy, damage, surface, boosting].
 * state: 0 racing, 1 finished, 2 out. boosting: 1 if the car boosted during this tick.
 */
export type CarFrame = [number, number, number, number, number, number, number, number, number, number];

/** [tick, carId, text]: written while answering that tick. */
export type ReplayLog = [number, number, string];

export interface Replay {
  version: 1;
  seed: string;
  laps: number;
  dt: number;
  /** Base engine constants. Each car's own constants follow from its setup. */
  constants: Record<string, number>;
  track: TrackData;
  /** Response times. Startup is the first tick, including starting the program. */
  cars: {
    id: number; name: string; number?: number; look?: CarLook; setup: CarSetup;
    startupMs: number; avgMs: number; maxMs: number;
  }[];
  /**
   * frames[0] is the grid. frames[t + 1] is after tick t. The last frames, after the race is
   * over, only show finished cars slowing down.
   */
  frames: CarFrame[][];
  /** Extra fields from each tick message (see RULES.md section 8), or null. */
  extras: (Record<string, unknown> | null)[];
  results: CarResult[];
  logs: ReplayLog[];
  /** Debug drawings: [tick, carId, commands], from stderr lines that start with "@". Older replays have none. */
  draws?: ReplayLog[];
}
