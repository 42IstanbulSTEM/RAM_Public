// The code editor's side of the viewer server (npm run dev <bot folder>):
// list, read and save the bot's files, and run a quick race with it.

import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { CONSTANTS, generateTrack } from "@ram/engine";
import { benchHistory, quickRace, runBench, type BenchResult } from "@ram/runner";

// Files the editor may open: text files in the bot folder, not build output or dependencies.
const SKIP_DIRS = new Set(["node_modules", "target", "build", "dist", "bin", "obj", "__pycache__", "venv", ".venv"]);
const TEXT_EXT = new Set([".py", ".js", ".mjs", ".cjs", ".ts", ".go", ".rs", ".c", ".h", ".cc", ".cpp", ".hpp", ".java", ".json", ".toml", ".txt", ".md", ".mod", ".sum"]);

const SEED = /^[A-Za-z0-9_-]{1,40}$/;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let b = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => { b += c; if (b.length > 1_000_000) req.destroy(); });
    req.on("end", () => ok(b));
    req.on("error", fail);
  });
}

export function botApi(o: { botDir: string; outDir: string; startersDir: string }) {
  const { botDir, outDir, startersDir } = o;

  function listFiles(dir: string, depth = 0): string[] {
    if (depth > 3) return [];
    const out: string[] = [];
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith(".")) continue;
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(name)) out.push(...listFiles(full, depth + 1));
      } else if (TEXT_EXT.has(extname(name)) && st.size < 300_000) {
        out.push(relative(botDir, full).split(sep).join("/"));
      }
    }
    return out;
  }

  /** Resolves a path from the browser, refusing anything outside the bot folder. */
  function botPath(p: unknown): string | null {
    if (typeof p !== "string" || !p) return null;
    const full = resolve(botDir, p);
    if (!full.startsWith(botDir + sep)) return null;
    if (!TEXT_EXT.has(extname(full))) return null;
    return full;
  }

  let racing = false;
  let bench: { running: boolean; done: number; total: number; result: BenchResult | null; error: string | null } | null = null;

  // Races from the editor, kept in out/history/runs.json, to compare a race with the last one on that track.
  // (Not in out/ itself: everything there is listed as a replay.)
  interface Run { at: string; bot: string; seed: string; rivals: number; replay: string; position: number; status: string; time: number | null }
  const runsFile = join(outDir, "history", "runs.json");
  const allRuns = (): Run[] => (existsSync(runsFile) ? (JSON.parse(readFileSync(runsFile, "utf8")) as Run[]) : []);
  const myRuns = () => allRuns().filter((r) => r.bot === botDir);

  /** Handles /api/bot*; returns false for any other request. */
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/api/bot")) return false;
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
      return true;
    };
    try {
      if (url.pathname === "/api/bot" && req.method === "GET") {
        const cfg = JSON.parse(readFileSync(join(botDir, "bot.json"), "utf8")) as { language?: string; entry?: string; name?: string };
        return json(200, { bot: { name: cfg.name ?? basename(botDir), folder: botDir, language: cfg.language, entry: cfg.entry, files: listFiles(botDir) } });
      }
      if (url.pathname === "/api/bot/file" && req.method === "GET") {
        const file = botPath(url.searchParams.get("path"));
        if (!file || !existsSync(file)) return json(404, { error: "Dosya bulunamadı." });
        return json(200, { content: readFileSync(file, "utf8") });
      }
      if (url.pathname === "/api/bot/file" && req.method === "POST") {
        const { path, content } = JSON.parse(await readBody(req)) as { path?: string; content?: string };
        const file = botPath(path);
        if (!file || typeof content !== "string") return json(400, { error: "Bu dosyaya yazılamaz." });
        writeFileSync(file, content);
        return json(200, { ok: true });
      }
      if (url.pathname === "/api/bot/track" && req.method === "GET") {
        // A track without cars, to look at before racing on it.
        const seed = url.searchParams.get("seed") ?? "";
        if (!SEED.test(seed)) return json(400, { error: "Pist adı en fazla 40 harf, rakam, - ya da _ olabilir." });
        return json(200, {
          version: 1, preview: true, seed, laps: 2, dt: CONSTANTS.DT, constants: { ...CONSTANTS },
          track: generateTrack(seed), cars: [], frames: [[]], extras: [null], results: [], logs: [],
        });
      }
      if (url.pathname === "/api/bot/race" && req.method === "POST") {
        if (racing) return json(409, { error: "Zaten bir yarış sürüyor." });
        const body = JSON.parse((await readBody(req)) || "{}") as { rivals?: number; seed?: string };
        if (body.seed && !SEED.test(body.seed)) return json(400, { error: "Pist adı en fazla 40 harf, rakam, - ya da _ olabilir." });
        racing = true;
        try {
          const rivals = Math.max(0, Math.min(5, Math.round(body.rivals ?? 3)));
          const r = await quickRace({ botDir, startersDir, outDir, rivals, seed: body.seed || undefined });
          if (!r.ok) return json(200, r);
          const me = r.results!.find((x) => x.you)!;
          const previous = myRuns().filter((x) => x.seed === r.seed).at(-1) ?? null;
          const best = myRuns().filter((x) => x.seed === r.seed && x.time !== null).sort((a, b) => a.time! - b.time!)[0] ?? null;
          const run: Run = { at: new Date().toISOString(), bot: botDir, seed: r.seed!, rivals, replay: r.replay!, position: me.position, status: me.status, time: me.finishTime };
          mkdirSync(join(outDir, "history"), { recursive: true });
          writeFileSync(runsFile, JSON.stringify([...allRuns(), run].slice(-500), null, 1));
          return json(200, { ...r, previous, best });
        } finally {
          racing = false;
        }
      }
      if (url.pathname === "/api/bot/runs" && req.method === "GET") {
        return json(200, { runs: myRuns().slice(-30).reverse() });
      }
      if (url.pathname === "/api/bot/bench" && req.method === "POST") {
        if (bench?.running) return json(409, { error: "Antrenman zaten sürüyor." });
        const b = { running: true, done: 0, total: 10, result: null as BenchResult | null, error: null as string | null };
        bench = b;
        runBench({ botDir, startersDir, outDir, onProgress: (p) => { b.done = p.done; b.total = p.total; } })
          .then((r) => { b.result = r; })
          .catch((e) => { b.error = (e as Error).message; })
          .finally(() => { b.running = false; });
        return json(200, { ok: true });
      }
      if (url.pathname === "/api/bot/bench" && req.method === "GET") {
        const history = benchHistory(outDir, botDir).filter((r) => r.ok);
        return json(200, { ...(bench ?? { running: false, done: 0, total: 10, result: null, error: null }), history: history.slice(-20) });
      }
      return json(404, { error: "not found" });
    } catch (e) {
      return json(500, { error: (e as Error).message });
    }
  };
}
