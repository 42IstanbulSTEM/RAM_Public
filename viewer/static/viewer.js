// Race Against Machine replay viewer. Plain JavaScript, no build step.

import { drawScreen, drawWorld, hasDraws, indexDraws } from "./debugdraw.js";
import { computeTelemetry, drawSpeedChart, drawSpeedTrace, lapTable, speedColor, speedPaths, statsLine } from "./telemetry.js";
import { describe, drawGhost, gapToGhost, ghostAt, ghostCarId, sameTrack } from "./ghost.js";
import { computeEvents, feedHtml, marksHtml, recentEvents } from "./events.js";
import { THEMES, buildScenery, drawBarriers, drawDecor, drawGrid, drawGround, drawTrackWear, drawVerge, drawVignette, fillSurface } from "./scenery.js";

const COLORS = [
  "#ff3b30", "#0a84ff", "#ffd60a", "#30d158", "#bf5af2", "#ff9f0a",
  "#64d2ff", "#ff6fb5", "#f2f2f7", "#a2845e", "#5e5ce6", "#00c7be",
];
const GRASS = "#24401f";
const ASPHALT = "#3a3e45";
const GRAVEL = "#b39467";
const CAR_LENGTH = 4.6;
const CAR_WIDTH = 2.0;
const MIN_CAR_PX = 16;
const TRAIL_FRAMES = 60;
const FOLLOW_SCALE = 5;
const CLOSE_SCALE = 14;
const KERB_RED = "#d8312b";
const KERB_WHITE = "#f2f2f2";
const SPARK_FRAMES = 14;
const DUST_FRAMES = 24;
const SURFACE_NAMES = ["asfalt", "çakıl", "çim", "bordür"];
const TYRE_COLORS = { soft: "#e8403a", medium: "#f2c230", hard: "#f4f4f4", wet: "#2f86e8" };
const TYRE_NAMES = { soft: "yumuşak", medium: "orta", hard: "sert", wet: "yağmur" };
const BODY_NAMES = { light: "hafif", standard: "standart", reinforced: "güçlendirilmiş" };
const STATUS_NAMES = { timeout: "SÜRE AŞIMI", invalid: "GEÇERSİZ", crashed: "ÇÖKTÜ", stalled: "TAKILDI", wrecked: "HURDA", unfinished: "BİTİREMEDİ" };
/** Colour from the car's car.json, or one picked by its id. */
const carColor = (id) => replay?.cars[id]?.look?.color ?? COLORS[id % COLORS.length];
const statusName = (s) => STATUS_NAMES[s] ?? String(s).toUpperCase();

// Frame fields (see runner/src/replay.ts).
const F = { X: 0, Y: 1, HEADING: 2, SPEED: 3, CP: 4, STATE: 5, ENERGY: 6, DAMAGE: 7, SURFACE: 8, BOOST: 9 };
const field = (frame, k) => frame[k] ?? 0;

/** Repeatable pseudo-random number in [0, 1) for effects, so scrubbing looks the same. */
const rand = (a, b) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const $ = (id) => document.getElementById(id);
const canvas = $("canvas");
const ctx = canvas.getContext("2d");

let replay = null;
let geo = null;
let scenery = null;
// Background around the track, chosen in the top bar and remembered in this browser.
const storedTheme = (() => { try { return localStorage.getItem("ram-theme"); } catch { return null; } })();
let theme = new URLSearchParams(location.search).get("bg") ?? storedTheme ?? "grass";
if (!(theme in THEMES)) theme = "grass";
let t = 0;
let playing = false;
let speed = 1;
let follow = null;
const cam = { x: 0, y: 0, scale: 1, rot: 0 };
// Rotating camera (R): while following, the view turns so the car points up.
let rotateCam = (() => { try { return localStorage.getItem("ram-rotate") === "on"; } catch { return false; } })();
let lastFrameShown = -1;
let resultsClosed = false;
let replayList = [];
let currentName = null;
/** Another race on the same track, shown as a see-through car: { name, replay, tele }. */
let ghost = null;
// Speed trace: the followed car's path coloured by speed (H).
let showTrace = false;
// Bots' debug drawings (stderr lines starting with "@"): on unless turned off with D.
let showDraws = (() => { try { return localStorage.getItem("ram-draws") !== "off"; } catch { return true; } })();

// ---------- loading ----------

async function loadList(pick) {
  try {
    const res = await fetch("api/replays");
    const { first: newest, replays } = await res.json();
    replayList = replays;
    // ?replay=name.json opens that replay (the garage links here after a race).
    const asked = pick ?? new URLSearchParams(location.search).get("replay");
    const first = asked && replays.some((r) => r.name === asked) ? asked : newest;
    const sel = $("replay-select");
    sel.innerHTML = "";
    for (const r of replays) {
      const opt = document.createElement("option");
      opt.value = r.name;
      opt.textContent = describe(r.name).label;
      sel.append(opt);
    }
    if (first) {
      sel.value = first;
      await loadByName(first);
    } else {
      $("drop-hint").textContent = "Henüz replay yok. Çalıştır: npm run race starters/python";
      $("stage").classList.add("drop");
    }
  } catch {
    // Opened without the server (file://): drag and drop still works.
    $("replay-select").style.display = "none";
    $("stage").classList.add("drop");
  }
}

async function loadByName(name) {
  const res = await fetch(`api/replay?name=${encodeURIComponent(name)}`);
  if (!res.ok) return alert(`Could not load ${name}`);
  load(await res.json());
  currentName = name;
  // Ghost: the newest other race on the same track, if there is one.
  const others = sameTrack(replayList, replay.seed, name);
  const sel = $("ghost-select");
  sel.hidden = others.length === 0;
  sel.innerHTML = `<option value="">Hayalet: yok</option>` +
    others.map((r) => `<option value="${escapeHtml(r.name)}">Hayalet: ${escapeHtml(describe(r.name).time)}</option>`).join("");
  sel.value = others[0]?.name ?? "";
  await setGhost(sel.value);
}

async function setGhost(name) {
  ghost = null;
  lastFrameShown = -1;
  if (!name) return;
  const res = await fetch(`api/replay?name=${encodeURIComponent(name)}`);
  if (!res.ok) return;
  const g = await res.json();
  if (g.seed !== replay?.seed || !g.cars?.length) return;
  ghost = { name, replay: g, tele: computeTelemetry(g) };
}

/** The car the ghost is compared with: the followed one, else car 0 (your bot in editor races). */
const mainCar = () => follow ?? 0;
const ghostId = () => ghostCarId(ghost.replay, replay.cars[mainCar()].name);

