// Looks for the 2D map: a choice of backgrounds (grass, city, sea, desert), textured asphalt and
// gravel, a rubbered-in racing line, barriers with shadows and grid slots.
// Everything is built once per replay and background from the track's seed, so the same track
// always looks the same.

export const THEMES = { grass: "Çim", city: "Şehir", sea: "Deniz", desert: "Çöl" };

/** Seeded random numbers (mulberry32). */
function rng(seed) {
  let a = 0;
  for (const ch of String(seed)) a = (Math.imul(a, 31) + ch.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- textures ----------
// Each texture is a small canvas that repeats over the world. `meters` is how much ground one tile covers.

function tile(px, draw) {
  const c = document.createElement("canvas");
  c.width = c.height = px;
  draw(c.getContext("2d"), px);
  return c;
}

function speckle(g, px, count, rnd, colors, rMin, rMax) {
  for (let i = 0; i < count; i++) {
    g.fillStyle = colors[Math.floor(rnd() * colors.length)];
    const r = rMin + rnd() * (rMax - rMin);
    const x = rnd() * px, y = rnd() * px;
    // Draw near the edges again on the other side so the tile repeats without seams.
    for (const dx of [0, -px, px]) for (const dy of [0, -px, px]) {
      if ((dx && Math.abs(x + dx - px / 2) > px / 2 + r) || (dy && Math.abs(y + dy - px / 2) > px / 2 + r)) continue;
      g.beginPath();
      g.arc(x + dx, y + dy, r, 0, Math.PI * 2);
      g.fill();
    }
  }
}

function makeTextures(rnd) {
  return {
    // Grass: mowing stripes 8 m wide plus fine blades.
    grass: { meters: 32, img: tile(512, (g, px) => {
      g.fillStyle = "#2c4a24";
      g.fillRect(0, 0, px, px);
      g.fillStyle = "rgba(255,255,255,0.035)";
      for (let i = 0; i < 4; i += 2) g.fillRect((i * px) / 4, 0, px / 4, px);
      speckle(g, px, 2600, rnd, ["rgba(20,40,15,0.35)", "rgba(80,120,50,0.25)", "rgba(10,25,8,0.3)"], 0.6, 1.8);
    }) },
    verge: { meters: 16, img: tile(256, (g, px) => {
      g.fillStyle = "#3a6330";
      g.fillRect(0, 0, px, px);
      speckle(g, px, 1400, rnd, ["rgba(30,60,20,0.35)", "rgba(110,160,70,0.3)"], 0.5, 1.3);
    }) },
    asphalt: { meters: 8, img: tile(256, (g, px) => {
      g.fillStyle = "#3a3e45";
      g.fillRect(0, 0, px, px);
      speckle(g, px, 5000, rnd, ["rgba(0,0,0,0.22)", "rgba(255,255,255,0.07)", "rgba(20,22,26,0.3)"], 0.4, 1.0);
    }) },
    gravel: { meters: 6, img: tile(256, (g, px) => {
      g.fillStyle = "#b39467";
      g.fillRect(0, 0, px, px);
      speckle(g, px, 3200, rnd, ["#9c7f56", "#c9ab7d", "#8a6f4a", "#d8c09a"], 0.8, 2.2);
    }) },
    // City pavement: concrete slabs 4 m wide.
    pavement: { meters: 16, img: tile(256, (g, px) => {
      g.fillStyle = "#7d8186";
      g.fillRect(0, 0, px, px);
      speckle(g, px, 1800, rnd, ["rgba(0,0,0,0.12)", "rgba(255,255,255,0.08)"], 0.5, 1.4);
      g.strokeStyle = "rgba(0,0,0,0.16)";
      g.lineWidth = 1.5;
      for (let i = 0; i < 4; i++) {
        g.beginPath(); g.moveTo((i * px) / 4, 0); g.lineTo((i * px) / 4, px); g.stroke();
        g.beginPath(); g.moveTo(0, (i * px) / 4); g.lineTo(px, (i * px) / 4); g.stroke();
      }
    }) },
    // Sea: soft swell and glints.
    sea: { meters: 40, img: tile(512, (g, px) => {
      g.fillStyle = "#1d5f86";
      g.fillRect(0, 0, px, px);
      speckle(g, px, 700, rnd, ["rgba(10,40,70,0.1)", "rgba(60,140,190,0.1)"], 6, 16);
      g.strokeStyle = "rgba(255,255,255,0.13)";
      g.lineWidth = 1.6;
      for (let i = 0; i < 70; i++) {
        const x = rnd() * px, y = rnd() * px, w = 8 + rnd() * 18;
        g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 3, x + w, y); g.stroke();
      }
    }) },
    sand: { meters: 12, img: tile(256, (g, px) => {
      g.fillStyle = "#d9c08c";
      g.fillRect(0, 0, px, px);
      speckle(g, px, 2400, rnd, ["rgba(150,120,70,0.25)", "rgba(255,245,215,0.35)"], 0.4, 1.2);
    }) },
    // Desert: sand with wind ripples.
    dunes: { meters: 48, img: tile(512, (g, px) => {
      g.fillStyle = "#c9a56b";
      g.fillRect(0, 0, px, px);
      g.strokeStyle = "rgba(120,85,40,0.16)";
      g.lineWidth = 2;
      for (let y = 0; y < px; y += 18) {
        g.beginPath();
        for (let x = 0; x <= px; x += 16) g.lineTo(x, y + Math.sin((x / px) * Math.PI * 4 + y) * 5);
        g.stroke();
      }
      speckle(g, px, 1600, rnd, ["rgba(110,80,40,0.2)", "rgba(250,230,190,0.3)"], 0.6, 1.6);
    }) },
    dry: { meters: 16, img: tile(256, (g, px) => {
      g.fillStyle = "#8c8146";
      g.fillRect(0, 0, px, px);
      speckle(g, px, 1600, rnd, ["rgba(70,60,25,0.35)", "rgba(190,170,100,0.3)"], 0.5, 1.3);
    }) },
  };
}

// ---------- placing things around the track ----------

/** Distance to the track edge (negative = on the track), using a grid of centre line points. */
function trackDistance(points) {
  const CELL = 25;
  const grid = new Map();
  const key = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
  for (const p of points) {
    const k = key(p[0], p[1]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(p);
  }
  // Only looks `reach` metres around; farther away counts as Infinity.
  return (x, y, reach) => {
    let best = Infinity;
    const r = Math.ceil(reach / CELL);
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      for (const p of grid.get(`${cx + i},${cy + j}`) ?? []) {
        best = Math.min(best, Math.hypot(p[0] - x, p[1] - y) - p[2] / 2);
      }
    }
    return best;
  };
}

function area(bounds, pad) {
  const minX = bounds.minX - pad, minY = bounds.minY - pad;
  return { minX, minY, w: bounds.maxX - bounds.minX + 2 * pad, h: bounds.maxY - bounds.minY + 2 * pad };
}

/** Round things seen from above (trees, bushes, rocks): shadow, body, highlight. */
function blobs(items) {
  items.sort((a, b) => a.r - b.r);
  const shadow = new Path2D(), dark = new Path2D(), mid = new Path2D(), light = new Path2D();
  for (const t of items) {
    const body = t.tone < 0.5 ? dark : mid;
    // Light from the upper left: shadow down and right, highlight up and left.
    shadow.moveTo(t.x + t.r * 0.45 + t.r, t.y - t.r * 0.45);
    shadow.arc(t.x + t.r * 0.45, t.y - t.r * 0.45, t.r, 0, Math.PI * 2);
    body.moveTo(t.x + t.r, t.y);
    body.arc(t.x, t.y, t.r, 0, Math.PI * 2);
    const hr = t.r * 0.55;
    light.moveTo(t.x - t.r * 0.25 + hr, t.y + t.r * 0.25);
    light.arc(t.x - t.r * 0.25, t.y + t.r * 0.25, hr, 0, Math.PI * 2);
  }
  return { shadow, dark, mid, light };
}

function clumps(track, bounds, rnd, { density, size, rMin, rMax, keepOut, avoid }) {
  const dist = trackDistance(track.points);
  const { minX, minY, w, h } = area(bounds, 80);
  const items = [];
  const n = Math.round((w * h) / density);
  for (let c = 0; c < n; c++) {
    const cx = minX + rnd() * w, cy = minY + rnd() * h;
    const count = 1 + Math.floor(rnd() * size);
    const spread = 4 + rnd() * 16;
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * spread;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      const r = rMin + rnd() * (rMax - rMin);
      const edge = dist(x, y, keepOut + r + 30);
      if (edge < keepOut + r || (avoid && !avoid(edge, r))) continue;
      items.push({ x, y, r, tone: rnd() });
    }
  }
  return items;
}

