// Lap and sector times, a speed trace and stats per car, worked out once per replay.
// Colours follow motor racing timing screens: purple is the fastest in the race, green a car's own best.

const F = { X: 0, Y: 1, SPEED: 3, CP: 4, STATE: 5, SURFACE: 8, BOOST: 9 };
const SECTORS = 3;

/** Distance along the centre line (metres from the start line) of each track point. */
function arcLengths(points) {
  const s = [0];
  for (let i = 1; i < points.length; i++) {
    s.push(s[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const last = points[points.length - 1], first = points[0];
  return { s, length: s[s.length - 1] + Math.hypot(first[0] - last[0], first[1] - last[1]) };
}

/** For each frame, how far along the lap the car is, searching near where it was last frame. */
function progressOf(frames, id, points, s, length) {
  const n = points.length;
  const out = new Float64Array(frames.length);
  let i = -1;
  for (let k = 0; k < frames.length; k++) {
    const [x, y] = frames[k][id];
    let best = Infinity, bi = 0;
    const look = i < 0 ? n : 40;
    for (let d = -look; d <= look; d++) {
      const j = i < 0 ? d + look : (((i + d) % n) + n) % n;
      if (j < 0 || j >= n) continue;
      const q = (points[j][0] - x) ** 2 + (points[j][1] - y) ** 2;
      if (q < best) { best = q; bi = j; }
    }
    i = bi;
    out[k] = s[i] / length;
  }
  return out;
}

export function computeTelemetry(replay) {
  const { frames, dt, laps } = replay;
  const points = replay.track.points;
  const cps = replay.track.checkpoints.length;
  const { s, length } = arcLengths(points);
  const bounds = [0, ...Array.from({ length: SECTORS - 1 }, (_, k) => Math.round(((k + 1) * cps) / SECTORS)), cps];

  const cars = replay.cars.map((car) => {
    const id = car.id;
    // First frame at which the car had passed `count` checkpoints.
    const cpFrame = [0];
    let top = 0, boost = 0, off = 0, racing = 0;
    for (let k = 1; k < frames.length; k++) {
      const a = frames[k - 1][id], b = frames[k][id];
      if (b[F.CP] > a[F.CP]) cpFrame[b[F.CP]] = k;
      if (a[F.STATE] !== 0) continue;
      racing++;
      top = Math.max(top, b[F.SPEED]);
      if (b[F.BOOST] === 1) boost++;
      if (b[F.SURFACE] === 2) off++; // grass; gravel is part of the track
    }
    const progress = progressOf(frames, id, points, s, length);
    const lapList = [];
    for (let lap = 1; lap <= laps; lap++) {
      const c0 = (lap - 1) * cps + 1;
      const start = cpFrame[c0];
      if (start === undefined) break;
      const end = cpFrame[c0 + cps];
      const sectors = [], sectorEnds = [];
      for (let k = 0; k < SECTORS; k++) {
        const a = cpFrame[c0 + bounds[k]], b = cpFrame[c0 + bounds[k + 1]];
        sectors.push(a !== undefined && b !== undefined ? (b - a) * dt : null);
        sectorEnds.push(b ?? null);
      }
      lapList.push({ lap, start, end: end ?? null, time: end !== undefined ? (end - start) * dt : null, sectors, sectorEnds });
    }
    return { id, cpFrame, progress, laps: lapList, top, boostShare: racing ? boost / racing : 0, offSeconds: off * dt };
  });

  // Fastest lap and sectors in the race (purple), and each car's own bests (green).
  const fastest = { lap: Infinity, sectors: Array(SECTORS).fill(Infinity) };
  for (const c of cars) {
    c.best = { lap: Infinity, sectors: Array(SECTORS).fill(Infinity) };
    for (const l of c.laps) {
      if (l.time !== null) c.best.lap = Math.min(c.best.lap, l.time);
      l.sectors.forEach((t, k) => { if (t !== null) c.best.sectors[k] = Math.min(c.best.sectors[k], t); });
    }
    fastest.lap = Math.min(fastest.lap, c.best.lap);
    c.best.sectors.forEach((t, k) => { fastest.sectors[k] = Math.min(fastest.sectors[k], t); });
  }
  const fastestLapCar = cars.find((c) => c.best.lap === fastest.lap && fastest.lap < Infinity)?.id ?? null;
  return { cars, fastest, fastestLapCar, length, sectors: SECTORS, dt };
}

const cls = (t, own, all) => (t === null ? "" : t <= all + 1e-9 ? "purple" : t <= own + 1e-9 ? "green" : "");
const fmt = (t) => (t === null ? "—" : t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}` : t.toFixed(2));

/** The lap table for one car, up to this frame. Times show once the car has done that part. */
export function lapTable(tele, id, frame) {
  const c = tele.cars[id];
  const rows = c.laps.filter((l) => l.start <= frame).map((l) => {
    const sectors = l.sectors.map((t, k) => {
      const done = l.sectorEnds[k] !== null && l.sectorEnds[k] <= frame;
      return `<td class="num ${done ? cls(t, c.best.sectors[k], tele.fastest.sectors[k]) : ""}">${done ? fmt(t) : "…"}</td>`;
    }).join("");
    const done = l.end !== null && l.end <= frame;
    return `<tr><td>T${l.lap}</td>${sectors}<td class="num lap ${done ? cls(l.time, c.best.lap, tele.fastest.lap) : ""}">${done ? fmt(l.time) : "…"}</td></tr>`;
  });
  if (!rows.length) return `<p class="muted tele-empty">Start çizgisini geçince turlar burada.</p>`;
  const head = Array.from({ length: tele.sectors }, (_, k) => `<th class="num">S${k + 1}</th>`).join("");
  return `<table class="laps-table"><thead><tr><th></th>${head}<th class="num">Tur</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

export function statsLine(tele, id) {
  const c = tele.cars[id];
  return `<div class="tele-stats">
    <span><b>${Math.round(c.top * 3.6)}</b> km/sa en yüksek</span>
    <span><b>${Math.round(c.boostShare * 100)}</b>% boost</span>
    <span><b>${c.offSeconds.toFixed(1)}</b> sn pist dışı</span></div>`;
}

/**
 * Speed along the lap: the current lap in the car's colour, its best finished lap in grey,
 * and an optional ghost lap. x is the distance along the lap, y the speed.
 */
export function drawSpeedChart(canvas, tele, replay, id, frame, color, ghost) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const c = tele.cars[id];
  const frames = replay.frames;
  const pad = { l: 26, r: 6, t: 6, b: 14 };
  const vmax = Math.max(60 / 3.6, ...tele.cars.map((x) => x.top)) * 3.6 * 1.1; // km/h
  const X = (p) => pad.l + p * (w - pad.l - pad.r);
  const Y = (v) => h - pad.b - (v / vmax) * (h - pad.t - pad.b);
  // Grid: speed lines every 50 km/h, sector boundaries.
  g.strokeStyle = "rgba(255,255,255,0.08)";
  g.fillStyle = "rgba(255,255,255,0.4)";
  g.font = "10px ui-monospace, Menlo, monospace";
  g.lineWidth = 1;
  const step = vmax > 160 ? 50 : 25;
  for (let v = step; v < vmax; v += step) {
    g.beginPath(); g.moveTo(pad.l, Y(v)); g.lineTo(w - pad.r, Y(v)); g.stroke();
    g.fillText(String(v), 2, Y(v) + 3);
  }
  for (let k = 1; k < tele.sectors; k++) {
    const x = X(k / tele.sectors);
    g.beginPath(); g.moveTo(x, pad.t); g.lineTo(x, h - pad.b); g.stroke();
  }
  g.fillText("S1", X(0) + 3, h - 3); g.fillText("S2", X(1 / 3) + 3, h - 3); g.fillText("S3", X(2 / 3) + 3, h - 3);

  const trace = (frameFrom, frameTo, prog, fr, carId) => {
    g.beginPath();
    let last = null;
    for (let k = frameFrom; k <= frameTo; k++) {
      const p = prog[k];
      if (last !== null && p < last - 0.5) break; // wrapped into the next lap
      const v = fr[k][carId][F.SPEED] * 3.6;
      if (last === null) g.moveTo(X(p), Y(v)); else g.lineTo(X(p), Y(v));
      last = p;
    }
    g.stroke();
  };
  const current = [...c.laps].reverse().find((l) => l.start <= frame);
  // Best finished lap before now.
  const best = c.laps.filter((l) => l.end !== null && l.end <= frame).sort((a, b) => a.time - b.time)[0];
  if (best) {
    g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 1.2;
    trace(best.start, best.end, c.progress, frames, id);
  }
  if (ghost) {
    g.strokeStyle = "rgba(170,200,255,0.75)"; g.lineWidth = 1.2; g.setLineDash([4, 3]);
    trace(ghost.start, ghost.end, ghost.progress, ghost.frames, ghost.id);
    g.setLineDash([]);
  }
  if (current) {
    g.strokeStyle = color; g.lineWidth = 2;
    trace(current.start, Math.min(frame, current.end ?? frame), c.progress, frames, id);
    const v = frames[frame][id][F.SPEED] * 3.6;
    g.fillStyle = color;
    g.beginPath(); g.arc(X(c.progress[frame]), Y(v), 3.5, 0, Math.PI * 2); g.fill();
  }
}

// ---------- speed trace on the track ----------

const BUCKETS = 12;

/** Blue (slow) to red (fast), through yellow. */
export function speedColor(f) {
  const h = 230 - 230 * Math.max(0, Math.min(1, f));
  return `hsl(${h.toFixed(0)}, 90%, 55%)`;
}

/**
 * The car's path up to `frame`, split into Path2D buckets by speed, so the whole trace draws
 * in a few calls. Cached per car and rebuilt only when the frame moves on.
 */
export function speedPaths(tele, replay, id, frame) {
  const c = tele.cars[id];
  c.trace ??= { upTo: -1, paths: [], vmin: 0, vmax: 1 };
  const tr = c.trace;
  if (tr.upTo !== frame) {
    const frames = replay.frames;
    if (tr.upTo < 0) {
      // Colour range: the race's speeds after the start line, ignoring the slowest 5%.
      const v = [];
      for (const f of frames) if (f[id][5] === 0 && f[id][4] >= 1) v.push(f[id][3]);
      v.sort((a, b) => a - b);
      tr.vmin = v.length ? v[Math.floor(v.length * 0.05)] : 0;
      tr.vmax = Math.max(tr.vmin + 1, v.at(-1) ?? 1);
    }
    tr.paths = Array.from({ length: BUCKETS }, () => new Path2D());
    for (let k = 1; k <= frame && k < frames.length; k++) {
      const a = frames[k - 1][id], b = frames[k][id];
      if (a[5] !== 0) continue;
      const q = Math.max(0, Math.min(BUCKETS - 1, Math.floor(((b[3] - tr.vmin) / (tr.vmax - tr.vmin)) * BUCKETS)));
      tr.paths[q].moveTo(a[0], a[1]);
      tr.paths[q].lineTo(b[0], b[1]);
    }
    tr.upTo = frame;
  }
  return tr;
}

/** Draws the speed trace. World transform set. */
export function drawSpeedTrace(ctx, tr, px) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(0.8, 3.5 * px);
  tr.paths.forEach((p, q) => {
    ctx.strokeStyle = speedColor((q + 0.5) / tr.paths.length);
    ctx.stroke(p);
  });
  ctx.restore();
}
