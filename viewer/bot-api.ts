// The code editor's side of the viewer server (pnpm dev <bot folder>):
// list, read and save the bot's files, and run a quick race with it.

import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { CONSTANTS, generateTrack } from "@ram/engine";
import { quickRace } from "@ram/runner";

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
          return json(200, await quickRace({ botDir, startersDir, outDir, rivals, seed: body.seed || undefined }));
        } finally {
          racing = false;
        }
      }
      return json(404, { error: "not found" });
    } catch (e) {
      return json(500, { error: (e as Error).message });
    }
  };
}
