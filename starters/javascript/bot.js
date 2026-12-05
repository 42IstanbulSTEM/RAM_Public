// Race Against Machine: starter bot.
// Follows the centerline, slows down when the track ahead bends, and boosts on straights.
// It finishes races, but it is slow. Make it fast!

import { createInterface } from "node:readline";

const wrap = (a) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
const direction = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);

let me = 0;
let points = []; // [x, y, width, surface, kerb], about 5 m apart

for await (const line of createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  if (msg.type === "init") {
    me = msg.you;
    points = msg.track.points;
    continue;
  }
  if (msg.type !== "tick") continue;

  const car = msg.cars.find((c) => c.id === me);
  const speed = Math.hypot(car.vx, car.vy);
  const n = points.length;

  // Closest centerline point.
  let i = 0;
  let best = Infinity;
  for (let k = 0; k < n; k++) {
    const d = (points[k][0] - car.x) ** 2 + (points[k][1] - car.y) ** 2;
    if (d < best) [best, i] = [d, k];
  }

  // Steer towards a point a little ahead.
  const target = points[(i + 4) % n];
  const diff = wrap(Math.atan2(target[1] - car.y, target[0] - car.x) - car.heading);
  const steer = Math.max(-1, Math.min(1, diff * 2));

  // How much does the track bend in the next ~60 m?
  const bend = Math.abs(
    wrap(direction(points[(i + 6) % n], points[(i + 12) % n]) - direction(points[i], points[(i + 6) % n])),
  );
  const targetSpeed = bend < 0.15 ? 28 : bend < 0.5 ? 15 : 10;
  const throttle = speed < targetSpeed ? 1 : -0.5;

  // Boost works best at high speed: use it on straights.
  const boost = throttle > 0 && bend < 0.15 && speed > 25 && car.energy > 0 ? 1 : 0;

  // Debug drawing for the viewer (stderr lines starting with "@"): where we steer, and the speed plan.
  const [tx, ty] = [target[0].toFixed(1), target[1].toFixed(1)];
  console.error(`@ line ${car.x.toFixed(1)} ${car.y.toFixed(1)} ${tx} ${ty}; dot ${tx} ${ty}; say ${(speed * 3.6).toFixed(0)}/${(targetSpeed * 3.6).toFixed(0)} km/h`);

  process.stdout.write(`${throttle} ${steer.toFixed(4)} ${boost}\n`);
  if (msg.tick % 100 === 0) console.error(`tick ${msg.tick} speed ${speed.toFixed(1)}`);
}