// City: blocks of buildings with streets between them. Blocks too close to the track stay pavement.
function makeCity(track, bounds, rnd) {
  const dist = trackDistance(track.points);
  const keepOut = track.verge + 10;
  const { minX, minY, w, h } = area(bounds, 120);
  const BLOCK = 46, STREET = 12, step = BLOCK + STREET;
  const streets = new Path2D(), lines = new Path2D(), shadows = new Path2D();
  const roofs = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
  const edges = new Path2D(), units = new Path2D(), parks = new Path2D();
  const parkTrees = [];
  const clear = (x0, y0, x1, y1) => {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, half = Math.hypot(x1 - x0, y1 - y0) / 2;
    return dist(cx, cy, keepOut + half + 30) > keepOut + half;
  };
  for (let gx = Math.floor(minX / step) * step; gx < minX + w; gx += step) {
    for (let gy = Math.floor(minY / step) * step; gy < minY + h; gy += step) {
      if (!clear(gx, gy, gx + step, gy + step)) continue;
      // Street along the left and bottom of this cell, with a dashed middle line.
      streets.rect(gx, gy, STREET, step);
      streets.rect(gx, gy, step, STREET);
      for (let d = 2; d < step; d += 6) {
        lines.rect(gx + STREET / 2 - 0.15, gy + d, 0.3, 3);
        lines.rect(gx + d, gy + STREET / 2 - 0.15, 3, 0.3);
      }
      const bx = gx + STREET + 2, by = gy + STREET + 2, bs = BLOCK - 4;
      // Some blocks are parks.
      if (rnd() < 0.12) {
        parks.rect(bx, by, bs, bs);
        for (let k = 4 + Math.floor(rnd() * 8); k > 0; k--) {
          parkTrees.push({ x: bx + 4 + rnd() * (bs - 8), y: by + 4 + rnd() * (bs - 8), r: 2 + rnd() * 2.5, tone: rnd() });
        }
        continue;
      }
      // One to four buildings on the block.
      const split = rnd();
      const parts = split < 0.25 ? [[0, 0, 1, 1]]
        : split < 0.6 ? [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]]
        : [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]];
      for (const [px, py, pw, ph] of parts) {
        if (rnd() < 0.12) continue; // an empty lot
        const x = bx + px * bs + 1, y = by + py * bs + 1, ww = pw * bs - 2, hh = ph * bs - 2;
        const tall = 3 + rnd() * 9; // shadow length follows the height
        shadows.moveTo(x + ww, y + hh);
        shadows.lineTo(x + ww + tall, y + hh - tall);
        shadows.lineTo(x + ww + tall, y - tall);
        shadows.lineTo(x + tall, y - tall);
        shadows.lineTo(x, y);
        shadows.lineTo(x + ww, y);
        shadows.closePath();
        roofs[Math.floor(rnd() * roofs.length)].rect(x, y, ww, hh);
        edges.rect(x + 0.6, y + 0.6, ww - 1.2, hh - 1.2);
        // Air conditioning units and stairwells on the roof.
        for (let k = Math.floor(rnd() * 4); k > 0; k--) {
          const s = 1.5 + rnd() * 2.5;
          units.rect(x + 2 + rnd() * (ww - 4 - s), y + 2 + rnd() * (hh - 4 - s), s, s);
        }
      }
    }
  }
  return { streets, lines, shadows, roofs, edges, units, parks, parkTrees };
}