function load(r) {
  if (r.version !== 1 || !r.frames || !r.track) return alert("Bu bir Race Against Machine replay dosyası değil.");
  replay = r;
  ghost = null;
  currentName = null;
  $("ghost-select").hidden = true;
  geo = buildGeometry(r.track, r.constants?.KERB_WIDTH ?? 2);
  scenery = buildScenery(r, geo);
  t = 0;
  playing = false;
  follow = null;
  lastFrameShown = -1;
  $("stage").classList.remove("drop");
  $("scrub").max = String(r.frames.length - 1);
  $("race-info").textContent = r.preview
    ? `pist ${r.seed} · önizleme, henüz yarış yok`
    : `pist ${r.seed} · ${r.laps} tur · ${r.cars.length} araba`;
  // Per-car logs, in tick order.
  replay.logsByCar = r.cars.map(() => []);
  for (const [tick, id, text] of r.logs) replay.logsByCar[id]?.push([tick, text]);
  replay.finishTimes = new Map(r.results.map((x) => [x.id, x]));
  replay.drawIndex = indexDraws(r);
  replay.tele = r.cars.length ? computeTelemetry(r) : null;
  const km = replay.tele ? ` · ${(replay.tele.length / 1000).toFixed(2)} km` : "";
  if (!r.preview) $("race-info").textContent = `pist ${r.seed}${km} · ${r.laps} tur · ${r.cars.length} araba`;
  $("draws-btn").hidden = !hasDraws(replay.drawIndex);
  precomputeEffects(r);
  replay.events = r.cars.length ? computeEvents(r, replay.tele, (f) => standings(f).map((x) => x.id), statusName) : [];
  $("marks").innerHTML = marksHtml(replay.events, r.frames.length);
  fit();
  setPlaying(true);
}

// ---------- track geometry ----------

function buildGeometry(track, kerbWidth) {
  const pts = track.points;
  const n = pts.length;
  const verge = track.verge;
  const left = [], right = [], vLeft = [], vRight = [], normals = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n], p = pts[i];
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const len = Math.hypot(tx, ty);
    const nx = -ty / len, ny = tx / len;
    normals.push([nx, ny]);
    const h = p[2] / 2;
    left.push([p[0] + nx * h, p[1] + ny * h]);
    right.push([p[0] - nx * h, p[1] - ny * h]);
    vLeft.push([p[0] + nx * (h + verge), p[1] + ny * (h + verge)]);
    vRight.push([p[0] - nx * (h + verge), p[1] - ny * (h + verge)]);
    for (const q of [vLeft[i], vRight[i]]) {
      minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]);
      minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]);
    }
  }
  const ring = (path, ps) => {
    path.moveTo(ps[0][0], ps[0][1]);
    for (let i = 1; i < ps.length; i++) path.lineTo(ps[i][0], ps[i][1]);
    path.closePath();
  };
  const vergeBand = new Path2D();
  ring(vergeBand, vLeft);
  ring(vergeBand, vRight);
  const trackBand = new Path2D();
  ring(trackBand, left);
  ring(trackBand, right);
  const edgeL = new Path2D(); ring(edgeL, left);
  const edgeR = new Path2D(); ring(edgeR, right);
  const wallL = new Path2D(); ring(wallL, vLeft);
  const wallR = new Path2D(); ring(wallR, vRight);

  // Gravel: one polygon per run of gravel segments.
  const gravel = new Path2D();
  for (let i = 0; i < n; i++) {
    if (pts[i][3] !== 1 || pts[(i - 1 + n) % n][3] === 1) continue;
    let j = i;
    while (pts[j % n][3] === 1 && j - i < n) j++;
    const idx = [];
    for (let k = i; k <= j; k++) idx.push(k % n);
    gravel.moveTo(left[idx[0]][0], left[idx[0]][1]);
    for (const k of idx) gravel.lineTo(left[k][0], left[k][1]);
    for (const k of idx.reverse()) gravel.lineTo(right[k][0], right[k][1]);
    gravel.closePath();
  }

  // Kerbs: red and white blocks, one per segment, just outside the track edge.
  const kerbRed = new Path2D(), kerbWhite = new Path2D();
  for (let i = 0; i < n; i++) {
    const k = pts[i][4];
    if (!k) continue;
    const side = k === 1 ? 1 : -1;
    const j = (i + 1) % n;
    const corner = (idx, off) => {
      const p = pts[idx], [nx, ny] = normals[idx];
      return [p[0] + nx * off * side, p[1] + ny * off * side];
    };
    const a = corner(i, pts[i][2] / 2), b = corner(j, pts[j][2] / 2);
    const c = corner(j, pts[j][2] / 2 + kerbWidth), d = corner(i, pts[i][2] / 2 + kerbWidth);
    const path = i % 2 ? kerbRed : kerbWhite;
    path.moveTo(a[0], a[1]);
    path.lineTo(b[0], b[1]);
    path.lineTo(c[0], c[1]);
    path.lineTo(d[0], d[1]);
    path.closePath();
  }

  const checkpoints = track.checkpoints.map((i) => [vLeft[i], vRight[i]]);
  return {
    vergeBand, trackBand, gravel, kerbRed, kerbWhite, edgeL, edgeR, wallL, wallR, checkpoints, left, right,
    bounds: { minX, minY, maxX, maxY },
    cpCount: track.checkpoints.length,
    cpPoints: track.checkpoints.map((i) => pts[i]),
  };
}

// ---------- effects, worked out once per replay ----------

function precomputeEffects(r) {
  const skids = []; // [frame, x1, y1, x2, y2]
  const sparks = []; // [frame, x, y, strength]
  const puffs = []; // [frame, x, y, kind]  kind: 1 gravel, 2 grass, 9 smoke
  const cpFrame = r.cars.map(() => [0]);
  for (let k = 1; k < r.frames.length; k++) {
    for (const car of r.cars) {
      const a = r.frames[k - 1][car.id], b = r.frames[k][car.id];
      if (b[F.CP] > a[F.CP]) cpFrame[car.id][b[F.CP]] = k;
      if (field(a, F.STATE) !== 0) continue;
      const dx = b[F.X] - a[F.X], dy = b[F.Y] - a[F.Y];
      const speed = b[F.SPEED];
      // Sliding (moving sideways) or braking at the limit leaves marks.
      let slip = Math.atan2(dy, dx) - b[F.HEADING];
      slip = Math.atan2(Math.sin(slip), Math.cos(slip));
      const hardBrake = a[F.SPEED] - speed > 0.45;
      if (speed > 5 && (Math.abs(slip) > 0.12 || hardBrake)) {
        for (const side of [-0.8, 0.8]) {
          const off = (frame) => {
            const h = frame[F.HEADING];
            return [frame[F.X] - Math.cos(h) * 1.4 - Math.sin(h) * side, frame[F.Y] - Math.sin(h) * 1.4 + Math.cos(h) * side];
          };
          const [x1, y1] = off(a), [x2, y2] = off(b);
          skids.push([k, x1, y1, x2, y2]);
        }
      }
      const hit = field(b, F.DAMAGE) - field(a, F.DAMAGE);
      if (hit > 0.004) sparks.push([k, b[F.X], b[F.Y], hit]);
      const surface = field(b, F.SURFACE);
      if ((surface === 1 || surface === 2) && speed > 8 && k % 2 === 0) puffs.push([k, a[F.X], a[F.Y], surface]);
      if (field(b, F.DAMAGE) > 0.5 && k % 3 === 0) puffs.push([k, a[F.X], a[F.Y], 9]);
    }
  }
  r.effects = { skids, sparks, puffs, cpFrame };
}

