import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSTANTS, Race, Track, cornerRadii, generateConditions, generateTrack } from "../src/index.ts";
import { makeSimpleDriver } from "./simple-driver.ts";

const SEEDS = Array.from({ length: 30 }, (_, i) => `test-${i}`);

test("same seed gives the same track", () => {
  assert.deepEqual(generateTrack("abc"), generateTrack("abc"));
  assert.notDeepEqual(generateTrack("abc"), generateTrack("abd"));
});

test("tracks meet the rules", () => {
  for (const seed of SEEDS) {
    const data = generateTrack(seed);
    const t = new Track(data);
    assert.ok(t.length >= 1500 && t.length <= 3500, `${seed}: length ${t.length}`);
    for (const [, , w, s, k] of data.points) {
      assert.ok(w >= 12 && w <= 30, `${seed}: width ${w}`);
      assert.ok(s === 0 || s === 1);
      assert.ok(k === 0 || k === 1 || k === 2);
    }
    const radii = cornerRadii(data.points);
    data.points.forEach(([, , w], i) => {
      assert.ok(radii[i]! >= w / 2 + CONSTANTS.VERGE, `${seed}: corner radius ${radii[i]} at ${i}`);
    });
    assert.equal(data.checkpoints[0], 0);
    const gravel = data.points.filter((p) => p[3] === 1).length;
    assert.ok(gravel <= data.points.length * 0.25, `${seed}: too much gravel`);
  }
});

function runSolo(seed: string, laps = 1) {
  const race = new Race({ track: generateTrack(seed), conditions: generateConditions(seed), cars: 1, laps });
  const drive = makeSimpleDriver(race, 0);
  while (!race.over) race.step([drive()]);
  return race;
}

test("a simple driver finishes a lap on every track", () => {
  for (const seed of SEEDS) {
    const race = runSolo(seed);
    const [r] = race.results();
    assert.equal(r!.status, "finished", `${seed}: ${JSON.stringify(r)}`);
  }
});

test("races are deterministic", () => {
  const a = runSolo("det", 2);
  const b = runSolo("det", 2);
  assert.deepEqual(a.cars, b.cars);
});

test("multi-car race with collisions finishes", () => {
  const seed = "multi";
  const race = new Race({ track: generateTrack(seed), conditions: generateConditions(seed), cars: 6, laps: 1 });
  const drivers = race.cars.map((c) => makeSimpleDriver(race, c.id));
  while (!race.over) race.step(drivers.map((d) => d()));
  const finished = race.results().filter((r) => r.status === "finished").length;
  assert.ok(finished >= 4, `only ${finished} finished`);
});

test("messages are plain JSON", () => {
  const race = runSolo("json");
  const init = JSON.parse(JSON.stringify(race.initMessage(0)));
  assert.equal(init.type, "init");
  assert.equal(init.constants.DT, 0.05);
  const tick = JSON.parse(JSON.stringify(race.tickMessage()));
  assert.equal(tick.cars.length, 1);
});

test("braking pays off: never braking is much slower than careful driving", () => {
  let careful = 0;
  let reckless = 0;
  for (let i = 0; i < 8; i++) {
    const seed = `depth-${i}`;
    for (const noBrake of [false, true]) {
      const race = new Race({ track: generateTrack(seed), conditions: generateConditions(seed), cars: 1, laps: 1 });
      const drive = makeSimpleDriver(race, 0, race.conditions.mu.map((m) => m * 0.7));
      while (!race.over) {
        const cmd = drive();
        if (noBrake) cmd.throttle = 1;
        race.step([cmd]);
      }
      const time = race.results()[0]!.finishTime ?? race.maxTicks * CONSTANTS.DT;
      if (noBrake) reckless += time;
      else careful += time;
    }
  }
  assert.ok(reckless > careful * 1.15, `careful ${careful.toFixed(1)}s vs reckless ${reckless.toFixed(1)}s`);
});

test("physics matches the published test vectors", async () => {
  const { readFileSync } = await import("node:fs");
  const { makeVectors } = await import("./vectors.ts");
  const published = JSON.parse(readFileSync(new URL("../vectors/physics.json", import.meta.url), "utf8"));
  // Report the first difference: a full diff of this big file runs out of memory.
  // Numbers may differ in the last digits: some Math functions round differently on ARM and x64.
  const diff = firstDifference(JSON.parse(JSON.stringify(makeVectors())), published, "vectors");
  assert.equal(diff, null, `physics changed (${diff}): run \`node scripts/make-vectors.ts\` and tell participants`);
});

