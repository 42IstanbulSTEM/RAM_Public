// Starting a bot program and talking to it over stdin/stdout.

import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { validateSetup, type CarSetup, type SetupOptions } from "@ram/engine";

/** Looks only: shown in the viewer and on the big screen. */
export interface CarLook {
  body: "formula" | "gt" | "rally";
  color: string;
  accent: string;
  pattern: "solid" | "stripe" | "split" | "chevron";
}

export interface BotSpec {
  name: string;
  /** Car number, 1..99, if car.json gives one. */
  number?: number;
  look?: CarLook;
  setup: CarSetup;
  /** Folder the bot runs in. */
  cwd: string;
  /** Shell command that builds the bot, if needed. */
  build?: string;
  /** Shell command that runs the bot. */
  run: string;
}

interface BotJson {
  language: string;
  entry: string;
  name?: string;
  build?: string;
  run?: string;
}

const WINDOWS = process.platform === "win32";
/** Compiled bots get .exe on Windows. */
const EXE = WINDOWS ? ".exe" : "";

/** The Python command on this computer: python3 on Mac and Linux, often python or py on Windows. */
let python: string | null = null;
function pythonCommand(): string {
  if (python) return python;
  for (const cmd of WINDOWS ? ["python", "py", "python3"] : ["python3", "python"]) {
    const r = spawnSync(cmd, ["--version"], { encoding: "utf8", windowsHide: true });
    if (r.status === 0 && /Python 3/.test(`${r.stdout}${r.stderr}`)) return (python = cmd);
  }
  return (python = WINDOWS ? "python" : "python3");
}

const LANGUAGES: Record<string, (entry: string) => { build?: string; run: string }> = {
  python: (e) => ({ run: `${pythonCommand()} -u ${e}` }),
  javascript: (e) => ({ run: `node ${e}` }),
  typescript: (e) => ({ run: `node ${e}` }),
  node: (e) => ({ run: `node ${e}` }),
  go: (e) => ({ build: `go build -o .ram/bot${EXE} ${e}`, run: `./.ram/bot${EXE}` }),
  rust: () => ({ build: "cargo build --release --quiet", run: "cargo run --release --quiet" }),
  cpp: (e) => ({ build: `g++ -O2 -std=c++20 -o .ram/bot${EXE} ${e}`, run: `./.ram/bot${EXE}` }),
  java: (e) => ({
    build: `javac -d .ram ${e}`,
    // A simple garbage collector and only the quick JIT: fewer pauses longer than a tick.
    run: `java -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -cp .ram ${basename(e, ".java")}`,
  }),
};

const EXTENSIONS: Record<string, string> = {
  ".py": "python", ".js": "javascript", ".mjs": "javascript", ".ts": "typescript",
  ".go": "go", ".cpp": "cpp", ".cc": "cpp", ".java": "java",
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const LOOK_ENUMS = { body: ["formula", "gt", "rally"], pattern: ["solid", "stripe", "split", "chevron"] } as const;

/**
 * Reads car.json next to bot.json: name, number, look and setup. Every field is optional.
 * Throws with every problem listed, so a bad file fails before the race, not during it.
 */
export function readCarJson(file: string, opts: SetupOptions = {}): CarFile {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file}: geçerli JSON değil (${(e as Error).message})`);
  }
  const { car, errors } = checkCar(raw, opts);
  if (errors.length) throw new Error(`${file} içinde sorunlar var:\n  - ${errors.join("\n  - ")}`);
  return car;
}

export interface CarFile { name?: string; number?: number; look?: CarLook; setup: CarSetup }

/** Checks the contents of a car.json. Returns the car with defaults filled in, and every problem found. */
export function checkCar(raw: unknown, opts: SetupOptions = {}): { car: CarFile; errors: string[] } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { car: { setup: validateSetup(undefined).setup }, errors: ["car.json bir JSON nesnesi olmalı"] };
  }
  const r = raw as Record<string, unknown>;
  const errors: string[] = [];
  for (const key of Object.keys(r)) if (!["name", "number", "look", "setup"].includes(key)) errors.push(`${key}: bilinmeyen alan`);
  if (r.name !== undefined && (typeof r.name !== "string" || !r.name.trim() || r.name.length > 20)) errors.push("name: 1 ile 20 karakter arasında olmalı");
  if (r.number !== undefined && (!Number.isInteger(r.number) || (r.number as number) < 1 || (r.number as number) > 99)) errors.push("number: 1 ile 99 arasında tam sayı olmalı");
  let look: CarLook | undefined;
  if (r.look !== undefined) {
    const l = r.look as Record<string, unknown>;
    if (typeof l !== "object" || l === null) errors.push("look: nesne olmalı");
    else {
      look = { body: "formula", color: "#1f5fd6", accent: "#ffffff", pattern: "solid" };
      for (const key of Object.keys(l)) if (!(key in look)) errors.push(`look.${key}: bilinmeyen alan`);
      for (const key of ["color", "accent"] as const) {
        if (l[key] === undefined) continue;
        if (typeof l[key] !== "string" || !HEX.test(l[key] as string)) errors.push(`look.${key}: "#1f5fd6" gibi bir renk olmalı`);
        else look[key] = l[key] as string;
      }
      for (const key of ["body", "pattern"] as const) {
        if (l[key] === undefined) continue;
        if (!(LOOK_ENUMS[key] as readonly unknown[]).includes(l[key])) errors.push(`look.${key}: şunlardan biri olmalı: ${LOOK_ENUMS[key].join(", ")}`);
        else (look as unknown as Record<string, unknown>)[key] = l[key];
      }
    }
  }
  const { setup, errors: setupErrors } = validateSetup(r.setup, opts);
  errors.push(...setupErrors);
  return { car: { name: r.name as string | undefined, number: r.number as number | undefined, look, setup }, errors };
}

/** A bot is a folder with bot.json (and optionally car.json), or a single source file. */
export function resolveBot(path: string, opts: SetupOptions = {}): BotSpec {
  const full = resolve(path);
  if (!existsSync(full)) throw new Error(`bot not found: ${path}`);
  let cwd: string;
  let cfg: BotJson;
  if (statSync(full).isDirectory()) {
    const jsonPath = join(full, "bot.json");
    if (!existsSync(jsonPath)) throw new Error(`${path} has no bot.json`);
    cwd = full;
    cfg = JSON.parse(readFileSync(jsonPath, "utf8")) as BotJson;
  } else {
    const language = EXTENSIONS[extname(full)];
    if (!language) throw new Error(`don't know how to run ${path}; use a folder with bot.json`);
    cwd = dirname(full);
    cfg = { language, entry: basename(full) };
  }
  const lang = LANGUAGES[cfg.language];
  if (!lang && !cfg.run) {
    throw new Error(`${path}: unknown language "${cfg.language}" (known: ${Object.keys(LANGUAGES).join(", ")})`);
  }
  const defaults = lang ? lang(cfg.entry) : { run: "" };
  const carFile = join(cwd, "car.json");
  const car = statSync(full).isDirectory() && existsSync(carFile) ? readCarJson(carFile, opts) : { setup: validateSetup(undefined).setup };
  return {
    name: car.name ?? cfg.name ?? basename(full, extname(full)),
    number: car.number,
    look: car.look,
    setup: car.setup,
    cwd,
    build: cfg.build ?? defaults.build,
    run: cfg.run ?? defaults.run,
  };
}

