import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { lapTimes, parseCommand, resolveBot, runMatch, splitCommand } from "../src/index.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
// noflush relies on Python buffering; run it without -u.
const noflush = { ...resolveBot(here("./bots/noflush.py")), run: "python3 noflush.py" };

test("parses commands", () => {
  assert.deepEqual(parseCommand("1 -0.5"), { throttle: 1, steer: -0.5, boost: 0 });
  assert.deepEqual(parseCommand("  0.3\t0.1 "), { throttle: 0.3, steer: 0.1, boost: 0 });
  assert.deepEqual(parseCommand("1 0 1"), { throttle: 1, steer: 0, boost: 1 });
  assert.equal(parseCommand("1"), null);
  assert.equal(parseCommand("a b"), null);
  assert.equal(parseCommand("1 2 3 4"), null);
  assert.equal(parseCommand("NaN 0"), null);
});

test("starter bots finish and misbehaving bots are taken out", async () => {
  const replay = await runMatch({
    seed: "runner-test",
    laps: 1,
    // Roomy limits, so a busy CI machine cannot time out the good bots. slow.py still waits 1 s.
    limits: { firstTickMs: 3000, tickMs: 200 },
    bots: [
      resolveBot(here("../../starters/python")),
      resolveBot(here("../../starters/javascript")),
      resolveBot(here("./bots/slow.py")),
      resolveBot(here("./bots/garbage.py")),
      resolveBot(here("./bots/crash.py")),
      noflush,
      resolveBot(here("./bots/latecrash.py")),
    ],
  });
  const status = Object.fromEntries(replay.results.map((r) => [replay.cars[r.id]!.name, r.status]));
  assert.deepEqual(status, {
    python: "finished",
    javascript: "finished",
    slow: "timeout",
    garbage: "invalid",
    crash: "crashed",
    noflush: "timeout",
    latecrash: "crashed",
  });
  assert.equal(replay.frames.length, replay.extras.length + 1);
  assert.ok(replay.logs.some(([, id, text]) => id === 0 && text.startsWith("tick 0 speed")));
  // Debug drawings ("@" lines) go to draws, not to the logs.
  assert.ok(replay.draws!.some(([, id, text]) => id === 0 && text.startsWith("line ")));
  assert.ok(!replay.logs.some(([, , text]) => text.startsWith("@")));
});

test("car.json sets the name, look and setup, and bad files are rejected with every problem", async () => {
  const { mkdtempSync, writeFileSync, cpSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "ram-car-"));
  cpSync(here("../../starters/python"), dir, { recursive: true });
  writeFileSync(join(dir, "car.json"), JSON.stringify({
    name: "Turbo Cat", number: 7, look: { color: "#ff3366", pattern: "stripe" },
    setup: { wing: 8, boost: "overboost", rechargeS: 7, tyres: "soft" },
  }));
  const spec = resolveBot(dir);
  assert.equal(spec.name, "Turbo Cat");
  assert.equal(spec.number, 7);
  assert.equal(spec.look!.color, "#ff3366");
  assert.equal(spec.setup.wing, 8);
  assert.equal(spec.setup.gearing, 3.9);
  const replay = await runMatch({ seed: "car-json", laps: 1, bots: [spec] });
  assert.equal(replay.cars[0]!.setup.boost, "overboost");
  assert.equal(replay.results[0]!.status, "finished");

  writeFileSync(join(dir, "car.json"), JSON.stringify({ number: 120, look: { color: "red" }, setup: { wing: 11 } }));
  assert.throws(() => resolveBot(dir), (e: Error) =>
    e.message.includes("number: 1 ile 99 arasında tam sayı olmalı") &&
    e.message.includes('look.color: "#1f5fd6" gibi bir renk olmalı') &&
    e.message.includes("setup.wing: 0 ile 10 arasında olmalı (11 verildi)"));
});

test("splits simple commands, leaves shell syntax to the shell", () => {
  assert.deepEqual(splitCommand("python -u bot.py"), ["python", "-u", "bot.py"]);
  assert.deepEqual(splitCommand('java -cp ".ram" Bot'), ["java", "-cp", ".ram", "Bot"]);
  assert.deepEqual(splitCommand("./.ram/bot.exe"), ["./.ram/bot.exe"]);
  assert.equal(splitCommand("cd src && node bot.js"), null);
  assert.equal(splitCommand("node bot.js > log.txt"), null);
});

test("lap times add up to about the finish time", async () => {
  const replay = await runMatch({ seed: "laps-test", laps: 2, bots: [resolveBot(here("../../starters/python"))] });
  const [laps] = lapTimes(replay);
  assert.equal(laps!.length, 2);
  const total = laps!.reduce((a, b) => a + b, 0);
  // The finish time also counts the run-up from the grid to the start line.
  assert.ok(total <= replay.results[0]!.finishTime! + 0.1 && total > replay.results[0]!.finishTime! - 5);
});
