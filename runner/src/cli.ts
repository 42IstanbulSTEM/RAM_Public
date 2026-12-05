#!/usr/bin/env node
// npm run race -- <bot> [<bot> ...] [options]

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildBot, resolveBot } from "./bot.ts";
import { DEFAULT_LIMITS, NO_LIMITS, runMatch } from "./match.ts";
import { lapTimes } from "./laps.ts";

const HELP = `Race Against Machine: run a local race.

Usage:
  npm run race <bot> [<bot> ...]
  npm run race -- <bot> [<bot> ...] [options]     (options need the -- in front)

A bot is a folder with a bot.json file, or a single source file (.py, .js, .ts, .go, .cpp, .java).
Give the same bot several times to race it against itself.

Options:
  --seed <seed>        Track seed (default: random)
  --laps <n>           Number of laps (default: 2)
  --conditions <seed>  Seed for the hidden grip values and the weather (default: same as --seed)
  --dry                No rain
  --out <file>         Where to write the replay (default: out/replay-<seed>.json)
  --no-limits          Turn off time limits (for debugging)
  --quiet              Don't print bot stderr
  -h, --help           Show this help
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    seed: { type: "string" },
    laps: { type: "string", default: "2" },
    conditions: { type: "string" },
    out: { type: "string" },
    dry: { type: "boolean", default: false },
    "no-limits": { type: "boolean", default: false },
    quiet: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help || positionals.length === 0) {
  process.stdout.write(HELP);
  process.exit(values.help ? 0 : 1);
}

// npm runs scripts from the package folder; resolve bot paths from where the user typed the command.
const base = process.env.INIT_CWD ?? process.cwd();
const seed = values.seed ?? Math.random().toString(36).slice(2, 8);
const laps = Number(values.laps);
if (!Number.isInteger(laps) || laps < 1) {
  console.error("--laps must be a whole number of at least 1");
  process.exit(1);
}

let specs;
try {
  specs = positionals.map((p) => resolveBot(resolve(base, p)));
} catch (e) {
  console.error((e as Error).message);
  // Without `--`, npm takes the options for itself and passes only their values (`42`).
  if (process.env.npm_lifecycle_event) {
    console.error("Options need -- in front of them with npm:  npm run race -- mybot --seed 42 --laps 3");
  }
  process.exit(1);
}
const seen = new Map<string, number>();
for (const s of specs) {
  const n = (seen.get(s.name) ?? 0) + 1;
  seen.set(s.name, n);
  if (n > 1) s.name = `${s.name}#${n}`;
}
const built = new Set<string>();
for (const s of specs) {
  if (built.has(s.cwd)) continue;
  built.add(s.cwd);
  try {
    buildBot(s);
  } catch (e) {
    // The compiler's own output is already above.
    console.error(`\n${(e as Error).message}`);
    process.exit(1);
  }
}

console.log(`Track ${seed}, ${laps} lap${laps > 1 ? "s" : ""}, ${specs.length} car${specs.length > 1 ? "s" : ""}`);
for (const s of specs) {
  const u = s.setup;
  const boost = u.boost === "hybrid" ? `hybrid ${u.batteryKJ} kJ` : `overboost ${u.rechargeS} s`;
  console.log(`  ${s.name.padEnd(20)} wing ${u.wing}, gearing ${u.gearing}, ${boost}, ${u.tyres} tyres, ${u.body} body`);
}
const replay = await runMatch({
  bots: specs,
  seed,
  conditionsSeed: values.conditions,
  laps,
  modifiers: values.dry ? [] : undefined,
  limits: values["no-limits"] ? NO_LIMITS : DEFAULT_LIMITS,
  onLog: values.quiet ? undefined : (id, line) => console.error(`[${specs[id]!.name}] ${line}`),
});

const out = resolve(base, values.out ?? `out/replay-${seed}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(replay));

const lapList = lapTimes(replay);
const fastest = Math.min(...lapList.flat());
console.log("");
console.log("Pos  Car                   Result        Best lap   Checkpoints  Startup ms  Avg ms  Max ms");
for (const r of replay.results) {
  const car = replay.cars[r.id]!;
  const result = r.status === "finished" ? `${r.finishTime!.toFixed(3)} s` : r.status.toUpperCase();
  const best = lapList[r.id]!.length ? Math.min(...lapList[r.id]!) : null;
  // A star marks the fastest lap of the race.
  const lap = best === null ? "-" : `${best.toFixed(2)} s${best === fastest && replay.cars.length > 1 ? "*" : ""}`;
  console.log(
    `${String(r.position).padEnd(5)}${car.name.padEnd(22)}${result.padEnd(14)}${lap.padEnd(11)}${String(r.checkpointsPassed).padEnd(13)}${car.startupMs.toFixed(1).padStart(10)}  ${car.avgMs.toFixed(2).padStart(6)}  ${car.maxMs.toFixed(2).padStart(6)}`,
  );
}
console.log(`\nReplay: ${out}`);
console.log("Watch it: npm run replay   (or edit and race in the browser: npm run dev <bot folder>)");
