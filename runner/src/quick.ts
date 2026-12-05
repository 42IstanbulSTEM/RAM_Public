// A quick race for trying out a bot: your bot against starter bots with random car setups,
// on a random track. Used by the garage and the code editor (npm run dev).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SETUP, type CarSetup } from "@ram/engine";
import { buildBotQuiet, resolveBot, type BotSpec, type CarLook } from "./bot.ts";
import { runMatch } from "./match.ts";

const pick = <T,>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]!;
const RIVAL_NAMES = ["Kırmızı Şimşek", "Gece Kuşu", "Ferrum", "Zephyr", "Bulldozer", "Kuyruklu Yıldız", "Poyraz", "Pars"];
const RIVAL_COLORS = ["#d63a2f", "#2b2b38", "#18a37a", "#f2a900", "#5a5f66", "#bf5af2", "#0a84ff", "#ff7a00"];

function randomSetup(): CarSetup {
  return {
    ...DEFAULT_SETUP,
    wing: Math.floor(Math.random() * 11),
    gearing: Math.round((3.4 + Math.random()) * 20) / 20,
    boost: pick(["hybrid", "overboost"] as const),
    batteryKJ: 400 + 20 * Math.floor(Math.random() * 41),
    rechargeS: 6 + 0.5 * Math.floor(Math.random() * 9),
    tyres: pick(["soft", "medium", "hard"]),
    body: pick(["light", "standard", "reinforced"] as const),
  };
}

export interface QuickRaceOptions {
  botDir: string;
  startersDir: string;
  outDir: string;
  /** Car to use instead of the bot's car.json. */
  car?: { name?: string; number?: number; look?: CarLook; setup: CarSetup };
  rivals: number;
  laps?: number;
  /** Track seed; random when not given. */
  seed?: string;
}

export interface QuickRaceResult {
  ok: boolean;
  /** Compiler output when the build failed. */
  build?: string;
  seed?: string;
  replay?: string;
  results?: { id: number; position: number; status: string; finishTime: number | null; name: string; you: boolean; setup: CarSetup }[];
  /** Your bot's stderr and the runner's notes about it. */
  log?: string[];
}

export async function quickRace(o: QuickRaceOptions): Promise<QuickRaceResult> {
  const me: BotSpec = resolveBot(o.botDir);
  if (o.car) Object.assign(me, { setup: o.car.setup, look: o.car.look, number: o.car.number, name: o.car.name || me.name });
  const built = buildBotQuiet(me);
  if (!built.ok) return { ok: false, build: built.output };
  const names = [...RIVAL_NAMES].sort(() => Math.random() - 0.5);
  const colors = [...RIVAL_COLORS].sort(() => Math.random() - 0.5);
  const others: BotSpec[] = Array.from({ length: o.rivals }, (_, i) => ({
    ...resolveBot(join(o.startersDir, pick(["python", "javascript"]))),
    name: names[i]!,
    number: 20 + i,
    setup: randomSetup(),
    look: { body: pick(["formula", "gt", "rally"] as const), color: colors[i]!, accent: "#ffffff", pattern: pick(["solid", "stripe", "split", "chevron"] as const) },
  }));
  const seed = o.seed || Math.random().toString(36).slice(2, 8);
  const replay = await runMatch({ bots: [me, ...others], seed, laps: o.laps ?? 2 });
  mkdirSync(o.outDir, { recursive: true });
  // run-<track>-<date>-<time>.json: one file per race, so earlier races on the same track stay
  // (the viewer shows them as ghosts).
  const now = new Date();
  const p2 = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
  const file = `run-${seed}-${stamp}.json`;
  writeFileSync(join(o.outDir, file), JSON.stringify(replay));
  return {
    ok: true,
    seed,
    replay: file,
    results: replay.results.map((r) => ({ ...r, name: replay.cars[r.id]!.name, you: r.id === 0, setup: replay.cars[r.id]!.setup })),
    log: replay.logs.filter(([, id]) => id === 0).map(([tick, , t]) => `${tick}  ${t}`),
  };
}