/** Index of the first entry with frame > `frame` (entries are sorted by frame). */
function upTo(list, frame) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function drawEffectsBelow(frame, px) {
  const { skids, puffs } = replay.effects;
  // Skid marks stay for the whole race.
  ctx.strokeStyle = "rgba(10,10,10,0.35)";
  ctx.lineWidth = Math.max(0.35, 1 * px);
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let i = 0, end = upTo(skids, frame); i < end; i++) {
    const s = skids[i];
    ctx.moveTo(s[1], s[2]);
    ctx.lineTo(s[3], s[4]);
  }
  ctx.stroke();
  // Dust and smoke: grow and fade.
  for (let i = upTo(puffs, t - DUST_FRAMES), end = upTo(puffs, t); i < end; i++) {
    const [f0, x, y, kind] = puffs[i];
    const age = (t - f0) / DUST_FRAMES;
    const r = 1 + age * (kind === 9 ? 5 : 4);
    const alpha = (1 - age) * (kind === 9 ? 0.35 : 0.3);
    const color = kind === 1 ? "200,170,120" : kind === 2 ? "120,100,60" : "60,60,60";
    const drift = rand(f0, i) * 2 - 1;
    ctx.fillStyle = `rgba(${color},${alpha})`;
    ctx.beginPath();
    ctx.arc(x + drift * age * 3, y + (rand(i, f0) * 2 - 1) * age * 3, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSparks(px) {
  const { sparks } = replay.effects;
  for (let i = upTo(sparks, t - SPARK_FRAMES), end = upTo(sparks, t); i < end; i++) {
    const [f0, x, y, strength] = sparks[i];
    const age = (t - f0) / SPARK_FRAMES;
    const count = Math.min(24, 6 + Math.round(strength * 200));
    ctx.lineWidth = Math.max(0.3, 1.5 * px);
    for (let j = 0; j < count; j++) {
      const ang = rand(i, j) * Math.PI * 2;
      const dist = (4 + rand(j, i) * 10) * age;
      const sx = x + Math.cos(ang) * dist, sy = y + Math.sin(ang) * dist;
      ctx.strokeStyle = `rgba(255,${180 + Math.round(rand(j, j + i) * 75)},80,${1 - age})`;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - Math.cos(ang) * 1.2, sy - Math.sin(ang) * 1.2);
      ctx.stroke();
    }
  }
}

function drawMinimap() {
  const [w, h] = viewSize();
  const b = geo.bounds;
  const fitScale = Math.min(w / (b.maxX - b.minX + 60), h / (b.maxY - b.minY + 60));
  if (cam.scale < fitScale * 1.6) return; // the whole track is already on screen
  const size = 170, pad = 12;
  const s = (size - 16) / Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const ox = pad + 8, oy = h - pad - 8;
  const mx = (x) => ox + (x - b.minX) * s;
  const my = (y) => oy - (y - b.minY) * s;
  ctx.fillStyle = "rgba(14,17,22,0.8)";
  ctx.fillRect(pad, h - pad - size, size, size);
  ctx.strokeStyle = "#8b96a5";
  ctx.lineWidth = 2;
  ctx.beginPath();
  replay.track.points.forEach((p, i) => (i ? ctx.lineTo(mx(p[0]), my(p[1])) : ctx.moveTo(mx(p[0]), my(p[1]))));
  ctx.closePath();
  ctx.stroke();
  for (const car of replay.cars) {
    const c = carAt(car.id, t);
    if (c.state === 2) continue;
    ctx.fillStyle = carColor(car.id);
    ctx.beginPath();
    ctx.arc(mx(c.x), my(c.y), car.id === follow ? 4.5 : 3, 0, Math.PI * 2);
    ctx.fill();
  }
  if (ghost && replay.cars.length) {
    const g = ghostAt(ghost.replay, ghostId(), t);
    if (g) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mx(g.x), my(g.y), 4, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  // What the main view shows (turned with the camera).
  ctx.strokeStyle = "rgba(255,255,255,0.6)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  [[0, 0], [w, 0], [w, h], [0, h]].forEach(([a, b], i) => {
    const [x, y] = toWorld(a, b);
    if (i) ctx.lineTo(mx(x), my(y)); else ctx.moveTo(mx(x), my(y));
  });
  ctx.closePath();
  ctx.stroke();
}

// ---------- camera ----------

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const rect = $("stage").getBoundingClientRect();
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
}

function viewSize() {
  const dpr = window.devicePixelRatio || 1;
  return [canvas.width / dpr, canvas.height / dpr];
}

function fit() {
  if (!geo) return;
  follow = null;
  const [w, h] = viewSize();
  const b = geo.bounds;
  cam.x = (b.minX + b.maxX) / 2;
  cam.y = (b.minY + b.maxY) / 2;
  cam.scale = Math.min(w / (b.maxX - b.minX + 60), h / (b.maxY - b.minY + 60));
  lastFrameShown = -1;
}

function toScreen(x, y) {
  const [w, h] = viewSize();
  const dx = x - cam.x, dy = y - cam.y, c = Math.cos(cam.rot), s = Math.sin(cam.rot);
  return [(dx * c - dy * s) * cam.scale + w / 2, h / 2 - (dx * s + dy * c) * cam.scale];
}

function toWorld(sx, sy) {
  const [w, h] = viewSize();
  const rx = (sx - w / 2) / cam.scale, ry = (h / 2 - sy) / cam.scale, c = Math.cos(cam.rot), s = Math.sin(cam.rot);
  return [rx * c + ry * s + cam.x, -rx * s + ry * c + cam.y];
}

// ---------- cars ----------