// Sea: the circuit is on a strip of land with a beach; small boats out on the water.
function makeSea(track, bounds, rnd, centre) {
  const width = Math.max(...track.points.map((p) => p[2]));
  const land = width + 2 * track.verge + 40;
  const beach = land + 26;
  const dist = trackDistance(track.points);
  const { minX, minY, w, h } = area(bounds, 120);
  const boats = [];
  for (let i = 0; i < Math.round((w * h) / 40000); i++) {
    const x = minX + rnd() * w, y = minY + rnd() * h;
    if (dist(x, y, beach / 2 + 60) < beach / 2 + 25) continue;
    boats.push({ x, y, a: rnd() * Math.PI * 2, l: 6 + rnd() * 10 });
  }
  const palms = clumps(track, bounds, rnd, {
    density: 2500, size: 3, rMin: 1.6, rMax: 2.6, keepOut: track.verge + 4,
    avoid: (edge, r) => edge + r < land / 2 - width / 2 + 6,
  });
  return { centre, land, beach, boats, palms: blobs(palms) };
}

// ---------- racing line and grid ----------

/** Where the cars drove, to darken the asphalt there like rubber laid down over a race weekend. */
function makeRubber(replay) {
  return replay.cars.map((car) => {
    const p = new Path2D();
    let started = false;
    for (let k = 0; k < replay.frames.length; k += 2) {
      const f = replay.frames[k][car.id];
      if (f[5] !== 0) break; // finished or out
      if (!started) { p.moveTo(f[0], f[1]); started = true; } else p.lineTo(f[0], f[1]);
    }
    return p;
  });
}

