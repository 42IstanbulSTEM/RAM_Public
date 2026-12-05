#!/usr/bin/env node
// npm run replay [replay.json | folder]
// Serves the replay viewer and the replays in a folder (default: out/).
// npm run dev <bot folder>
// The same viewer with a code editor for the bot: edit, then build and race it with one button.

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { isLocalRequest } from "@ram/runner";
import { botApi } from "./bot-api.ts";

const HINT = "Make one by copying a starter:  cp -r starters/python mybot";
const { values, positionals } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        port: { type: "string", default: "5173" },
        "no-open": { type: "boolean", default: false },
        bot: { type: "string" },
      },
    });
  } catch {
    // `npm run dev` with no folder after it.
    console.error(`Usage: npm run dev <bot folder>\nExample: npm run dev starters/python\n${HINT}`);
    process.exit(1);
  }
})();

const base = process.env.INIT_CWD ?? process.cwd();
const target = resolve(base, positionals[0] ?? "out");
// With a bot, races are saved in out/, so it may not exist yet.
if (!existsSync(target) && values.bot && !positionals[0]) mkdirSync(target, { recursive: true });
if (!existsSync(target)) {
  console.error(`Not found: ${target}\nRun a race first: npm run race starters/python`);
  process.exit(1);
}
const isFile = statSync(target).isFile();
let bot: ReturnType<typeof botApi> | null = null;
if (values.bot) {
  const botDir = resolve(base, values.bot);
  if (!existsSync(join(botDir, "bot.json"))) {
    console.error(`Not a bot folder (no bot.json): ${botDir}\n${HINT}`);
    process.exit(1);
  }
  bot = botApi({ botDir, outDir: isFile ? dirname(target) : target, startersDir: fileURLToPath(new URL("../starters/", import.meta.url)) });
}
const dir = isFile ? dirname(target) : target;
const first = isFile ? basename(target) : null;

const staticDir = fileURLToPath(new URL("./static/", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
};

function listReplays(): { name: string; mtime: number }[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
}

// The code editor (CodeMirror), bundled once from editor/editor.ts when first asked for.
let editorJs: Promise<string> | null = null;
async function bundleEditor(): Promise<string> {
  const { build } = await import("esbuild");
  const r = await build({
    entryPoints: [fileURLToPath(new URL("./editor/editor.ts", import.meta.url))],
    bundle: true, format: "esm", minify: true, write: false, target: "es2022",
  });
  return r.outputFiles[0]!.text;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const send = (status: number, type: string, body: string | Buffer) => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
    res.end(body);
  };
  if (!isLocalRequest(req)) return send(403, "text/plain", "forbidden");
  if (url.pathname.startsWith("/api/bot")) {
    if (!bot) return send(200, TYPES[".json"]!, JSON.stringify({ bot: null }));
    await bot(req, res);
    return;
  }
  if (url.pathname === "/editor.js" && bot) {
    try {
      return send(200, TYPES[".js"]!, await (editorJs ??= bundleEditor()));
    } catch (e) {
      editorJs = null;
      return send(500, "text/plain", String(e));
    }
  }
  if (url.pathname === "/api/replays") {
    const list = listReplays();
    return send(200, TYPES[".json"]!, JSON.stringify({ first: first ?? list[0]?.name ?? null, replays: list }));
  }
  if (url.pathname === "/api/replay") {
    // Only plain file names from the replay folder.
    const name = basename(url.searchParams.get("name") ?? "");
    const file = join(dir, name);
    if (!name.endsWith(".json") || !existsSync(file)) return send(404, "text/plain", "not found");
    return send(200, TYPES[".json"]!, readFileSync(file));
  }
  const rel = url.pathname === "/" ? "index.html" : basename(url.pathname);
  const file = join(staticDir, rel);
  if (!existsSync(file)) return send(404, "text/plain", "not found");
  send(200, TYPES[extname(file)] ?? "application/octet-stream", readFileSync(file));
});

const port = Number(values.port);
server.listen(port, "127.0.0.1", () => {
  const url = `http://localhost:${port}/`;
  console.log(`Replay viewer: ${url}\nReplays from: ${dir}\nPress Ctrl+C to stop.`);
  if (!values["no-open"]) {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
    spawn(cmd, [url], { stdio: "ignore", detached: true, shell: process.platform === "win32" }).unref();
  }
});