function carAt(id, time) {
  const frames = replay.frames;
  const i = Math.min(Math.floor(time), frames.length - 1);
  const j = Math.min(i + 1, frames.length - 1);
  const f = time - i;
  const a = frames[i][id], b = frames[j][id];
  let dh = b[2] - a[2];
  if (dh > Math.PI) dh -= 2 * Math.PI;
  if (dh < -Math.PI) dh += 2 * Math.PI;
  return {
    x: a[0] + (b[0] - a[0]) * f,
    y: a[1] + (b[1] - a[1]) * f,
    heading: a[2] + dh * f,
    speed: a[3] + (b[3] - a[3]) * f,
    cp: a[F.CP],
    state: a[F.STATE],
    energy: field(a, F.ENERGY),
    damage: field(a, F.DAMAGE),
    surface: field(a, F.SURFACE),
    boosting: field(b, F.BOOST) === 1,
  };
}

function standings(frameIndex) {
  const frame = replay.frames[frameIndex];
  const rows = replay.cars.map((car) => {
    const [x, y, , speed, cp, state] = frame[car.id];
    const next = geo.cpPoints[cp % geo.cpCount];
    const dist = Math.hypot(next[0] - x, next[1] - y);
    return { id: car.id, name: car.name, speed, cp, state, dist };
  });
  rows.sort((a, b) => {
    const rank = (r) => (r.state === 1 ? 0 : r.state === 0 ? 1 : 2);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (a.state === 1) return replay.finishTimes.get(a.id).finishTime - replay.finishTimes.get(b.id).finishTime;
    if (a.cp !== b.cp) return b.cp - a.cp;
    return a.dist - b.dist;
  });
  return rows;
}

// ---------- drawing ----------

function draw() {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = GRASS;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!replay) return;

  let wantRot = 0;
  if (follow !== null) {
    const c = carAt(follow, t);
    cam.x = c.x;
    cam.y = c.y;
    if (rotateCam) {
      wantRot = Math.PI / 2 - c.heading;
      // Look ahead: the car sits lower on the screen, showing more of the road in front.
      const ahead = (viewSize()[1] * 0.14) / cam.scale;
      cam.x += Math.cos(c.heading) * ahead;
      cam.y += Math.sin(c.heading) * ahead;
    }
  }
  // Turn smoothly towards the wanted angle, the short way round.
  const dr = Math.atan2(Math.sin(wantRot - cam.rot), Math.cos(wantRot - cam.rot));
  cam.rot = Math.abs(dr) < 1e-3 ? wantRot : cam.rot + dr * 0.18;
  const [w, h] = viewSize();
  const s = cam.scale;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(w / 2, h / 2);
  ctx.scale(s, -s);
  ctx.rotate(cam.rot);
  ctx.translate(-cam.x, -cam.y);
  const px = 1 / s; // one screen pixel in meters

  // The ground under the whole screen: the box around its four (possibly turned) corners.
  const corners = [[0, 0], [w, 0], [w, h], [0, h]].map(([a, b]) => toWorld(a, b));
  const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
  drawGround(ctx, scenery, theme, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], s);
  drawVerge(ctx, scenery, theme, s, geo);
  fillSurface(ctx, scenery, s, geo.trackBand, "asphalt", ASPHALT, "evenodd");
  drawTrackWear(ctx, scenery, geo);
  fillSurface(ctx, scenery, s, geo.gravel, "gravel", GRAVEL);
  ctx.fillStyle = KERB_RED;
  ctx.fill(geo.kerbRed);
  ctx.fillStyle = KERB_WHITE;
  ctx.fill(geo.kerbWhite);

  ctx.lineWidth = Math.max(0.25, 1.2 * px);
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.stroke(geo.edgeL);
  ctx.stroke(geo.edgeR);
  drawBarriers(ctx, geo, px);
  drawDecor(ctx, scenery, theme, s);

  ctx.lineWidth = Math.max(0.2, 1 * px);
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.beginPath();
  for (const [a, b] of geo.checkpoints.slice(1)) {
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.stroke();
  drawStartLine();
  drawGrid(ctx, scenery, px);

  const frameIndex = Math.floor(t);
  drawEffectsBelow(frameIndex, px);
  if (showTrace && replay.tele) drawSpeedTrace(ctx, speedPaths(replay.tele, replay, mainCar(), frameIndex), px);
  const cars = replay.cars.map((car) => ({ ...carAt(car.id, t), id: car.id, name: car.name }));

  // Trails.
  ctx.lineWidth = 2 * px;
  ctx.lineCap = "round";
  for (const car of cars) {
    if (car.state === 2) continue;
    const from = Math.max(0, frameIndex - TRAIL_FRAMES);
    ctx.strokeStyle = carColor(car.id) + "66";
    ctx.beginPath();
    for (let k = from; k <= frameIndex; k++) {
      const p = replay.frames[k][car.id];
      if (k === from) ctx.moveTo(p[0], p[1]);
      else ctx.lineTo(p[0], p[1]);
    }
    ctx.lineTo(car.x, car.y);
    ctx.stroke();
  }

  // Cars: drawn bigger than life when zoomed out, so they stay visible.
  const grow = Math.max(1, MIN_CAR_PX / (CAR_LENGTH * s));
  if (ghost && replay.cars.length) {
    const g = ghostAt(ghost.replay, ghostId(), t);
    if (g) drawGhost(ctx, g, carColor(mainCar()), grow, px);
  }
  const order = [...cars].sort((a, b) => (a.id === follow) - (b.id === follow));
  for (const car of order) drawCar(car, grow);
  drawSparks(px);
  // Debug drawings: the followed car's, or everyone's.
  const drawIds = showDraws ? (follow !== null ? [follow] : replay.cars.map((c) => c.id)) : [];
  drawWorld(ctx, replay.drawIndex, drawIds, frameIndex, px);

  // Labels, in screen space.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  // Followed car first, then race order. Skip labels that would overlap one already drawn.
  const ranked = standings(frameIndex).map((r) => r.id);
  const labelOrder = [...cars].sort(
    (a, b) => (b.id === follow) - (a.id === follow) || ranked.indexOf(a.id) - ranked.indexOf(b.id),
  );
  const placed = [];
  for (const car of labelOrder) {
    if (car.state === 2) continue;
    const [sx, sy] = toScreen(car.x, car.y);
    const label = car.name;
    const tw = ctx.measureText(label).width;
    const lx = sx + 12, ly = sy - 14;
    const box = [lx - 4, ly - 9, lx + tw + 4, ly + 9];
    if (placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) continue;
    placed.push(box);
    ctx.fillStyle = "rgba(14,17,22,0.8)";
    ctx.fillRect(lx - 4, ly - 9, tw + 8, 18);
    ctx.fillStyle = carColor(car.id);
    ctx.fillRect(lx - 4, ly - 9, 3, 18);
    ctx.fillStyle = "#fff";
    ctx.fillText(label, lx + 2, ly);
  }
  // Speech bubbles only for one car (followed, or car 0), or they pile up on each other.
  drawScreen(ctx, replay.drawIndex, drawIds, frameIndex, toScreen, (id) => { const c = carAt(id, t); return toScreen(c.x, c.y); }, mainCar());
  drawVignette(ctx, w, h);
  drawMinimap();
}

