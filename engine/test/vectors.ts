// Builds the physics test vectors in vectors/physics.json.
// Teams use them to check their own copy of the physics, in any language.

import { Race, generateTrack, makeRng, type CarSetup, type Conditions } from "../src/index.ts";
import { makeSimpleDriver } from "./simple-driver.ts";

const round = (v: number) => v; // full precision on purpose

function makeCase(name: string, seed: string, cars: number, ticks: number, mu: Conditions["mu"], setups: Partial<CarSetup>[] = []) {
  const track = generateTrack(seed);
  const race = new Race({ track, conditions: { mu }, cars, laps: 1, setups: setups as CarSetup[] });
  const rng = makeRng("vectors:" + name);
  // Overconfident drivers with noisy inputs: they slide, hit grass, walls and each other.
  const drivers = race.cars.map((c) => makeSimpleDriver(race, c.id, mu.map((m) => m * 1.6)));
  const state = () =>
    race.cars.map((c) => ({
      x: round(c.x), y: round(c.y), heading: round(c.heading), vx: round(c.vx), vy: round(c.vy),
      energy: round(c.energy), damage: round(c.damage),
      surface: c.surface, lap: c.lap, nextCheckpoint: c.nextCheckpoint,
      distance: round(c.distance ?? 0), overboostTicks: c.overboostTicks ?? 0, overboostCooldown: c.overboostCooldown ?? 0,
    }));
  const start = state();
  const steps = [];
  for (let t = 0; t < ticks && !race.over; t++) {
    const commands = drivers.map((d) => {
      const cmd = d();
      return [
        Math.max(-1, Math.min(1, cmd.throttle + rng.range(-0.4, 0.4))),
        Math.max(-1, Math.min(1, cmd.steer + rng.range(-0.5, 0.5))),
        rng.range(0, 1) < 0.3 ? 1 : 0,
      ] as [number, number, number];
    });
    race.step(commands.map(([throttle, steer, boost]) => ({ throttle, steer, boost })));
    steps.push({ commands, cars: state() });
  }
  return { name, mu, setups: race.setups, constants: race.cars.map((c) => c.k), track, start, steps };
}

export function makeVectors() {
  return {
    about:
      "Physics test vectors. For each case: start from `start`, apply `steps[t].commands` " +
      "(one [throttle, steer, boost] per car), and compare with `steps[t].cars`. `mu` is the grip " +
      "per surface (asphalt, gravel, grass), normally hidden. `setups` and `constants` are each " +
      "car's car.json setup and the constants it produces. Tip: compare one tick at a " +
      "time, starting each tick from the recorded state, so tiny float differences don't add up.",
    cases: [
      makeCase("solo-dry", "vectors-1", 1, 600, [1.05, 0.65, 0.42]),
      makeCase("solo-slippery", "vectors-2", 1, 600, [0.95, 0.55, 0.35]),
      makeCase("pack-of-four", "vectors-3", 4, 400, [1.1, 0.7, 0.45]),
      makeCase("mixed-setups", "vectors-4", 4, 600, [1.0, 0.6, 0.4], [
        { wing: 9, gearing: 4.3, tyres: "soft" },
        { wing: 1, gearing: 3.5, boost: "overboost", rechargeS: 7 },
        { body: "reinforced", tyres: "hard", batteryKJ: 1200 },
        { body: "light", boost: "overboost", rechargeS: 10, wing: 6 },
      ]),
    ],
  };
}
