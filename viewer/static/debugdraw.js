// Debug drawings from bots: stderr lines that start with "@" (RULES.md section 5).
//   @ line x1 y1 x2 y2 [color]; dot x y [color]; circle x y r [color]; text x y words...; say words...
// A drawing shows from the tick it was written until the same bot draws again (at most HOLD_TICKS).

const HOLD_TICKS = 10;
const DEFAULT_COLOR = "#ffd54a";
const COLOR = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20})$/;
const num = (s) => {
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
};

/** One drawing line into shapes. Anything it does not understand is skipped. */
export function parse(text) {
  const shapes = [];
  let say = null;
  for (const part of text.split(";")) {
    const words = part.trim().split(/\s+/);
    const kind = words[0]?.toLowerCase();
    const color = (i) => (words[i] && COLOR.test(words[i]) ? words[i] : DEFAULT_COLOR);
    if (kind === "line") {
      const v = words.slice(1, 5).map(num);
      if (v.every((x) => x !== null)) shapes.push({ kind, v, color: color(5) });
    } else if (kind === "dot") {
      const v = words.slice(1, 3).map(num);
      if (v.every((x) => x !== null)) shapes.push({ kind, v, color: color(3) });
    } else if (kind === "circle") {
      const v = words.slice(1, 4).map(num);
      if (v.every((x) => x !== null) && v[2] > 0) shapes.push({ kind, v, color: color(4) });
    } else if (kind === "text") {
      const v = words.slice(1, 3).map(num);
      const words2 = words.slice(3).join(" ").slice(0, 80);
      if (v.every((x) => x !== null) && words2) shapes.push({ kind, v, text: words2, color: DEFAULT_COLOR });
    } else if (kind === "say") {
      const words2 = words.slice(1).join(" ").slice(0, 80);
      if (words2) say = words2;
    }
  }
  return { shapes, say };
}

/** Per car, the drawings in tick order: [[tick, {shapes, say}], ...]. Parsed lazily. */
export function indexDraws(replay) {
  const byCar = replay.cars.map(() => []);
  for (const [tick, id, text] of replay.draws ?? []) byCar[id]?.push([tick, text]);
  return byCar;
}

export const hasDraws = (index) => index.some((list) => list.length > 0);

/** The drawing a car shows at this frame, or null. */
function current(list, frame) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= frame) lo = mid + 1;
    else hi = mid;
  }
  const entry = list[lo - 1];
  if (!entry || frame - entry[0] > HOLD_TICKS) return null;
  if (typeof entry[1] === "string") entry[1] = parse(entry[1]);
  return entry[1];
}

/** Draws the shapes. Call with the world transform set; px is one screen pixel in metres. */
export function drawWorld(ctx, index, ids, frame, px) {
  ctx.save();
  ctx.lineCap = "round";
  for (const id of ids) {
    const d = current(index[id] ?? [], frame);
    if (!d) continue;
    for (const s of d.shapes) {
      ctx.strokeStyle = ctx.fillStyle = s.color;
      ctx.lineWidth = 2 * px;
      ctx.beginPath();
      if (s.kind === "line") {
        ctx.moveTo(s.v[0], s.v[1]);
        ctx.lineTo(s.v[2], s.v[3]);
        ctx.stroke();
      } else if (s.kind === "dot") {
        ctx.arc(s.v[0], s.v[1], Math.max(0.6, 4 * px), 0, Math.PI * 2);
        ctx.fill();
      } else if (s.kind === "circle") {
        ctx.setLineDash([6 * px, 4 * px]);
        ctx.arc(s.v[0], s.v[1], s.v[2], 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }
  ctx.restore();
}

/**
 * Text and speech bubbles, in screen space. `toScreen` maps world to screen;
 * `carPos(id)` gives the car's screen position for "say".
 */
export function drawScreen(ctx, index, ids, frame, toScreen, carPos, sayFor) {
  ctx.save();
  ctx.font = "500 12px ui-monospace, Menlo, monospace";
  ctx.textBaseline = "middle";
  for (const id of ids) {
    const d = current(index[id] ?? [], frame);
    if (!d) continue;
    for (const s of d.shapes) {
      if (s.kind !== "text") continue;
      const [x, y] = toScreen(s.v[0], s.v[1]);
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillText(s.text, x + 1, y + 1);
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, x, y);
    }
    if (d.say && id === sayFor) {
      const [x, y] = carPos(id);
      const w = ctx.measureText(d.say).width;
      const bx = x + 12, by = y + 6;
      ctx.fillStyle = "rgba(255,213,74,0.95)";
      ctx.beginPath();
      ctx.roundRect(bx, by, w + 12, 18, 4);
      ctx.fill();
      ctx.fillStyle = "#1a1a1a";
      ctx.fillText(d.say, bx + 6, by + 9);
    }
  }
  ctx.restore();
}