function drawStartLine() {
  const [a, b] = geo.checkpoints[0];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const ux = dx / len, uy = dy / len;
  const vx = uy, vy = -ux; // along the track
  const sq = 1.5;
  const cols = Math.ceil(len / sq);
  for (let i = 0; i < cols; i++) {
    for (let r = 0; r < 2; r++) {
      ctx.fillStyle = (i + r) % 2 ? "#111" : "#fff";
      const x = a[0] + ux * i * sq + vx * (r - 1) * sq;
      const y = a[1] + uy * i * sq + vy * (r - 1) * sq;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + ux * sq, y + uy * sq);
      ctx.lineTo(x + ux * sq + vx * sq, y + uy * sq + vy * sq);
      ctx.lineTo(x + vx * sq, y + vy * sq);
      ctx.fill();
    }
  }
}

// ---------- car setup on the car ----------
// What car.json chose shows on the car: tyre colour on the wheels, wing size,
// bumpers on a reinforced body, and the accent pattern.

function drawSetupBelow(setup, l, w) {
  // Wheels stick out a little at the sides, with the compound's colour stripe.
  const wl = 0.8, ww = 0.32;
  for (const [x, y] of [[l / 2 - 1.0, -w / 2 - 0.12], [l / 2 - 1.0, w / 2 + 0.12], [-l / 2 + 0.9, -w / 2 - 0.12], [-l / 2 + 0.9, w / 2 + 0.12]]) {
    ctx.fillStyle = "#111";
    ctx.fillRect(x - wl / 2, y - ww / 2, wl, ww);
    ctx.fillStyle = TYRE_COLORS[setup.tyres] ?? "#888";
    ctx.fillRect(x - wl / 2 + 0.1, y - 0.05, wl - 0.2, 0.1);
  }
}

function drawPattern(look, l, w) {
  ctx.fillStyle = look.accent;
  if (look.pattern === "stripe") ctx.fillRect(-l / 2, -0.22, l, 0.44);
  else if (look.pattern === "split") ctx.fillRect(-l / 2, 0, l, w / 2);
  else if (look.pattern === "chevron") {
    ctx.beginPath();
    ctx.moveTo(-0.9, -w / 2); ctx.lineTo(0.1, 0); ctx.lineTo(-0.9, w / 2);
    ctx.lineTo(-0.4, w / 2); ctx.lineTo(0.6, 0); ctx.lineTo(-0.4, -w / 2);
    ctx.fill();
  }
}

function drawSetupAbove(setup, look, l, w) {
  // Rear wing: deeper and wider with more wing. Front wing on the nose.
  const depth = 0.15 + setup.wing * 0.05, span = w * (0.75 + setup.wing * 0.04);
  ctx.fillStyle = look?.accent ?? "#222";
  ctx.fillRect(-l / 2 - 0.1, -span / 2, depth, span);
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(l / 2 - 0.12, -span / 2 * 0.9, 0.08 + setup.wing * 0.02, span * 0.9);
  if (setup.body === "reinforced") {
    ctx.fillStyle = "#2b2f35";
    ctx.fillRect(l / 2 - 0.05, -w / 2 + 0.1, 0.3, w - 0.2);
    ctx.fillRect(-l / 2 - 0.3, -w / 2 + 0.1, 0.2, w - 0.2);
    ctx.strokeStyle = "#1a1d22";
    ctx.lineWidth = 0.18;
    ctx.strokeRect(-l / 2, -w / 2, l, w);
  }
}

function drawCar(car, grow) {
  const color = carColor(car.id);
  const info = replay.cars[car.id];
  const look = info.look, setup = info.setup;
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.heading);
  ctx.scale(grow, grow);
  ctx.globalAlpha = car.state === 2 ? 0.3 : car.state === 1 ? 0.55 : 1; // out / finished (ghost)
  const l = CAR_LENGTH, w = CAR_WIDTH;
  if (car.boosting && car.state === 0) {
    // Boost flame, flickering.
    const len = 2.2 + Math.sin(t * 2.7 + car.id) * 0.5 + rand(Math.floor(t), car.id) * 0.6;
    const g = ctx.createLinearGradient(-l / 2, 0, -l / 2 - len, 0);
    if (setup?.boost === "overboost") {
      // Overboost: orange turbo flame.
      g.addColorStop(0, "rgba(255,230,120,0.95)");
      g.addColorStop(0.5, "rgba(255,138,31,0.75)");
      g.addColorStop(1, "rgba(255,80,0,0)");
    } else {
      g.addColorStop(0, "rgba(120,220,255,0.95)");
      g.addColorStop(0.5, "rgba(60,120,255,0.7)");
      g.addColorStop(1, "rgba(60,80,255,0)");
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-l / 2, -w / 2 + 0.35);
    ctx.lineTo(-l / 2 - len, 0);
    ctx.lineTo(-l / 2, w / 2 - 0.35);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(-l / 2 + 0.2, -w / 2 - 0.25, l, w);
  if (setup) drawSetupBelow(setup, l, w);
  ctx.fillStyle = color;
  ctx.fillRect(-l / 2, -w / 2, l, w);
  if (look) drawPattern(look, l, w);
  if (setup) drawSetupAbove(setup, look, l, w);
  if (car.damage > 0) {
    ctx.fillStyle = `rgba(20,20,20,${Math.min(0.6, car.damage * 0.7)})`;
    ctx.fillRect(-l / 2, -w / 2, l, w);
  }
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(0.2, -w / 2 + 0.25, 1.0, w - 0.5); // windshield
  ctx.fillStyle = "#fff";
  ctx.fillRect(l / 2 - 0.35, -w / 2 + 0.2, 0.3, 0.45); // headlights
  ctx.fillRect(l / 2 - 0.35, w / 2 - 0.65, 0.3, 0.45);
  if (car.id === follow) {
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 0.3;
    ctx.strokeRect(-l / 2 - 0.4, -w / 2 - 0.4, l + 0.8, w + 0.8);
  }
  ctx.restore();
}

// ---------- side panel ----------