// ---------- running commands on Mac, Linux and Windows ----------

/** A command line run through the system shell: sh on Mac and Linux, cmd on Windows. */
function shell(command: string): [string, string[], SpawnOptions] {
  if (WINDOWS) return [process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${command}"`], { windowsVerbatimArguments: true, windowsHide: true }];
  return ["/bin/sh", ["-c", command], {}];
}

/** Splits a simple command line into words, keeping "quoted parts" together. Null if it needs a shell. */
export function splitCommand(command: string): string[] | null {
  if (/[|&<>;^%$`]/.test(command)) return null;
  const words = command.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  return words.map((w) => (/^(".*"|'.*')$/.test(w) ? w.slice(1, -1) : w));
}

/**
 * How to start a bot. On Mac and Linux: `exec` through sh, so killing it kills the bot itself.
 * On Windows the program is started directly (killing cmd.exe would leave the bot running),
 * unless the command needs shell features.
 */
function botCommand(run: string, cwd: string): [string, string[], SpawnOptions] {
  if (!WINDOWS) return shell(`exec ${run}`);
  const words = splitCommand(run);
  if (!words?.length) return shell(run);
  let [program, ...args] = words as [string, ...string[]];
  // A program in the bot's folder, like ./.ram/bot.exe.
  if (/[\\/]/.test(program) && !/^[a-zA-Z]:|^[\\/]/.test(program)) program = resolve(cwd, program);
  // Tools like npx are .cmd files, which only start through cmd.
  else if (/\.(cmd|bat)$/i.test(spawnSync("where", [program], { encoding: "utf8", windowsHide: true }).stdout?.split(/\r?\n/)[0] ?? "")) {
    return shell(run);
  }
  return [program, args, { windowsHide: true }];
}

/** Build output goes in .ram/; make it before building, so build commands need no mkdir. */
function prepareBuild(spec: BotSpec) {
  mkdirSync(join(spec.cwd, ".ram"), { recursive: true });
}

/**
 * Starts a freshly built bot once with no input, and lets it exit. The first start of a new
 * program can be slow (macOS checks new programs, Java and cargo warm up), and that should not
 * count against the bot's first tick in a race.
 */
function warmUp(spec: BotSpec) {
  const [cmd, args, opts] = botCommand(spec.run, spec.cwd);
  spawnSync(cmd, args, { ...opts, cwd: spec.cwd, input: "", stdio: ["pipe", "ignore", "ignore"], timeout: 15_000 });
}

export function buildBot(spec: BotSpec): void {
  if (!spec.build) return;
  prepareBuild(spec);
  const [cmd, args, opts] = shell(spec.build);
  const r = spawnSync(cmd, args, { ...opts, cwd: spec.cwd, stdio: "inherit" });
  if (r.status !== 0) throw new Error(`build failed for ${spec.name}: ${spec.build}`);
  warmUp(spec);
}

/** Like buildBot, but returns the compiler's output instead of printing it. */
export function buildBotQuiet(spec: BotSpec): { ok: boolean; output: string } {
  if (!spec.build) return { ok: true, output: "" };
  prepareBuild(spec);
  const [cmd, args, opts] = shell(spec.build);
  const r = spawnSync(cmd, args, { ...opts, cwd: spec.cwd, encoding: "utf8", timeout: 120_000 });
  if (r.status === 0) warmUp(spec);
  return { ok: r.status === 0, output: `${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-20_000) };
}

export type Reply = { kind: "line"; line: string; ms: number } | { kind: "timeout" } | { kind: "closed" };

/** A running bot. One line out, one line back. */
export class BotProcess {
  readonly spec: BotSpec;
  private proc: ChildProcess;
  private buffer = "";
  private lines: { text: string; at: number }[] = [];
  private waiter: (() => void) | null = null;
  private closed = false;
  /** stderr lines not yet collected, for logs. */
  private stderrLines: string[] = [];
  private stderrBuffer = "";
  stderrBytes = 0;

  constructor(spec: BotSpec, onStderr?: (line: string) => void) {
    this.spec = spec;
    const [cmd, args, opts] = botCommand(spec.run, spec.cwd);
    this.proc = spawn(cmd, args, { ...opts, cwd: spec.cwd, stdio: ["pipe", "pipe", "pipe"] });
    this.proc.stdin!.on("error", () => {});
    this.proc.stdout!.setEncoding("utf8");
    this.proc.stdout!.on("data", (chunk: string) => {
      this.buffer += chunk;
      const at = performance.now();
      let i: number;
      while ((i = this.buffer.indexOf("\n")) >= 0) {
        this.lines.push({ text: this.buffer.slice(0, i).replace(/\r$/, ""), at });
        this.buffer = this.buffer.slice(i + 1);
      }
      this.wake();
    });
    this.proc.stderr!.setEncoding("utf8");
    this.proc.stderr!.on("data", (chunk: string) => {
      this.stderrBytes += chunk.length;
      this.stderrBuffer += chunk;
      let i: number;
      while ((i = this.stderrBuffer.indexOf("\n")) >= 0) {
        const line = this.stderrBuffer.slice(0, i).replace(/\r$/, "");
        this.stderrBuffer = this.stderrBuffer.slice(i + 1);
        this.stderrLines.push(line);
        onStderr?.(line);
      }
    });
    this.proc.on("close", () => {
      this.closed = true;
      this.wake();
    });
    this.proc.on("error", () => {
      this.closed = true;
      this.wake();
    });
  }

  private wake(): void {
    const w = this.waiter;
    this.waiter = null;
    w?.();
  }

  send(message: object): void {
    if (this.closed) return;
    this.proc.stdin!.write(JSON.stringify(message) + "\n");
  }

  /** Waits for the next line. `startedAt` is when the clock started (performance.now()). */
  async reply(limitMs: number, startedAt = performance.now()): Promise<Reply> {
    const deadline = startedAt + limitMs;
    for (;;) {
      if (this.lines.length > 0) {
        const { text, at } = this.lines.shift()!;
        const ms = at - startedAt;
        if (ms > limitMs) return { kind: "timeout" };
        return { kind: "line", line: text, ms };
      }
      if (this.closed) return { kind: "closed" };
      const left = deadline - performance.now();
      if (left <= 0) return { kind: "timeout" };
      let timer: NodeJS.Timeout | undefined;
      await new Promise<void>((res) => {
        this.waiter = res;
        timer = setTimeout(res, left + 1);
      });
      clearTimeout(timer);
    }
  }

  /** True if the program exits within `ms`: a bot that crashed may miss a tick before it is gone. */
  async exitedWithin(ms: number): Promise<boolean> {
    const end = performance.now() + ms;
    while (!this.closed) {
      const left = end - performance.now();
      if (left <= 0) return false;
      let timer: NodeJS.Timeout | undefined;
      await new Promise<void>((res) => {
        this.waiter = res;
        timer = setTimeout(res, Math.min(left, 20));
      });
      clearTimeout(timer);
    }
    return true;
  }

  takeStderr(): string[] {
    const out = this.stderrLines;
    this.stderrLines = [];
    return out;
  }

  kill(): void {
    if (this.closed) return;
    // On Windows, kill the whole process tree, in case the bot was started through cmd.
    if (WINDOWS && this.proc.pid) spawnSync("taskkill", ["/pid", String(this.proc.pid), "/T", "/F"], { windowsHide: true });
    else this.proc.kill("SIGKILL");
  }
}

/** Parses "throttle steer" or "throttle steer boost". Returns null for anything else. */
export function parseCommand(line: string): { throttle: number; steer: number; boost: number } | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length !== 2 && parts.length !== 3) return null;
  const nums = parts.map(Number);
  if (!nums.every(Number.isFinite)) return null;
  return { throttle: nums[0]!, steer: nums[1]!, boost: nums[2] ?? 0 };
}
