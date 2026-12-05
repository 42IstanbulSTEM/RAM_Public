// Runs one race between bot processes and records a replay.

import { CONSTANTS, Race, generateConditions, generateTrack, rain, type DnfReason, type RaceModifier } from "@ram/engine";
import { BotProcess, parseCommand, type BotSpec } from "./bot.ts";
import type { Replay, ReplayLog } from "./replay.ts";

export interface Limits {
  firstTickMs: number;
  tickMs: number;
}

export const DEFAULT_LIMITS: Limits = { firstTickMs: 3000, tickMs: 20 };
/** No limits: for stepping through a bot in a debugger. */
export const NO_LIMITS: Limits = { firstTickMs: 1e9, tickMs: 1e9 };

export interface MatchOptions {
  bots: BotSpec[];
  seed: string;
  /** Seed for the hidden conditions. Defaults to the track seed. */
  conditionsSeed?: string;
  laps: number;
  limits?: Limits;
  /** Defaults to the rain, with weather from the conditions seed. Pass [] for a dry race. */
  modifiers?: RaceModifier[];
  /** Called with each stderr line from a bot. */
  onLog?: (carId: number, line: string) => void;
}

const MAX_LOG_LINES = 20000;
const COOL_DOWN_TICKS = 100;
const MAX_LOG_LINE_LENGTH = 500;
const CRASH_GRACE_MS = 300;
/** Debug drawings: stderr lines that start with "@" (RULES.md section 5). Kept apart from the logs. */
const MAX_DRAW_LINES_PER_BOT = 40000;
const MAX_DRAW_LINE_LENGTH = 2000;

const round = (v: number, k: number) => Math.round(v * k) / k;

export async function runMatch(opts: MatchOptions): Promise<Replay> {
  const limits = opts.limits ?? DEFAULT_LIMITS;
  const conditionsSeed = opts.conditionsSeed ?? opts.seed;
  const track = generateTrack(opts.seed);
  const race = new Race({
    track,
    conditions: generateConditions(conditionsSeed),
    cars: opts.bots.length,
    laps: opts.laps,
    modifiers: opts.modifiers ?? [rain(conditionsSeed)],
    setups: opts.bots.map((b) => b.setup),
  });

  const logs: ReplayLog[] = [];
  const draws: ReplayLog[] = [];
  const drawCount = opts.bots.map(() => 0);
  const responseMs: number[][] = opts.bots.map(() => []);
  const startupMs: number[] = opts.bots.map(() => 0);
  const procs = opts.bots.map(
    (spec, id) => new BotProcess(spec, (line) => { if (!line.startsWith("@")) opts.onLog?.(id, line); }),
  );
  const startedAt = performance.now();
  procs.forEach((p, id) => p.send(race.initMessage(id)));

  const frames: Replay["frames"] = [];
  const extras: Replay["extras"] = [];
  const snapshot = (boosting: boolean[]) => {
    frames.push(
      race.cars.map((c) => [
        round(c.x, 100), round(c.y, 100), round(c.heading, 1000),
        round(Math.hypot(c.vx, c.vy), 100), c.checkpointsPassed,
        c.finished ? 1 : c.dnf ? 2 : 0,
        round(c.energy, 1000), round(c.damage, 1000), c.surface, boosting[c.id] ? 1 : 0,
      ]),
    );
  };
  snapshot([]);

  const collectLogs = (tick: number) => {
    procs.forEach((p, id) => {
      for (const line of p.takeStderr()) {
        if (line.startsWith("@")) {
          if (drawCount[id]!++ < MAX_DRAW_LINES_PER_BOT) draws.push([tick, id, line.slice(1, MAX_DRAW_LINE_LENGTH).trim()]);
        } else if (logs.length < MAX_LOG_LINES) logs.push([tick, id, line.slice(0, MAX_LOG_LINE_LENGTH)]);
      }
    });
  };

  try {
    while (!race.over) {
      const msg = race.tickMessage() as Record<string, unknown>;
      const { type: _t, tick: _k, cars: _c, ...extra } = msg;
      extras.push(Object.keys(extra).length ? extra : null);

      const first = race.tick === 0;
      const sentAt = performance.now();
      const active = race.cars.filter((c) => race.isActive(c));
      for (const c of active) procs[c.id]!.send(msg);
      const replies = await Promise.all(
        active.map((c) =>
          first
            ? procs[c.id]!.reply(limits.firstTickMs, startedAt)
            : procs[c.id]!.reply(limits.tickMs, sentAt),
        ),
      );

      // A bot that crashed can take longer than a tick to exit (Python printing its traceback):
      // if it exits soon after missing the tick, it crashed rather than timed out.
      const exited = await Promise.all(
        active.map((c, k) => (replies[k]!.kind === "timeout" ? procs[c.id]!.exitedWithin(CRASH_GRACE_MS) : Promise.resolve(false))),
      );
      const commands: ({ throttle: number; steer: number; boost: number } | null)[] = race.cars.map(() => null);
      active.forEach((c, k) => {
        const r = replies[k]!;
        let reason: DnfReason | null = null;
        if (r.kind === "timeout") reason = exited[k] ? "crashed" : "timeout";
        else if (r.kind === "closed") reason = "crashed";
        else {
          const cmd = parseCommand(r.line);
          if (!cmd) {
            reason = "invalid";
            logs.push([race.tick, c.id, `[runner] invalid answer: ${JSON.stringify(r.line.slice(0, 100))}`]);
          } else {
            commands[c.id] = cmd;
            if (first) startupMs[c.id] = r.ms;
            else responseMs[c.id]!.push(r.ms);
          }
        }
        if (reason) {
          race.disqualify(c.id, reason);
          procs[c.id]!.kill();
          logs.push([race.tick, c.id, `[runner] out of the race: ${reason}`]);
        }
      });

      const answered = race.tick;
      race.step(commands);
      snapshot(race.cars.map((c) => !!c.boosted && !c.finished));
      collectLogs(answered);
    }
  } finally {
    for (const p of procs) p.kill();
  }
  collectLogs(race.tick);

  // A few seconds more so finished cars can be seen slowing down after the line.
  for (let k = 0; k < COOL_DOWN_TICKS; k++) {
    race.coastFinished();
    snapshot([]);
    extras.push(null);
  }

  return {
    version: 1,
    seed: opts.seed,
    laps: opts.laps,
    dt: CONSTANTS.DT,
    constants: { ...CONSTANTS },
    track,
    cars: opts.bots.map((b, id) => {
      const ms = responseMs[id]!;
      const sorted = [...ms].sort((a, b) => a - b);
      return {
        id,
        name: b.name,
        number: b.number,
        look: b.look,
        setup: b.setup,
        startupMs: round(startupMs[id]!, 1000),
        avgMs: ms.length ? round(ms.reduce((a, b) => a + b, 0) / ms.length, 1000) : 0,
        maxMs: sorted.length ? round(sorted[sorted.length - 1]!, 1000) : 0,
      };
    }),
    frames,
    extras,
    results: race.results(),
    logs,
    draws,
  };
}