const fmtTime = (sec) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, "0")}`;
};

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function updatePanels() {
  const frameIndex = Math.floor(t);
  $("clock").textContent = fmtTime(t * replay.dt);
  $("scrub").value = String(frameIndex);
  if (frameIndex === lastFrameShown) return;
  lastFrameShown = frameIndex;

  const rows = standings(frameIndex);
  $("standings").innerHTML = rows
    .map((r, i) => {
      const result = replay.finishTimes.get(r.id);
      let lap, info;
      if (r.state === 1) {
        lap = "BİTTİ";
        info = i === 0 ? fmtTime(result.finishTime) : `+${(result.finishTime - replay.finishTimes.get(rows[0].id).finishTime).toFixed(3)}`;
      } else if (r.state === 2) {
        lap = "DIŞARI";
        info = statusName(result.status);
      } else {
        const l = r.cp === 0 ? 0 : Math.min(replay.laps, Math.floor((r.cp - 1) / geo.cpCount) + 1);
        lap = l === 0 ? "grid" : `T${l}/${replay.laps}`;
        info = gapText(rows[0], r, i);
      }
      const frame = replay.frames[frameIndex][r.id];
      const bars = `<span class="bar energy" title="boost"><i style="width:${Math.round(field(frame, F.ENERGY) * 100)}%"></i></span><span class="bar damage" title="hasar"><i style="width:${Math.round(field(frame, F.DAMAGE) * 100)}%"></i></span>`;
      const cls = [r.id === follow ? "selected" : "", r.state === 2 ? "out" : ""].join(" ");
      return `<tr data-id="${r.id}" class="${cls}"><td class="pos">${i + 1}</td>
        <td class="name"><span class="swatch" style="background:${carColor(r.id)}"></span>${escapeHtml(r.name)}</td>
        <td>${lap}</td><td class="num">${info}</td><td class="bars">${bars}</td></tr>`;
    })
    .join("");

  const extra = replay.extras[Math.min(frameIndex, replay.extras.length - 1)];
  $("extras").innerHTML = extra
    ? Object.entries(extra)
        .map(([k, v]) => `<div>${escapeHtml(k)}: ${escapeHtml(typeof v === "number" ? String(Math.round(v * 100) / 100) : JSON.stringify(v))}</div>`)
        .join("")
    : "";

  updateLog(frameIndex);
  updateHud(frameIndex);
  updateTelemetry(frameIndex);
  updateGhostGap(frameIndex);
  if (showTrace && replay.tele) {
    const tr = speedPaths(replay.tele, replay, mainCar(), frameIndex);
    $("trace-legend").innerHTML = `<span>${Math.round(tr.vmin * 3.6)}</span><i style="background:linear-gradient(90deg,${[0, 0.25, 0.5, 0.75, 1].map(speedColor).join(",")})"></i><span>${Math.round(tr.vmax * 3.6)} km/sa</span> <b>${escapeHtml(replay.cars[mainCar()].name)}</b>`;
  }
  $("feed").innerHTML = feedHtml(recentEvents(replay.events, frameIndex), frameIndex, carColor, escapeHtml);

  const atEnd = frameIndex >= replay.frames.length - 1 && !replay.preview;
  if (!atEnd) resultsClosed = false;
  $("results").classList.toggle("hidden", !atEnd || resultsClosed);
  if (atEnd) showResults();
}

/** Time behind the leader, measured at the last checkpoint this car crossed. */
function gapText(leader, r, index) {
  if (index === 0) return r.cp === 0 ? "" : "lider";
  if (r.cp === 0) return "";
  const lapsDown = Math.floor((leader.cp - r.cp) / geo.cpCount);
  if (lapsDown >= 1) return `+${lapsDown} tur`;
  const { cpFrame } = replay.effects;
  const tLeader = cpFrame[leader.id][r.cp];
  const tCar = cpFrame[r.id][r.cp];
  if (tLeader === undefined || tCar === undefined) return "";
  // Order and gap are measured slightly differently; right after a pass the gap can be negative.
  return `+${Math.max(0, (tCar - tLeader) * replay.dt).toFixed(1)}`;
}

function updateHud(frameIndex) {
  const hud = $("hud");
  if (follow === null) {
    hud.classList.add("hidden");
    return;
  }
  const car = carAt(follow, t);
  const name = replay.cars[follow].name;
  const setup = replay.cars[follow].setup;
  hud.classList.remove("hidden");
  hud.innerHTML = `
    <div class="hud-name"><span class="swatch" style="background:${carColor(follow)}"></span>${escapeHtml(name)}</div>
    <div class="hud-speed">${Math.round(car.speed * 3.6)}<small> km/sa</small></div>
    <div class="hud-row"><span>${setup?.boost === "overboost" ? "boost" : "batarya"}</span><span class="bar energy wide"><i style="width:${Math.round(car.energy * 100)}%"></i></span>${car.boosting ? '<b class="boost">BOOST</b>' : ""}</div>
    <div class="hud-row"><span>hasar</span><span class="bar damage wide"><i style="width:${Math.round(car.damage * 100)}%"></i></span></div>
    <div class="hud-row muted">${SURFACE_NAMES[car.surface] ?? ""}</div>
    ${setup ? `<div class="hud-row muted">kanat ${setup.wing} · vites ${setup.gearing} · ${TYRE_NAMES[setup.tyres] ?? setup.tyres} lastik · ${BODY_NAMES[setup.body] ?? setup.body} gövde</div>` : ""}`;
}

function updateTelemetry(frameIndex) {
  const box = $("tele");
  box.hidden = follow === null || !replay.tele;
  if (box.hidden) return;
  $("tele-car").textContent = `· ${replay.cars[follow].name}`;
  $("tele-laps").innerHTML = lapTable(replay.tele, follow, frameIndex);
  $("tele-stats").innerHTML = statsLine(replay.tele, follow);
  drawSpeedChart($("tele-chart"), replay.tele, replay, follow, frameIndex, carColor(follow), ghostLap(frameIndex));
}

/** The ghost's lap with the same number as the followed car's current lap, for the speed chart. */
function ghostLap(frameIndex) {
  if (!ghost || follow === null) return null;
  const mine = [...replay.tele.cars[follow].laps].reverse().find((l) => l.start <= frameIndex);
  if (!mine) return null;
  const gid = ghostId();
  const lap = ghost.tele.cars[gid]?.laps.find((l) => l.lap === mine.lap && l.end !== null);
  return lap ? { start: lap.start, end: lap.end, progress: ghost.tele.cars[gid].progress, frames: ghost.replay.frames, id: gid } : null;
}

function updateGhostGap(frameIndex) {
  const box = $("ghost-gap");
  if (!ghost || !replay.tele) { box.hidden = true; return; }
  const id = mainCar(), gid = ghostId();
  const cp = replay.frames[frameIndex][id][F.CP];
  const gap = gapToGhost(replay.tele.cars[id].cpFrame, ghost.tele.cars[gid].cpFrame, cp, replay.dt);
  box.hidden = false;
  box.className = "ghost-gap" + (gap === null ? "" : gap < 0 ? " ahead" : gap > 0 ? " behind" : "");
  const who = escapeHtml(replay.cars[id].name);
  box.innerHTML = gap === null
    ? `<span class="muted">Hayalet</span> ${who}`
    : `<span class="muted">Hayalete göre</span> <b>${gap > 0 ? "+" : gap < 0 ? "−" : "±"}${Math.abs(gap).toFixed(2)} sn</b> <span class="muted">${who}</span>`;
}

function updateLog(frameIndex) {
  if (follow === null) return;
  $("log-car").textContent = `· ${replay.cars[follow].name}`;
  const lines = replay.logsByCar[follow];
  // Logs written while answering tick k are shown from frame k.
  let hi = lines.length;
  let lo = 0;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid][0] <= frameIndex) lo = mid + 1;
    else hi = mid;
  }
  const shown = lines.slice(Math.max(0, lo - 200), lo);
  const log = $("log");
  log.innerHTML = shown.length
    ? shown
        .map(([tick, text]) => {
          const cls = text.startsWith("[runner]") ? ' class="runner"' : "";
          return `<span class="tick">${String(tick).padStart(5)}</span> <span${cls}>${escapeHtml(text)}</span>`;
        })
        .join("\n")
    : '<span class="tick">Henüz çıktı yok.</span>';
  log.scrollTop = log.scrollHeight;
}

function showResults() {
  const tele = replay.tele;
  const last = replay.frames[replay.frames.length - 1];
  const winner = replay.results.find((r) => r.position === 1);
  const rows = [...replay.results].sort((a, b) => a.position - b.position)
    .map((r) => {
      const car = replay.cars[r.id];
      const c = tele?.cars[r.id];
      const res = r.status === "finished"
        ? (r.position === 1 || !winner?.finishTime ? fmtTime(r.finishTime) : `+${(r.finishTime - winner.finishTime).toFixed(3)}`)
        : `<span class="out-text">${statusName(r.status)}</span>`;
      const lap = c && c.best.lap < Infinity ? `<span class="${tele.fastestLapCar === r.id ? "purple" : ""}">${c.best.lap.toFixed(2)}</span>` : "—";
      const dmg = Math.round(field(last[r.id], F.DAMAGE) * 100);
      return `<tr><td class="pos">${r.position}</td><td><span class="swatch" style="background:${carColor(r.id)}"></span>${escapeHtml(car.name)}</td>
        <td class="num">${res}</td><td class="num">${lap}</td><td class="num">${c ? Math.round(c.top * 3.6) : "—"}</td><td class="num">${dmg}%</td></tr>`;
    })
    .join("");
  const fl = tele && tele.fastestLapCar !== null
    ? `<p class="fastest"><span class="purple">● En hızlı tur</span> ${escapeHtml(replay.cars[tele.fastestLapCar].name)} · ${tele.fastest.lap.toFixed(2)} sn</p>` : "";
  $("results").innerHTML = `<h2>Sonuçlar</h2><table>
    <thead><tr><th></th><th></th><th class="num">süre</th><th class="num">en iyi tur</th><th class="num">km/sa</th><th class="num">hasar</th></tr></thead>
    <tbody>${rows}</tbody></table>${fl}<p class="muted">Kapatmak için tıkla</p>`;
}

// ---------- controls ----------

function setPlaying(p) {
  if (!replay) return;
  if (p && t >= replay.frames.length - 1) t = 0;
  playing = p;
  $("play").textContent = playing ? "❚❚" : "▶";
}

function seek(frame) {
  if (!replay) return;
  t = Math.max(0, Math.min(replay.frames.length - 1, frame));
}

function setFollow(id) {
  follow = follow === id ? null : id;
  if (follow !== null && cam.scale < FOLLOW_SCALE) cam.scale = FOLLOW_SCALE;
  if (follow === null) {
    $("log-car").textContent = "";
    $("hud").classList.add("hidden");
  }
  lastFrameShown = -1;
}

function toggleRotate() {
  rotateCam = !rotateCam;
  $("rotate-btn").classList.toggle("on", rotateCam);
  try { localStorage.setItem("ram-rotate", rotateCam ? "on" : "off"); } catch {}
}

function toggleTrace() {
  showTrace = !showTrace;
  $("trace-btn").classList.toggle("on", showTrace);
  $("trace-legend").hidden = !showTrace;
}

function toggleDraws() {
  showDraws = !showDraws;
  $("draws-btn").classList.toggle("on", showDraws);
  try { localStorage.setItem("ram-draws", showDraws ? "on" : "off"); } catch {}
}

function showHelp(on) {
  $("help").hidden = !on;
  if (on) $("help-close").focus();
  try { localStorage.setItem("ram-help-seen", "1"); } catch {}
}
$("help-btn").onclick = () => showHelp(true);
$("help-close").onclick = () => showHelp(false);
$("help").onclick = (e) => { if (e.target === $("help")) showHelp(false); };
document.addEventListener("keydown", (e) => {
  if (!$("help").hidden && (e.key === "Escape" || e.key === "?")) { e.stopImmediatePropagation(); showHelp(false); }
}, true);
// First visit: show the help once.
try { if (!localStorage.getItem("ram-help-seen")) showHelp(true); } catch {}

$("play").onclick = () => setPlaying(!playing);
$("draws-btn").onclick = toggleDraws;
$("trace-btn").onclick = toggleTrace;
$("rotate-btn").onclick = toggleRotate;
$("rotate-btn").classList.toggle("on", rotateCam);
$("draws-btn").classList.toggle("on", showDraws);
$("restart").onclick = () => seek(0);
$("fit").onclick = () => fit();
$("results").onclick = () => {
  resultsClosed = true;
  $("results").classList.add("hidden");
};
$("scrub").oninput = (e) => seek(Number(e.target.value));
$("speed").onchange = (e) => (speed = Number(e.target.value));
$("replay-select").onchange = (e) => loadByName(e.target.value);
$("ghost-select").onchange = (e) => setGhost(e.target.value);
$("marks").onclick = (e) => {
  const m = e.target.closest(".mark");
  if (m) seek(Number(m.dataset.frame) - 40); // a moment before, to see it happen
};
$("theme-select").innerHTML = Object.entries(THEMES).map(([k, v]) => `<option value="${k}">Arka plan: ${v}</option>`).join("");
$("theme-select").value = theme;
$("theme-select").onchange = (e) => {
  theme = e.target.value;
  try { localStorage.setItem("ram-theme", theme); } catch {}
};
$("standings").onclick = (e) => {
  const row = e.target.closest("tr");
  if (row) setFollow(Number(row.dataset.id));
};
$("file-input").onchange = async (e) => {
  const file = e.target.files[0];
  if (file) load(JSON.parse(await file.text()));
};

const stage = $("stage");
stage.addEventListener("dragover", (e) => {
  e.preventDefault();
  stage.classList.add("drop");
});
stage.addEventListener("dragleave", () => replay && stage.classList.remove("drop"));
stage.addEventListener("drop", async (e) => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file) load(JSON.parse(await file.text()));
});

document.addEventListener("keydown", (e) => {
  // Typing in the code editor or a form field is not a shortcut.
  if (!replay || e.target.closest?.("select, input, textarea, .cm-editor")) return;
  const speeds = [...$("speed").options].map((o) => Number(o.value));
  const k = speeds.indexOf(speed);
  if (e.key === " ") {
    e.preventDefault();
    setPlaying(!playing);
  } else if (e.key === "ArrowRight") {
    setPlaying(false);
    seek(Math.floor(t) + (e.shiftKey ? 20 : 1));
  } else if (e.key === "ArrowLeft") {
    setPlaying(false);
    seek(Math.ceil(t) - (e.shiftKey ? 20 : 1));
  } else if (e.key === "+" || e.key === "=") {
    speed = speeds[Math.min(speeds.length - 1, k + 1)];
    $("speed").value = String(speed);
  } else if (e.key === "-") {
    speed = speeds[Math.max(0, k - 1)];
    $("speed").value = String(speed);
  } else if (e.key === "f" || e.key === "F" || e.key === "Escape") {
    fit();
  } else if (e.key === "Home") {
    seek(0);
  } else if (/^[1-9]$/.test(e.key) || e.key === "l" || e.key === "L") {
    // Follow the car in that race position (L: the leader).
    const ranked = standings(Math.floor(t)).map((r) => r.id);
    const id = ranked[e.key === "l" || e.key === "L" ? 0 : Number(e.key) - 1];
    if (id !== undefined && id !== follow) setFollow(id);
  } else if (e.key === "Tab") {
    // Next (Shift: previous) car in race order.
    e.preventDefault();
    const ranked = standings(Math.floor(t)).map((r) => r.id);
    const i = follow === null ? -1 : ranked.indexOf(follow);
    const next = ranked[(i + (e.shiftKey ? -1 : 1) + ranked.length) % ranked.length];
    if (next !== undefined && next !== follow) setFollow(next);
  } else if (e.key === "z" || e.key === "Z") {
    cam.scale = Math.min(40, cam.scale * 1.4);
  } else if (e.key === "x" || e.key === "X") {
    cam.scale = Math.max(0.05, cam.scale / 1.4);
  } else if (e.key === "?") {
    showHelp(true);
  } else if (e.key === "r" || e.key === "R") {
    toggleRotate();
  } else if (e.key === "h" || e.key === "H") {
    toggleTrace();
  } else if (e.key === "d" || e.key === "D") {
    toggleDraws();
  } else if (e.key === "y" || e.key === "Y") {
    // Close-up on the followed car, or back to the normal follow distance.
    if (follow !== null) cam.scale = cam.scale >= CLOSE_SCALE ? FOLLOW_SCALE : CLOSE_SCALE;
  }
});

// Pan and zoom.
let drag = null;
canvas.addEventListener("mousedown", (e) => {
  drag = { x: e.clientX, y: e.clientY, camX: cam.x, camY: cam.y };
  canvas.classList.add("dragging");
});
window.addEventListener("mousemove", (e) => {
  if (!drag) return;
  if (follow !== null && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) setFollow(follow);
  cam.x = drag.camX - (e.clientX - drag.x) / cam.scale;
  cam.y = drag.camY + (e.clientY - drag.y) / cam.scale;
});
window.addEventListener("mouseup", () => {
  drag = null;
  canvas.classList.remove("dragging");
});
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const [wx, wy] = toWorld(sx, sy);
    cam.scale = Math.max(0.05, Math.min(40, cam.scale * Math.exp(-e.deltaY * 0.0015)));
    if (follow === null) {
      // Keep the point under the mouse in place.
      const [wx2, wy2] = toWorld(sx, sy);
      cam.x += wx - wx2;
      cam.y += wy - wy2;
    }
  },
  { passive: false },
);

// ---------- main loop ----------

let last = performance.now();
function tick(now) {
  const elapsed = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (replay && playing) {
    t += (elapsed / replay.dt) * speed;
    if (t >= replay.frames.length - 1) {
      t = replay.frames.length - 1;
      setPlaying(false);
    }
  }
  draw();
  if (replay) updatePanels();
  requestAnimationFrame(tick);
}

window.addEventListener("resize", () => {
  resize();
  if (follow === null && replay) fit();
});
resize();
// ---------- garage mode ----------
// Opened from the garage (?garage=1): race again with "Yeni yarış". The car comes in ?car=.

const params = new URLSearchParams(location.search);
const garageCar = (() => { try { return JSON.parse(params.get("car") ?? "null"); } catch { return null; } })();

async function newRace() {
  const btn = $("g-race");
  btn.disabled = true;
  setPlaying(false);
  $("race-wait").classList.remove("error");
  $("race-wait").querySelector("b").textContent = "Yarış sürüyor…";
  $("race-wait-text").textContent = "Botlar yeni bir pistte yarışıyor. Bitince burada izleyebilirsin.";
  $("race-wait").hidden = false;
  try {
    const res = await fetch("api/race", { method: "POST", body: JSON.stringify({ car: garageCar, rivals: Number($("g-rivals").value) }) });
    const r = await res.json();
    if (!res.ok) throw new Error(r.errors.join(" · "));
    history.replaceState(null, "", "?" + new URLSearchParams({ ...Object.fromEntries(params), start: "0", replay: r.replay }));
    await loadList(r.replay);
    $("race-wait").hidden = true;
  } catch (e) {
    $("race-wait").classList.add("error");
    $("race-wait").querySelector("b").textContent = "Yarış başlatılamadı";
    $("race-wait-text").textContent = e.message;
  } finally {
    btn.disabled = false;
  }
}

if (params.get("garage") === "1" && garageCar) {
  $("garage-bar").hidden = false;
  $("g-car").textContent = garageCar.name ?? "";
  if (params.get("rivals")) $("g-rivals").value = params.get("rivals");
  $("g-race").onclick = newRace;
  if (params.get("start") === "1") newRace();
  else loadList();
} else {
  loadList();
}
requestAnimationFrame(tick);

// ---------- code editor (npm run dev <bot folder>) ----------

(async () => {
  let bot = null;
  try {
    const res = await fetch("api/bot");
    if (res.ok) ({ bot } = await res.json());
  } catch {}
  if (!bot) return;
  addEventListener("ram:replay", (e) => {
    resultsClosed = false;
    void loadList(e.detail);
  });
  // A new track from the editor, shown before racing on it.
  addEventListener("ram:preview", (e) => load(e.detail));
  const { startEditor } = await import("./editor.js");
  await startEditor(bot);
})();
