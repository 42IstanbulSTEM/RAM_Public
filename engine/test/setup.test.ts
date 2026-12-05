import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONSTANTS, DEFAULT_SETUP, Race, Track, applyCollisions, carConstants, generateConditions, generateTrack, moveCar,
  tyreGrip, validateSetup, type CarBody, type CarSetup,
} from "../src/index.ts";

// A long straight: out along y = 0, back along y = 500.
function straightTrack() {
  const pts: [number, number, number, number, number][] = [];
  for (let i = 0; i < 400; i++) pts.push([i * 5, 0, 30, 0, 0]);
  for (let i = 399; i >= 0; i--) pts.push([i * 5, 500, 30, 0, 0]);
  return new Track({ points: pts, checkpoints: [0], verge: 6 });
}
const DRY = { mu: [1, 0.65, 0.4] as [number, number, number] };
const car = (setup: Partial<CarSetup> = {}, vx = 0): CarBody => {
  const k = carConstants({ ...DEFAULT_SETUP, ...setup });
  return { x: 0, y: 0, heading: 0, vx, vy: 0, energy: k.START_ENERGY, damage: 0, k, distance: 0 };
};

test("the default setup keeps the base constants", () => {
  const k = carConstants();
  for (const [name, value] of Object.entries(CONSTANTS)) assert.equal(k[name as keyof typeof k], value, name);
  assert.equal(k.MASS, 740);
  assert.equal(k.DOWNFORCE, 0);
});

test("validateSetup fills defaults and names every problem", () => {
  assert.deepEqual(validateSetup(undefined), { setup: { ...DEFAULT_SETUP }, errors: [] });
  assert.deepEqual(validateSetup({ wing: 8 }).setup, { ...DEFAULT_SETUP, wing: 8 });
  const bad = validateSetup({ wing: 12, gearing: "short", tyres: "slick", body: "tank", turbo: 1 });
  assert.deepEqual(bad.errors.sort(), [
    "setup.body: şunlardan biri olmalı: light, standard, reinforced",
    "setup.gearing: sayı olmalı",
    "setup.turbo: bilinmeyen alan",
    "setup.tyres: şunlardan biri olmalı: soft, medium, hard, wet",
    "setup.wing: 0 ile 10 arasında olmalı (12 verildi)",
  ]);
  assert.deepEqual(validateSetup({ wing: 2.5 }).errors, ["setup.wing: tam sayı olmalı (2.5 verildi)"]);
  assert.deepEqual(validateSetup({ body: "light" }, { disabled: ["body:light"] }).errors, ["setup.body: light bu etkinlikte kullanılamaz"]);
});

test("more wing: lower top speed, more grip at speed", () => {
  const top = (wing: number) => {
    const c = car({ wing }, 60);
    const track = straightTrack();
    // 12 s at full throttle stays on the 2 km straight; drag decides the speed.
    for (let i = 0; i < 240; i++) moveCar(c, { throttle: 1, steer: 0 }, track, DRY);
    return c.vx;
  };
  assert.ok(top(0) > top(5) + 1 && top(5) > top(10) + 1, `${top(0)} ${top(5)} ${top(10)}`);
  assert.ok(carConstants({ ...DEFAULT_SETUP, wing: 10 }).DOWNFORCE > 0);
  assert.ok(carConstants({ ...DEFAULT_SETUP, wing: 0 }).DOWNFORCE < 0);
});

test("short gears: quicker off the line, and the rev limiter caps top speed", () => {
  const track = straightTrack();
  const accel = (gearing: number) => {
    const c = car({ gearing });
    for (let i = 0; i < 20; i++) moveCar(c, { throttle: 1, steer: 0 }, track, DRY);
    return c.vx;
  };
  assert.ok(accel(4.4) > accel(3.4) + 0.5, `${accel(4.4)} vs ${accel(3.4)}`);
  const c = car({ gearing: 4.4 }, 40);
  for (let i = 0; i < 800; i++) moveCar(c, { throttle: 1, steer: 0, boost: 1 }, track, DRY);
  assert.ok(c.vx <= c.k!.REV_LIMIT_SPEED + 0.01, `${c.vx} > ${c.k!.REV_LIMIT_SPEED}`);
});

test("overboost pushes for 3 s, then recharges for rechargeS", () => {
  const track = straightTrack();
  const c = car({ boost: "overboost", rechargeS: 7 }, 30);
  assert.equal(c.energy, 1);
  moveCar(c, { throttle: 1, steer: 0, boost: 1 }, track, DRY);
  assert.equal(c.boosted, true);
  let pushed = 1;
  // Keeps pushing even if the bot stops asking.
  while (c.overboostTicks) { moveCar(c, { throttle: 1, steer: 0 }, track, DRY); pushed++; }
  assert.equal(pushed, 60);
  assert.equal(c.energy, 0);
  let wait = 0;
  while (c.overboostCooldown) { moveCar(c, { throttle: 1, steer: 0, boost: 1 }, track, DRY); wait++; }
  assert.equal(wait, 140);
  assert.equal(c.energy, 1);
  // Faster recharge costs top speed through drag.
  assert.ok(c.k!.DRAG > carConstants({ ...DEFAULT_SETUP, boost: "overboost", rechargeS: 10 }).DRAG);
});

test("tyres: soft grips more but wears out sooner", () => {
  const soft = carConstants({ ...DEFAULT_SETUP, tyres: "soft" }), hard = carConstants({ ...DEFAULT_SETUP, tyres: "hard" });
  assert.ok(tyreGrip(soft, 0) > tyreGrip(hard, 0));
  assert.ok(tyreGrip(soft, 8000) < tyreGrip(hard, 8000));
  assert.ok(tyreGrip(soft, 7000) < 0.85 * tyreGrip(soft, 0), "soft tyres fall off a cliff after their life");
});

test("a reinforced body takes less damage and pushes a light car aside", () => {
  const strong = car({ body: "reinforced" }), weak = car({ body: "light" });
  strong.x = 0; weak.x = 2.9; strong.vx = 10; weak.vx = -10;
  applyCollisions([strong, weak]);
  assert.ok(strong.damage < weak.damage, `${strong.damage} vs ${weak.damage}`);
  assert.ok(Math.abs(strong.vx - 10) < Math.abs(weak.vx + 10), `strong ${strong.vx}, weak ${weak.vx}`);
});

test("races use each car's setup and tell each bot its own constants", () => {
  const seed = "setup-race";
  const race = new Race({
    track: generateTrack(seed), conditions: generateConditions(seed), cars: 2, laps: 1,
    setups: [{ ...DEFAULT_SETUP, wing: 9 }, { ...DEFAULT_SETUP, boost: "overboost" }],
  });
  const init0 = race.initMessage(0) as { constants: { DOWNFORCE: number }; setups: CarSetup[] };
  const init1 = race.initMessage(1) as { constants: { BOOST_SYSTEM: number } };
  assert.ok(init0.constants.DOWNFORCE > 0);
  assert.equal(init1.constants.BOOST_SYSTEM, 1);
  assert.equal(init0.setups[1]!.boost, "overboost");
  assert.equal(race.cars[1]!.energy, 1);
});
