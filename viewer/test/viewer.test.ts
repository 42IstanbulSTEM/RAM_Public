// The viewer's pure parts, run in Node: telemetry, events, debug drawings, replay names.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { resolveBot, runMatch, type Replay } from "@ram/runner";
// @ts-expect-error: plain JavaScript modules served to the browser
import { computeTelemetry } from "../static/telemetry.js";
// @ts-expect-error: plain JavaScript modules served to the browser
import { computeEvents } from "../static/events.js";
// @ts-expect-error: plain JavaScript modules served to the browser
import { parse } from "../static/debugdraw.js";
// @ts-expect-error: plain JavaScript modules served to the browser
import { describe as describeName, gapToGhost } from "../static/ghost.js";

const starter = (name: string) => resolveBot(fileURLToPath(new URL(`../../starters/${name}`, import.meta.url)));
let replay: Replay;

test("a race to look at", async () => {
  // Roomy limits: this tests the viewer's maths, not how fast a busy CI machine is.
  replay = await runMatch({ seed: "viewer-test", laps: 2, modifiers: [], limits: { firstTickMs: 10_000, tickMs: 1_000 }, bots: [starter("python"), starter("javascript")] });
  assert.ok(replay.results.every((r) => r.status === "finished"));
});

test("lap and sector times add up", () => {
  const tele = computeTelemetry(replay);
  for (const r of replay.results) {
    const c = tele.cars[r.id];
    assert.equal(c.laps.length, 2);
    for (const l of c.laps) {
      const sum = l.sectors.reduce((a: number, b: number) => a + b, 0);
      assert.ok(Math.abs(sum - l.time) < 1e-9, `sectors ${sum} vs lap ${l.time}`);
    }
    // Laps are counted from the start line; the finish time also includes the run-up from the grid.
    const laps = c.laps.reduce((a: number, l: { time: number }) => a + l.time, 0);
    assert.ok(laps <= r.finishTime! + 0.1 && laps > r.finishTime! - 5, `laps ${laps} vs finish ${r.finishTime}`);
    assert.ok(c.top > 10 && c.boostShare >= 0 && c.boostShare <= 1);
  }
  assert.ok(tele.fastest.lap < Infinity);
  assert.ok(tele.fastestLapCar !== null);
});

test("events: both cars finish, fastest laps only get faster", () => {
  const tele = computeTelemetry(replay);
  const order = (f: number) => [...replay.cars].map((c) => c.id).sort((a, b) => replay.frames[f]![b]![4]! - replay.frames[f]![a]![4]!);
  const events = computeEvents(replay, tele, order, (s: string) => s);
  assert.equal(events.filter((e: { kind: string }) => e.kind === "finish").length, 2);
  const fastest = events.filter((e: { kind: string }) => e.kind === "fastest");
  assert.ok(fastest.length >= 1);
  for (let i = 1; i < events.length; i++) assert.ok(events[i].frame >= events[i - 1].frame);
});

test("debug drawing lines parse into shapes and a speech bubble", () => {
  const d = parse("line 1 2 3 4 red; dot 5 6; circle 0 0 -1; text 1 1 hello there; say braking now; nonsense 1 2");
  assert.deepEqual(d.shapes.map((s: { kind: string }) => s.kind), ["line", "dot", "text"]);
  assert.equal(d.shapes[0].color, "red");
  assert.equal(d.shapes[1].color, "#ffd54a");
  assert.equal(d.shapes[2].text, "hello there");
  assert.equal(d.say, "braking now");
  assert.deepEqual(parse("line 1 x 3 4").shapes, []);
});

test("replay names and the gap to a ghost", () => {
  assert.equal(describeName("run-abc-def-20261205-113242.json").seed, "abc-def");
  assert.equal(describeName("replay-42.json").seed, "42");
  assert.equal(describeName("something.json").seed, null);
  // Mine passed checkpoint 3 at frame 100, the ghost at frame 120: 1 s ahead at dt 0.05.
  assert.equal(gapToGhost([0, 10, 50, 100], [0, 12, 60, 120], 3, 0.05), -1);
  assert.equal(gapToGhost([0], [0], 0, 0.05), null);
});

test("errors point to the bot's file and line", async () => {
  const { findErrorLine } = await import("../editor/errors.ts");
  const files = ["bot.py", "src/main.rs", "bot.js", "Bot.java", "bot.go", "bot.cpp"];
  const py = `Traceback (most recent call last):\n  File "/x/mybot/bot.py", line 61, in <module>\n    main()\n  File "/x/mybot/bot.py", line 42, in main\n    x = 1 / 0\nZeroDivisionError`;
  assert.deepEqual(findErrorLine(py, files), { file: "bot.py", line: 42 });
  assert.deepEqual(findErrorLine("thread 'main' panicked at src/main.rs:57:13:\nindex out of bounds", files), { file: "src/main.rs", line: 57 });
  assert.deepEqual(findErrorLine("TypeError: x is undefined\n    at main (/x/mybot/bot.js:33:9)", files), { file: "bot.js", line: 33 });
  assert.deepEqual(findErrorLine("\tat Bot.main(Bot.java:20)", files), { file: "Bot.java", line: 20 });
  assert.deepEqual(findErrorLine("bot.cpp:12:5: error: expected ';'", files), { file: "bot.cpp", line: 12 });
  assert.equal(findErrorLine("node:internal/modules/cjs/loader.js:1 nothing of ours", files), null);
});
