#!/usr/bin/env node
// npm run garage <bot folder>
// Opens the garage for one bot: choose the car setup and look, see what it changes, save car.json.

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { SETUP_LIMITS, TYRES, validateSetup } from "@ram/engine";
import { checkCar, isLocalRequest, quickRace } from "@ram/runner";
import { estimate } from "./estimate.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string", default: "5174" },
    "no-open": { type: "boolean", default: false },
  },
});

const base = process.env.INIT_CWD ?? process.cwd();
if (!positionals[0]) {
  console.error("Usage: npm run garage <bot folder>\nExample: npm run garage starters/python");
  process.exit(1);
}
const botDir = resolve(base, positionals[0]);
if (!existsSync(botDir) || !statSync(botDir).isDirectory() || !existsSync(join(botDir, "bot.json"))) {
  console.error(`Not a bot folder (no bot.json): ${botDir}\nMake one by copying a starter:  cp -r starters/python mybot`);
  process.exit(1);
}
const carFile = join(botDir, "car.json");
const botName = (() => {
  try {
    return (JSON.parse(readFileSync(join(botDir, "bot.json"), "utf8")) as { name?: string }).name ?? basename(botDir);
  } catch {
    return basename(botDir);
  }
})();

const staticDir = fileURLToPath(new URL("./static/", import.meta.url));
const viewerDir = fileURLToPath(new URL("../viewer/static/", import.meta.url));
const outDir = fileURLToPath(new URL("../out/", import.meta.url));
const startersDir = fileURLToPath(new URL("../starters/", import.meta.url));

let racing = false;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

function readBody(req: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => {
      body += c;
      if (body.length > 100_000) req.destroy();
    });
    req.on("end", () => ok(body));
    req.on("error", fail);
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (!isLocalRequest(req)) return json(403, { errors: ["forbidden"] });

  if (url.pathname === "/api/car" && req.method === "GET") {
    let saved: unknown = null;
    let problem: string | null = null;
    if (existsSync(carFile)) {
      try {
        saved = JSON.parse(readFileSync(carFile, "utf8"));
      } catch (e) {
        problem = `car.json okunamadı: ${(e as Error).message}`;
      }
    }
    return json(200, { botName, folder: botDir, saved, problem, tyres: Object.keys(TYRES), limits: SETUP_LIMITS });
  }

  if (url.pathname === "/api/estimate" && req.method === "POST") {
    const { setup, errors } = validateSetup(JSON.parse((await readBody(req)) || "{}"));
    return json(200, { errors, ...estimate(setup) });
  }

  if ((url.pathname === "/api/race" || url.pathname === "/viewer/api/race") && req.method === "POST") {
    if (racing) return json(409, { errors: ["Zaten bir yarış sürüyor."] });
    const body = JSON.parse((await readBody(req)) || "{}") as { car?: unknown; rivals?: number };
    const { car, errors } = checkCar(body.car ?? {});
    if (errors.length) return json(400, { errors });
    racing = true;
    try {
      const r = await quickRace({ botDir, startersDir, outDir, car, rivals: Math.max(1, Math.min(5, Math.round(body.rivals ?? 3))) });
      if (!r.ok) return json(400, { errors: ["Bot derlenemedi:", r.build ?? ""] });
      return json(200, { ...r, log: r.log?.filter((l) => l.includes("[runner]")) });
    } catch (e) {
      return json(500, { errors: [(e as Error).message] });
    } finally {
      racing = false;
    }
  }

  // The replay viewer, for watching quick races: /viewer/
  if (url.pathname.startsWith("/viewer/")) {
    const rest = url.pathname.slice("/viewer/".length);
    if (rest === "api/replays") {
      const list = existsSync(outDir) ? readdirSync(outDir).filter((f) => f.endsWith(".json"))
        .map((name) => ({ name, mtime: statSync(join(outDir, name)).mtimeMs })).sort((a, b) => b.mtime - a.mtime) : [];
      return json(200, { first: list[0]?.name ?? null, replays: list });
    }
    if (rest === "api/replay") {
      const name = basename(url.searchParams.get("name") ?? "");
      const file = join(outDir, name);
      if (!name.endsWith(".json") || !existsSync(file)) { res.writeHead(404).end("not found"); return; }
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(readFileSync(file));
      return;
    }
    const file = join(viewerDir, rest === "" ? "index.html" : basename(rest));
    if (!existsSync(file)) { res.writeHead(404).end("not found"); return; }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(file));
    return;
  }

  if (url.pathname === "/api/car" && req.method === "POST") {
    let raw: unknown;
    try {
      raw = JSON.parse(await readBody(req));
    } catch {
      return json(400, { errors: ["Geçerli JSON değil"] });
    }
    const { errors } = checkCar(raw);
    if (errors.length) return json(400, { errors });
    writeFileSync(carFile, JSON.stringify(raw, null, 2) + "\n");
    return json(200, { saved: carFile });
  }

  const rel = url.pathname === "/" ? "index.html" : basename(url.pathname);
  const file = join(staticDir, rel);
  if (!existsSync(file)) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  res.end(readFileSync(file));
});

const port = Number(values.port);
server.listen(port, "127.0.0.1", () => {
  const url = `http://localhost:${port}/`;
  console.log(`Garage: ${url}\nCar file: ${carFile}\nPress Ctrl+C to stop.`);
  if (!values["no-open"]) {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
    spawn(cmd, [url], { stdio: "ignore", detached: true, shell: process.platform === "win32" }).unref();
  }
});
