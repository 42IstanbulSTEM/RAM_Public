// A race: cars on a track, stepped one tick at a time. Knows nothing about
// processes or time limits; the runner handles bots.

import { CONSTANTS } from "./constants.ts";
import { applyCollisions, applyWalls, moveCar, type CarBody, type Command, type Conditions } from "./physics.ts";
import { Track, type TrackData } from "./track.ts";
import { DEFAULT_SETUP, carConstants, type CarSetup } from "./setup.ts";

export type DnfReason = "timeout" | "invalid" | "crashed" | "stalled" | "wrecked";

export interface CarState extends CarBody {
  id: number;
  surface: number;
  lap: number;
  nextCheckpoint: number;
  finished: boolean;
  dnf: boolean;
  dnfReason: DnfReason | null;
  /** Seconds, interpolated within the tick. */
  finishTime: number | null;
  checkpointsPassed: number;
  lastCheckpointTick: number;
}

export interface RaceOptions {
  track: TrackData;
  conditions: Conditions;
  cars: number;
  laps: number;
  /** Defaults to a generous limit based on track length. */
  maxTicks?: number;
  /** Optional rule add-ons that change conditions during a race. */
  modifiers?: RaceModifier[];
  /** One setup per car (from car.json). Missing entries get the default setup. */
  setups?: CarSetup[];
}

/** A rule add-on: hooks into the race and can add fields to the messages sent to bots. */
export interface RaceModifier {
  /** Called once when the race is created. */
  setup?(race: Race): void;
  /** Called at the start of every tick with the surface values. Change them in place. */
  grip?(tick: number, mu: number[]): void;
  /** Called for every car after `grip`, with a copy of the values for that car. Change them in place. */
  carGrip?(tick: number, carId: number, mu: number[]): void;
  /** Extra fields for the init message. */
  initFields?(): Record<string, unknown>;
  /** Extra fields for every tick message. */
  tickFields?(tick: number): Record<string, unknown>;
}

export interface CarResult {
  id: number;
  position: number;
  status: "finished" | "unfinished" | DnfReason;
  finishTime: number | null;
  checkpointsPassed: number;
}

export class Race {
  readonly trackData: TrackData;
  readonly track: Track;
  readonly conditions: Conditions;
  readonly laps: number;
  readonly maxTicks: number;
  readonly cars: CarState[];
  readonly modifiers: RaceModifier[];
  readonly setups: CarSetup[];
  tick = 0;
  firstFinishTick: number | null = null;

  constructor(opts: RaceOptions) {
    this.trackData = opts.track;
    this.track = new Track(opts.track);
    this.conditions = opts.conditions;
    this.laps = opts.laps;
    this.modifiers = opts.modifiers ?? [];
    this.maxTicks =
      opts.maxTicks ?? Math.ceil((opts.laps * this.track.length) / 10 / CONSTANTS.DT) + 200;
    this.cars = [];
    this.setups = [];
    for (let i = 0; i < opts.cars; i++) {
      const [x, y, heading] = this.gridPosition(i, opts.cars);
      const setup = { ...DEFAULT_SETUP, ...opts.setups?.[i] };
      const k = carConstants(setup);
      this.setups.push(setup);
      this.cars.push({
        id: i, x, y, heading, vx: 0, vy: 0, energy: k.START_ENERGY, damage: 0,
        k, distance: 0, overboostTicks: 0, overboostCooldown: 0,
        surface: this.track.surfaceAt(this.track.project(x, y)),
        lap: 0, nextCheckpoint: 0,
        finished: false, dnf: false, dnfReason: null, finishTime: null,
        checkpointsPassed: 0, lastCheckpointTick: 0,
      });
    }
    for (const m of this.modifiers) m.setup?.(this);
  }

  /** Grip per surface for this tick. */
  currentGrip(): number[] {
    const mu = [...this.conditions.mu];
    for (const m of this.modifiers) m.grip?.(this.tick, mu);
    return mu;
  }

  /** Grip per surface for one car this tick, from the race-wide values. */
  carConditions(cond: Conditions, carId: number): Conditions {
    if (!this.modifiers.some((m) => m.carGrip)) return cond;
    const mu = [...cond.mu];
    for (const m of this.modifiers) m.carGrip?.(this.tick, carId, mu);
    return { ...cond, mu: mu as Conditions["mu"] };
  }

  /** Grid slots behind the start line, two per row, staggered. */
  private gridPosition(i: number, count: number): [number, number, number] {
    const t = this.track;
    const behind = 4 + Math.floor(i / 2) * 8 + (i % 2) * 4;
    let seg = t.n - 1;
    let left = behind;
    while (left > Math.sqrt(t.segLen2[seg]!)) {
      left -= Math.sqrt(t.segLen2[seg]!);
      seg--;
    }
    const len = Math.sqrt(t.segLen2[seg]!);
    const dx = t.segDx[seg]! / len, dy = t.segDy[seg]! / len;
    // Walk backwards from the end of segment `seg`.
    const ex = t.xs[(seg + 1) % t.n]!, ey = t.ys[(seg + 1) % t.n]!;
    const width = t.ws[seg]!;
    const side = count === 1 ? 0 : (i % 2 === 0 ? 1 : -1) * Math.min(4, width / 4);
    const x = ex - dx * left - dy * side;
    const y = ey - dy * left + dx * side;
    return [x, y, Math.atan2(dy, dx)];
  }