function makeGrid(replay) {
  const slots = new Path2D();
  for (const car of replay.cars) {
    const f = replay.frames[0][car.id];
    const hx = Math.cos(f[2]), hy = Math.sin(f[2]);
    const nx = -hy, ny = hx;
    // A white bracket in front of each starting spot: a line across, short legs back.
    const fx = f[0] + hx * 3, fy = f[1] + hy * 3;
    const half = 1.6;
    slots.moveTo(fx + nx * half - hx * 2, fy + ny * half - hy * 2);
    slots.lineTo(fx + nx * half, fy + ny * half);
    slots.lineTo(fx - nx * half, fy - ny * half);
    slots.lineTo(fx - nx * half - hx * 2, fy - ny * half - hy * 2);
  }
  return slots;
}

// ---------- public ----------

const GROUND = { grass: "#24401f", city: "#6f7378", sea: "#1d5f86", desert: "#c9a56b" };
const GROUND_TEX = { grass: "grass", city: "pavement", sea: "sea", desert: "dunes" };
const VERGE = { grass: ["verge", "#3a6330"], city: ["verge", "#3a6330"], sea: ["verge", "#3a6330"], desert: ["dry", "#8c8146"] };

export function buildScenery(replay, geo) {
  const rnd = rng(replay.seed);
  const centre = new Path2D();
  replay.track.points.forEach((p, i) => (i ? centre.lineTo(p[0], p[1]) : centre.moveTo(p[0], p[1])));
  centre.closePath();
  return {
    seed: replay.seed,
    track: replay.track,
    bounds: geo.bounds,
    centre,
    tex: makeTextures(rnd),
    patterns: {},
    themes: {},
    rubber: makeRubber(replay),
    grid: makeGrid(replay),
  };
}

/** Decorations for one background, built the first time it is shown. */
function decor(sc, theme) {
  if (!sc.themes[theme]) {
    const rnd = rng(sc.seed + theme);
    const { track, bounds } = sc;
    sc.themes[theme] =
      theme === "city" ? (() => {
        const city = makeCity(track, bounds, rnd);
        return { city, trees: blobs([...city.parkTrees, ...clumps(track, bounds, rnd, { density: 30000, size: 4, rMin: 1.8, rMax: 3, keepOut: track.verge + 5 })]) };
      })()
      : theme === "sea" ? { sea: makeSea(track, bounds, rnd, sc.centre) }
      : theme === "desert" ? { rocks: blobs(clumps(track, bounds, rnd, { density: 7000, size: 5, rMin: 0.6, rMax: 2.6, keepOut: track.verge + 4 })) }
      : { trees: blobs(clumps(track, bounds, rnd, { density: 9000, size: 14, rMin: 2.2, rMax: 5, keepOut: track.verge + 7 })) };
  }
  return sc.themes[theme];
}

