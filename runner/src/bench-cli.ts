#!/usr/bin/env node
// npm run bench <bot folder>
// Races your bot alone on the 10 training tracks and scores it like qualifying,
// with the Python starter bot as 100. See runner/src/bench.ts.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { benchHistory, runBench } from "./bench.ts";

const arg = process.argv[2];
if (!arg || arg.startsWith("-")) {
  console.error("Usage: npm run bench <bot folder>\nExample: npm run bench mybot");
  process.exit(1);
}
const base = process.env.INIT_CWD ?? process.cwd();
const botDir = resolve(base, arg);
const outDir = resolve(base, "out");
const startersDir = fileURLToPath(new URL("../../starters/", import.meta.url));

if (!existsSync(join(botDir, "bot.json"))) {
  console.error(`Not a bot folder (no bot.json): ${botDir}\nMake one by copying a starter:  cp -r starters/python mybot`);
  process.exit(1);
}
const before = benchHistory(outDir, botDir).at(-1);
console.log(`Training benchmark: ${arg} alone on 10 tracks, 2 laps each (the starter bot scores 100).`);
const result = await runBench({
  botDir, startersDir, outDir,
  onProgress: ({ done, total, row }) => {
    if (row) console.log(`  ${String(done).padStart(2)}/${total}  ${row.seed.padEnd(14)} ${row.time !== null ? row.time.toFixed(3).padStart(9) + " s" : row.status.toUpperCase().padStart(11)}  ${row.score.toFixed(1).padStart(6)}`);
  },
});
if (!result.ok) {
  console.error(`\nBuild failed:\n${result.build}`);
  process.exit(1);
}
console.log(`\nScore: ${result.score.toFixed(1)}   finished ${result.finished}/${result.rows.length}`);
if (before?.ok) {
  const d = result.score - before.score;
  console.log(`Last time: ${before.score.toFixed(1)}  (${d >= 0 ? "+" : ""}${d.toFixed(1)})`);
}