  get over(): boolean {
    if (this.tick >= this.maxTicks) return true;
    if (this.firstFinishTick !== null && this.tick >= this.firstFinishTick + CONSTANTS.FINISH_GRACE_TICKS) return true;
    return this.cars.every((c) => c.finished || c.dnf);
  }

  /** Cars still driving. */
  isActive(c: CarState): boolean {
    return !c.finished && !c.dnf;
  }

  disqualify(id: number, reason: DnfReason): void {
    const c = this.cars[id]!;
    if (!this.isActive(c)) return;
    c.dnf = true;
    c.dnfReason = reason;
  }

  /** Advances one tick. `commands[i]` is ignored for cars that are not active. */
  step(commands: (Command | null)[]): void {
    if (this.over) return;
    const active = this.cars.filter((c) => this.isActive(c));
    const before = active.map((c) => [c.x, c.y] as const);
    const cond = { mu: this.currentGrip() as Conditions["mu"] };
    this.coastFinished(cond);

    for (const c of active) {
      const cmd = commands[c.id] ?? { throttle: 0, steer: 0 };
      moveCar(c, cmd, this.track, this.carConditions(cond, c.id));
      applyWalls(c, this.track);
    }
    if (active.length > 1) {
      applyCollisions(active);
      for (const c of active) applyWalls(c, this.track);
    }

    const cpCount = this.trackData.checkpoints.length;
    active.forEach((c, k) => {
      const [x0, y0] = before[k]!;
      const f = this.track.crossCheckpoint(c.nextCheckpoint, x0, y0, c.x, c.y);
      if (f >= 0) {
        c.checkpointsPassed++;
        c.lastCheckpointTick = this.tick + 1;
        if (c.nextCheckpoint === 0) {
          c.lap++;
          if (c.lap > this.laps) {
            c.finished = true;
            c.lap = this.laps;
            c.finishTime = (this.tick + f) * CONSTANTS.DT;
            if (this.firstFinishTick === null) this.firstFinishTick = this.tick + 1;
          }
        }
        c.nextCheckpoint = (c.nextCheckpoint + 1) % cpCount;
      }
      c.surface = this.track.surfaceAt(this.track.project(c.x, c.y));
      if (c.damage >= 1) this.disqualify(c.id, "wrecked");
      if (!c.finished && this.tick + 1 - c.lastCheckpointTick > CONSTANTS.STALL_TICKS) {
        this.disqualify(c.id, "stalled");
      }
    });

    this.tick++;
  }

  /**
   * Finished cars are driven by the engine: they follow the track and slow down to a stop.
   * They are ghosts: no collisions, and they no longer count for anything.
   */
  coastFinished(cond: Conditions = { mu: this.currentGrip() as Conditions["mu"] }): void {
    const t = this.track;
    for (const c of this.cars) {
      if (!c.finished) continue;
      const p = t.project(c.x, c.y);
      const target = (p.seg + 6) % t.n;
      let diff = Math.atan2(t.ys[target]! - c.y, t.xs[target]! - c.x) - c.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      const speed = Math.hypot(c.vx, c.vy);
      moveCar(c, { throttle: speed > 2 ? -0.3 : 0, steer: Math.max(-1, Math.min(1, diff * 2)) }, t, cond);
      applyWalls(c, t);
      c.surface = t.surfaceAt(t.project(c.x, c.y));
    }
  }

  initMessage(you: number): object {
    const extra = Object.assign({}, ...this.modifiers.map((m) => m.initFields?.() ?? {}));
    return {
      ...extra,
      type: "init",
      version: 1,
      you,
      laps: this.laps,
      dt: CONSTANTS.DT,
      maxTicks: this.maxTicks,
      track: this.trackData,
      // This car's constants, after its setup. Every car's setup is public.
      constants: this.cars[you]!.k,
      setup: this.setups[you],
      setups: this.setups,
    };
  }

  tickMessage(): object {
    const extra = Object.assign({}, ...this.modifiers.map((m) => m.tickFields?.(this.tick) ?? {}));
    return {
      ...extra,
      type: "tick",
      tick: this.tick,
      cars: this.cars.map((c) => ({
        id: c.id, x: c.x, y: c.y, heading: c.heading, vx: c.vx, vy: c.vy,
        energy: c.energy, damage: c.damage,
        surface: c.surface, lap: c.lap, nextCheckpoint: c.nextCheckpoint,
        finished: c.finished, dnf: c.dnf,
        boostActive: (c.overboostTicks ?? 0) > 0, distance: c.distance ?? 0,
      })),
    };
  }

  results(): CarResult[] {
    const sorted = [...this.cars].sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) return a.finishTime! - b.finishTime!;
      if (a.checkpointsPassed !== b.checkpointsPassed) return b.checkpointsPassed - a.checkpointsPassed;
      if (a.lastCheckpointTick !== b.lastCheckpointTick) return a.lastCheckpointTick - b.lastCheckpointTick;
      return a.id - b.id;
    });
    return sorted.map((c, i) => ({
      id: c.id,
      position: i + 1,
      status: c.finished ? "finished" : c.dnf ? c.dnfReason! : "unfinished",
      finishTime: c.finishTime,
      checkpointsPassed: c.checkpointsPassed,
    }));
  }
}