function pattern(ctx, sc, name) {
  if (!sc.patterns[name]) {
    const t = sc.tex[name];
    const p = ctx.createPattern(t.img, "repeat");
    const k = t.meters / t.img.width;
    p.setTransform(new DOMMatrix().scale(k, k));
    sc.patterns[name] = p;
  }
  return sc.patterns[name];
}

/** How strong textures are at this zoom: zoomed far out they only add noise, so they fade away. */
const detail = (scale) => Math.min(1, Math.max(0, (scale - 0.5) / 1.5));

function texturedFill(ctx, sc, scale, name, color, fill) {
  ctx.fillStyle = color;
  fill();
  const a = detail(scale);
  if (a > 0) {
    ctx.globalAlpha = a;
    ctx.fillStyle = pattern(ctx, sc, name);
    fill();
    ctx.globalAlpha = 1;
  }
}

function texturedStroke(ctx, sc, scale, name, color, path, width) {
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.stroke(path);
  const a = detail(scale);
  if (a > 0) {
    ctx.globalAlpha = a;
    ctx.strokeStyle = pattern(ctx, sc, name);
    ctx.stroke(path);
    ctx.globalAlpha = 1;
  }
}

/** The ground around the track, with its decorations that lie flat (streets, beach). Before the track. */
export function drawGround(ctx, sc, theme, view, scale) {
  const [x0, y0, x1, y1] = view;
  texturedFill(ctx, sc, scale, GROUND_TEX[theme], GROUND[theme], () => ctx.fillRect(x0, y0, x1 - x0, y1 - y0));
  const d = decor(sc, theme);
  if (d.city) {
    ctx.fillStyle = "#34373c";
    ctx.fill(d.city.streets);
    texturedFill(ctx, sc, scale, "verge", "#3a6330", () => ctx.fill(d.city.parks));
    if (scale > 1) {
      ctx.fillStyle = "rgba(240,240,240,0.55)";
      ctx.fill(d.city.lines);
    }
  }
  if (d.sea) {
    const s = d.sea;
    ctx.lineCap = "round";
    ctx.lineWidth = s.beach + 5;
    ctx.strokeStyle = "rgba(220,240,245,0.45)"; // surf
    ctx.lineJoin = "round";
    ctx.stroke(s.centre);
    ctx.lineWidth = s.beach + 2;
    ctx.strokeStyle = "#3d8fb0"; // shallow water
    ctx.stroke(s.centre);
    texturedStroke(ctx, sc, scale, "sand", "#d9c08c", s.centre, s.beach - 4);
    texturedStroke(ctx, sc, scale, "verge", "#3a6330", s.centre, s.land);
  }
}

/** The verge (grass run-off between the track and the barrier). */
export function drawVerge(ctx, sc, theme, scale, geo) {
  const [name, color] = VERGE[theme];
  texturedFill(ctx, sc, scale, name, color, () => ctx.fill(geo.vergeBand, "evenodd"));
}

/** Fills a track surface: plain colour, then its texture as zoom allows. */
export function fillSurface(ctx, sc, scale, path, name, color, rule) {
  texturedFill(ctx, sc, scale, name, color, () => ctx.fill(path, rule));
}

/** Rubber on the racing line and darker, dirtier asphalt at the edges. Call after the asphalt. */
export function drawTrackWear(ctx, sc, geo) {
  ctx.save();
  ctx.clip(geo.trackBand, "evenodd");
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = "rgba(8,8,10,0.09)";
  for (const p of sc.rubber) ctx.stroke(p);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(60,48,30,0.18)";
  ctx.stroke(geo.edgeL);
  ctx.stroke(geo.edgeR);
  ctx.restore();
}

