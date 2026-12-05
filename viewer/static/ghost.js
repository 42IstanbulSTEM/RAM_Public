// Ghost: another race on the same track, drawn as a see-through car, with the gap to it.
// Races from the editor are saved as run-<track>-<date>-<time>.json, so earlier tries stay.

const RUN = /^run-(.+)-(\d{8})-(\d{6})\.json$/;
const ONE = /^replay-(.+)\.json$/;

/** The track seed and a short label for a replay file name, when the name says. */
export function describe(name) {
  let m = RUN.exec(name);
  if (m) return { seed: m[1], label: `${m[1]} · ${m[3].slice(0, 2)}:${m[3].slice(2, 4)}:${m[3].slice(4)}`, time: `${m[3].slice(0, 2)}:${m[3].slice(2, 4)}:${m[3].slice(4)}` };
  m = ONE.exec(name);
  if (m) return { seed: m[1], label: `${m[1]} · npm run race`, time: "npm run race" };
  return { seed: null, label: name, time: name };
}

/** Other replays on the track with this seed, newest first (the list comes newest first). */
export function sameTrack(list, seed, current) {
  return list.filter((r) => r.name !== current && describe(r.name).seed === seed);
}

/** Which car in the ghost race stands for car `id` of the main race: same name, else car 0. */
export function ghostCarId(ghost, name) {
  return ghost.cars.find((c) => c.name === name)?.id ?? 0;
}

/** The ghost car's position at (fractional) frame t, or null once it has finished or is out. */
export function ghostAt(ghost, id, t) {
  const frames = ghost.frames;
  if (t >= frames.length - 1) return null;
  const i = Math.floor(t), f = t - i;
  const a = frames[i][id], b = frames[Math.min(i + 1, frames.length - 1)][id];
  if (a[5] === 2) return null;
  let dh = b[2] - a[2];
  if (dh > Math.PI) dh -= 2 * Math.PI;
  if (dh < -Math.PI) dh += 2 * Math.PI;
  return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, heading: a[2] + dh * f, done: a[5] === 1 };
}

/** A see-through car with a dashed outline. World transform set; grow as for real cars. */
export function drawGhost(ctx, g, color, grow, px) {
  const l = 4.6 * grow, w = 2.0 * grow;
  ctx.save();
  ctx.translate(g.x, g.y);
  ctx.rotate(g.heading);
  ctx.globalAlpha = 0.38;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(-l / 2, -w / 2, l, w, w * 0.3);
  ctx.fill();
  ctx.globalAlpha = 0.9;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5 * px;
  ctx.setLineDash([4 * px, 3 * px]);
  ctx.stroke();
  ctx.restore();
}

/**
 * The gap to the ghost, in seconds, measured at the last checkpoint both have passed:
 * negative means ahead of the ghost. Null before the first checkpoint.
 */
export function gapToGhost(cpMine, cpGhost, cp, dt) {
  for (let k = cp; k >= 1; k--) {
    if (cpMine[k] !== undefined && cpGhost[k] !== undefined) return (cpMine[k] - cpGhost[k]) * dt;
  }
  return null;
}
