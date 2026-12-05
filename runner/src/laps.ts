// Lap times from a replay: a lap ends when the car crosses the start/finish line again after
// passing every checkpoint (RULES.md section 4). Times are whole ticks, so within DT.

import type { Replay } from "./replay.ts";

/** Lap times in seconds for each car, in car id order. */
export function lapTimes(replay: Replay): number[][] {
  const cps = replay.track.checkpoints.length;
  return replay.cars.map((car) => {
    // First frame at which the car had passed `count` checkpoints.
    const cpFrame: number[] = [0];
    for (let k = 1; k < replay.frames.length; k++) {
      const before = replay.frames[k - 1]![car.id]![4], now = replay.frames[k]![car.id]![4];
      if (now > before) cpFrame[now] = k;
    }
    const laps: number[] = [];
    for (let lap = 1; lap <= replay.laps; lap++) {
      const start = cpFrame[(lap - 1) * cps + 1], end = cpFrame[lap * cps + 1];
      if (start === undefined || end === undefined) break;
      laps.push((end - start) * replay.dt);
    }
    return laps;
  });
}