function firstDifference(a: unknown, b: unknown, path: string): string | null {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b)) return `${path}: different types`;
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) ? null : `${path}: ${a} vs ${b}`;
  }
  if (a === null || b === null || typeof a !== "object") return Object.is(a, b) ? null : `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  const ka = Object.keys(a as object), kb = Object.keys(b as object);
  if (ka.length !== kb.length) return `${path}: ${ka.length} vs ${kb.length} entries`;
  for (const k of ka) {
    const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

// A long straight test track: out along y = 0, back along y = 500.
function straightTrack() {
  const pts: [number, number, number, number, number][] = [];
  for (let i = 0; i < 400; i++) pts.push([i * 5, 0, 30, 0, 0]);
  for (let i = 399; i >= 0; i--) pts.push([i * 5, 500, 30, 0, 0]);
  return new Track({ points: pts, checkpoints: [0], verge: 6 });
}
const DRY = { mu: [1, 0.65, 0.4] as [number, number, number] };

test("boost helps at speed, drains the battery, and braking charges it", async () => {
  const { moveCar } = await import("../src/index.ts");
  const track = straightTrack();
  const run = (boost: number) => {
    const car = { x: 0, y: 0, heading: 0, vx: 50, vy: 0, energy: 1, damage: 0 };
    let ticks = 0;
    while (car.x < 500) {
      moveCar(car, { throttle: 1, steer: 0, boost }, track, DRY);
      ticks++;
    }
    return { ticks, energy: car.energy };
  };
  const plain = run(0), boosted = run(1);
  assert.ok(boosted.ticks < plain.ticks - 10, `${boosted.ticks} vs ${plain.ticks}`);
  assert.equal(plain.energy, 1);
  assert.equal(boosted.energy, 0);

  const car = { x: 0, y: 0, heading: 0, vx: 40, vy: 0, energy: 0, damage: 0 };
  for (let i = 0; i < 20; i++) moveCar(car, { throttle: -0.6, steer: 0 }, track, DRY);
  assert.ok(Math.abs(car.energy - 0.042) < 0.002, `energy ${car.energy}`);
});

test("hitting a wall causes damage, and damage costs power", async () => {
  const { applyWalls, moveCar } = await import("../src/index.ts");
  const track = straightTrack();
  const car = { x: 100, y: 30, heading: Math.PI / 2, vx: 0, vy: 20, energy: 0, damage: 0 };
  applyWalls(car, track);
  assert.ok(car.damage > 0.15 && car.damage < 0.25, `damage ${car.damage}`);
  const fresh = { x: 0, y: 0, heading: 0, vx: 30, vy: 0, energy: 0, damage: 0 };
  const hurt = { ...fresh, damage: 0.6 };
  for (const c of [fresh, hurt]) for (let i = 0; i < 40; i++) moveCar(c, { throttle: 1, steer: 0 }, track, DRY);
  assert.ok(hurt.vx < fresh.vx - 3, `${hurt.vx} vs ${fresh.vx}`);
});

test("a wrecked car is out of the race", () => {
  const seed = "wreck";
  const race = new Race({ track: generateTrack(seed), conditions: generateConditions(seed), cars: 1, laps: 1 });
  race.cars[0]!.damage = 0.999;
  // Point the car straight at the wall and floor it.
  race.cars[0]!.heading += Math.PI / 2;
  while (!race.over) race.step([{ throttle: 1, steer: 0 }]);
  assert.equal(race.results()[0]!.status, "wrecked");
});

test("kerbs sit on the inside of corners, just outside the track edge", () => {
  for (const seed of SEEDS.slice(0, 10)) {
    const data = generateTrack(seed);
    const t = new Track(data);
    // Middle of a kerb: this point and its neighbours all have it.
    const n = data.points.length;
    const i = data.points.findIndex((p, k) => p[4] !== 0 && [-1, 1, 2].every((d) => data.points[(k + d + n) % n]![4] === p[4]));
    if (i < 0) continue;
    const p = data.points[i]!;
    const len = Math.sqrt(t.segLen2[i]!);
    const [tx, ty] = [t.segDx[i]! / len, t.segDy[i]! / len];
    const [mx, my] = [p[0] + t.segDx[i]! / 2, p[1] + t.segDy[i]! / 2];
    const side = p[4] === 1 ? 1 : -1;
    const at = (off: number) => t.surfaceAt(t.project(mx - ty * off * side, my + tx * off * side));
    assert.equal(at(p[2] / 2 + 1), 3, `${seed}: kerb expected`);
    assert.equal(at(-(p[2] / 2 + 1)), 2, `${seed}: grass on the outside`);
    return;
  }
  assert.fail("no track with kerbs");
});
