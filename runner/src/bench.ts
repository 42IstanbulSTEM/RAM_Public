// The training benchmark: your bot alone on fixed training tracks, 2 laps each, scored like
// qualifying (RULES.md section 6), with the Python starter bot as the yardstick.
//   score on a track = 100 × starter's time ÷ your time   (100 = as fast as the starter)
//   DNF scores 0.
// The real qualifying tracks are secret; these are the same for everyone, so scores compare.
// Results are kept in out/history/ (not out/ itself, where every file is listed as a replay).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildBotQuiet, resolveBot, type BotSpec } from "./bot.ts";
import { runMatch } from "./match.ts";

export const BENCH_TRACKS = Array.from({ length: 10 }, (_, i) => `antrenman-${i + 1}`);
const LAPS = 2;
/** Bumped when the yardstick or the physics change, so old cached starter times are not used. */
const REFERENCE_VERSION = 2;

export interface BenchRow {
  seed: string;
  status: string;
  time: number | null;
  reference: number | null;
  score: number;
}

export interface BenchResult {
  ok: boolean;
  /** The bot's folder. */
  bot: string;
  build?: string;
  at: string;
  rows: BenchRow[];
  /** Average score over the tracks: 100 is the starter bot. */
  score: number;
  finished: number;
}

interface Progress { done: number; total: number; row?: BenchRow }

async function pool<T>(tasks: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, async () => {
    while (next < tasks.length) {
      const i = next++;
      out[i] = await tasks[i]!();
    }
  }));
  return out;
}

/** One race alone. A timeout is raced once more, in case this computer hiccupped. */
async function alone(spec: BotSpec, seed: string) {
  let r = (await runMatch({ bots: [spec], seed, laps: LAPS })).results[0]!;
  if (r.status === "timeout") r = (await runMatch({ bots: [spec], seed, laps: LAPS })).results[0]!;
  return { status: r.status, time: r.status === "finished" ? r.finishTime : null };
}

/** The starter's times on the training tracks, worked out once and kept in out/. */
async function referenceTimes(startersDir: string, outDir: string): Promise<Record<string, number | null>> {
  const file = join(outDir, "history", "bench-reference.json");
  if (existsSync(file)) {
    const cached = JSON.parse(readFileSync(file, "utf8")) as { version: number; times: Record<string, number | null> };
    if (cached.version === REFERENCE_VERSION && BENCH_TRACKS.every((s) => s in cached.times)) return cached.times;
  }
  const starter = resolveBot(join(startersDir, "python"));
  const results = await pool(BENCH_TRACKS.map((seed) => () => alone(starter, seed)), 3);
  const times = Object.fromEntries(BENCH_TRACKS.map((s, i) => [s, results[i]!.time]));
  mkdirSync(join(outDir, "history"), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: REFERENCE_VERSION, times }, null, 2));
  return times;
}

export async function runBench(o: { botDir: string; startersDir: string; outDir: string; onProgress?: (p: Progress) => void }): Promise<BenchResult> {
  const at = new Date().toISOString();
  const spec = resolveBot(o.botDir);
  const built = buildBotQuiet(spec);
  if (!built.ok) return { ok: false, bot: o.botDir, build: built.output, at, rows: [], score: 0, finished: 0 };
  const total = BENCH_TRACKS.length;
  let done = 0;
  o.onProgress?.({ done, total });
  const reference = await referenceTimes(o.startersDir, o.outDir);
  const rows = await pool(BENCH_TRACKS.map((seed) => async () => {
    const r = await alone(spec, seed);
    const ref = reference[seed] ?? null;
    const row: BenchRow = {
      seed, status: r.status, time: r.time, reference: ref,
      score: r.time !== null && ref !== null ? Math.round((10000 * ref) / r.time) / 100 : 0,
    };
    o.onProgress?.({ done: ++done, total, row });
    return row;
  }), 3);
  const score = Math.round((rows.reduce((a, r) => a + r.score, 0) / rows.length) * 100) / 100;
  const result: BenchResult = { ok: true, bot: o.botDir, at, rows, score, finished: rows.filter((r) => r.time !== null).length };
  // Keep a history, to see whether changes help.
  const historyFile = join(o.outDir, "history", "bench-history.json");
  const history = existsSync(historyFile) ? (JSON.parse(readFileSync(historyFile, "utf8")) as BenchResult[]) : [];
  history.push(result);
  mkdirSync(join(o.outDir, "history"), { recursive: true });
  writeFileSync(historyFile, JSON.stringify(history.slice(-50), null, 2));
  return result;
}

/** Earlier benchmark results of one bot, oldest first. */
export function benchHistory(outDir: string, botDir: string): BenchResult[] {
  const file = join(outDir, "history", "bench-history.json");
  const all = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as BenchResult[]) : [];
  return all.filter((r) => r.bot === botDir);
}