/** Barriers: a shadow on the ground, then a two-tone wall. */
export function drawBarriers(ctx, geo, px) {
  ctx.lineJoin = "round";
  ctx.save();
  ctx.translate(0.7, -0.7);
  ctx.lineWidth = Math.max(1.4, 3 * px);
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.stroke(geo.wallL);
  ctx.stroke(geo.wallR);
  ctx.restore();
  ctx.lineWidth = Math.max(0.9, 2.2 * px);
  ctx.strokeStyle = "#8f979f";
  ctx.stroke(geo.wallL);
  ctx.stroke(geo.wallR);
  ctx.lineWidth = Math.max(0.35, 0.8 * px);
  ctx.strokeStyle = "#e4e8ec";
  ctx.stroke(geo.wallL);
  ctx.stroke(geo.wallR);
}

export function drawGrid(ctx, sc, px) {
  ctx.lineWidth = Math.max(0.25, 1 * px);
  ctx.lineCap = "butt";
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.stroke(sc.grid);
}

function drawBlobs(ctx, b, scale, colors) {
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.fill(b.shadow);
  ctx.fillStyle = colors[0];
  ctx.fill(b.dark);
  ctx.fillStyle = colors[1];
  ctx.fill(b.mid);
  if (scale > 0.8) {
    ctx.fillStyle = colors[2];
    ctx.fill(b.light);
  }
}

/** Things standing up beside the track: trees, buildings, boats, rocks. After the barriers. */
export function drawDecor(ctx, sc, theme, scale) {
  const d = decor(sc, theme);
  if (d.city) {
    const c = d.city;
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fill(c.shadows);
    ["#4b5058", "#5d6168", "#6e6a63", "#3f444b"].forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fill(c.roofs[i]);
    });
    if (scale > 0.8) {
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.stroke(c.edges);
      ctx.fillStyle = "#8a9097";
      ctx.fill(c.units);
    }
  }
  if (d.trees) drawBlobs(ctx, d.trees, scale, ["#1d3a1a", "#2a4d22", "rgba(120,170,80,0.22)"]);
  if (d.rocks) drawBlobs(ctx, d.rocks, scale, ["#7a6247", "#8f7656", "rgba(255,235,200,0.25)"]);
  if (d.sea) {
    drawBlobs(ctx, d.sea.palms, scale, ["#2f5a26", "#3c6e2c", "rgba(170,210,110,0.25)"]);
    for (const b of d.sea.boats) {
      const cx = Math.cos(b.a), sy = Math.sin(b.a);
      // Wake behind, then the hull.
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      ctx.beginPath();
      ctx.moveTo(b.x - cx * b.l * 0.4, b.y - sy * b.l * 0.4);
      ctx.lineTo(b.x - cx * b.l * 2 - sy * b.l * 0.3, b.y - sy * b.l * 2 + cx * b.l * 0.3);
      ctx.lineTo(b.x - cx * b.l * 2 + sy * b.l * 0.3, b.y - sy * b.l * 2 - cx * b.l * 0.3);
      ctx.fill();
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.a);
      ctx.fillStyle = "#f4f4f2";
      ctx.beginPath();
      ctx.moveTo(b.l / 2, 0);
      ctx.quadraticCurveTo(b.l * 0.2, b.l * 0.2, -b.l / 2, b.l * 0.17);
      ctx.lineTo(-b.l / 2, -b.l * 0.17);
      ctx.quadraticCurveTo(b.l * 0.2, -b.l * 0.2, b.l / 2, 0);
      ctx.fill();
      ctx.fillStyle = "#3b6f8f";
      ctx.fillRect(-b.l * 0.2, -b.l * 0.08, b.l * 0.25, b.l * 0.16);
      ctx.restore();
    }
  }
}

/** Darker corners, on top of everything in the stage. Screen coordinates. */
export function drawVignette(ctx, w, h) {
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,0.35)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}
