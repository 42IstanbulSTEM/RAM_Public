// Draws a car from above as SVG, nose to the right. Every setup choice shows on it:
// wing size, speed trail (top speed), battery cells or intercoolers and flame (boost),
// sidewall colour (tyres), bumpers and outline (body).

export const TYRE_COLORS = { soft: "#e8403a", medium: "#f2c230", hard: "#f4f4f4", wet: "#2f86e8" };

const SHAPES = {
  formula: "M14 46 L40 40 L70 38 L92 30 L150 30 L170 40 L206 48 L206 62 L170 70 L150 80 L92 80 L70 72 L40 70 L14 64 Z",
  gt: "M18 34 Q20 24 40 22 L170 22 Q204 26 206 55 Q204 84 170 88 L40 88 Q20 86 18 76 Z",
  rally: "M22 30 Q22 20 34 20 L176 20 Q200 22 202 40 L202 70 Q200 88 176 90 L34 90 Q22 90 22 80 Z",
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
let seq = 0;

/**
 * look: { body, color, accent, pattern }, setup: car.json setup.
 * opts.flash: Set of parts to highlight ("wing", "trail", "boost", "tyres", "body").
 * opts.trail: { top (km/h), zeroTo100 (s) } draws speed lines behind the car.
 */
export function carSvg(look, number, s, opts = {}) {
  const clip = "car-clip-" + seq++, body = SHAPES[look.body] ?? SHAPES.formula, w = s.wing, f = look.body !== "gt" && look.body !== "rally";
  const fl = (k) => (opts.flash?.has(k) ? ' class="flash"' : "");
  let pattern = "";
  if (look.pattern === "stripe") pattern = `<rect x="0" y="48" width="220" height="14" fill="${look.accent}"/>`;
  if (look.pattern === "split") pattern = `<rect x="0" y="55" width="220" height="55" fill="${look.accent}"/>`;
  if (look.pattern === "chevron") pattern = `<path d="M60 0 L120 55 L60 110 L90 110 L150 55 L90 0 Z" fill="${look.accent}"/>`;

  let trail = "";
  if (opts.trail) {
    const len = Math.max(12, (opts.trail.top - 170) * 0.85), thick = 1.5 + Math.max(0, 3.6 - opts.trail.zeroTo100) * 2.2;
    trail = `<g${fl("trail")}>` + [30, 42, 55, 68, 80].map((y, i) => {
      const l = len * [0.7, 0.9, 1, 0.9, 0.7][i];
      return `<line x1="6" y1="${y}" x2="${6 - l}" y2="${y}" stroke="${look.accent}" stroke-opacity="${[0.35, 0.5, 0.65, 0.5, 0.35][i]}" stroke-width="${thick}" stroke-linecap="round"/>`;
    }).join("") + `</g>`;
  }

  let flame = "", coolers = "";
  if (s.boost === "overboost") {
    const size = 6 + (10 - s.rechargeS) * 3, x0 = f ? 14 : 18;
    flame = `<g${fl("boost")}><path d="M${x0} 49 Q${2 - size} 55 ${x0} 61 Z" fill="#ff8a1f"/><path d="M${x0} 52 Q${8 - size * 0.5} 55 ${x0} 58 Z" fill="#ffd54a"/></g>`;
    const top = f ? 31 : 23, bot = f ? 79 : 87;
    coolers = `<g${fl("boost")}><rect x="96" y="${top - size * 0.45}" width="28" height="${size * 0.9}" rx="3" fill="#9aa1aa" stroke="#1a1d22" stroke-width="1.5"/>
      <rect x="96" y="${bot - size * 0.45}" width="28" height="${size * 0.9}" rx="3" fill="#9aa1aa" stroke="#1a1d22" stroke-width="1.5"/></g>`;
  }

  const wp = f ? [[42, 22], [42, 76], [160, 18], [160, 80]] : [[44, 14], [44, 84], [150, 14], [150, 84]], ww = f ? 26 : 28;
  const tc = TYRE_COLORS[s.tyres] ?? "#888";
  const wheels = `<g${fl("tyres")}>` + wp.map(([x, y]) => `<rect x="${x}" y="${y}" width="${ww}" height="12" rx="3" fill="#111"/><rect x="${x + 3}" y="${y + 4.5}" width="${ww - 6}" height="3" rx="1.5" fill="${tc}"/>`).join("") + `</g>`;

  const rh = 28 + w * 5.2, rx = f ? 2 : 8, rwid = 5 + w * 0.9, rc = f ? look.accent : "#1a1a1a", fh = 24 + w * 4.6;
  const wings = `<g${fl("wing")}><rect x="${rx}" y="${55 - rh / 2}" width="${rwid}" height="${rh}" rx="2" fill="${rc}"/>`
    + (w >= 6 ? `<rect x="${rx + rwid + 2}" y="${55 - rh / 2 + 5}" width="3" height="${rh - 10}" rx="1.5" fill="${rc}" opacity=".85"/>` : "")
    + (f ? `<rect x="${203 - w * 0.4}" y="${55 - fh / 2}" width="${5 + w * 0.7}" height="${fh}" rx="2" fill="${look.color}" stroke="#1a1d22" stroke-width="1"/>`
         : `<rect x="${203 - w * 0.3}" y="${55 - fh / 2 - 8}" width="${3 + w * 0.6}" height="${fh + 16}" rx="1.5" fill="#1a1a1a"/>`) + `</g>`;

  const sw = s.body === "reinforced" ? 4.5 : s.body === "standard" ? 1.5 : 0;
  let armour = "";
  if (s.body === "reinforced") armour = `<rect x="${f ? 197 : 199}" y="38" width="9" height="34" rx="3" fill="#2b2f35"/><rect x="${f ? 12 : 17}" y="38" width="8" height="34" rx="3" fill="#2b2f35"/>
      <rect x="60" y="${f ? 37 : 19}" width="${f ? 30 : 100}" height="5" rx="2" fill="#2b2f35"/><rect x="60" y="${f ? 68 : 86}" width="${f ? 30 : 100}" height="5" rx="2" fill="#2b2f35"/>`;
  if (s.body === "light") armour = `<ellipse cx="${f ? 80 : 60}" cy="55" rx="6" ry="3.5" fill="#000" opacity=".28"/><ellipse cx="${f ? 140 : 160}" cy="55" rx="6" ry="3.5" fill="#000" opacity=".28"/>`;

  let cells = "";
  if (s.boost === "hybrid") {
    const n = Math.max(2, Math.round(s.batteryKJ / 200)), cx = f ? 70 : 52;
    cells = `<g${fl("boost")}>` + Array.from({ length: n }, (_, i) => `<rect x="${cx + (i % 3) * 9}" y="${i < 3 ? 47 : 56}" width="7" height="7" rx="1.5" fill="#39d0ff" stroke="#0b5470" stroke-width="1"/>`).join("") + `</g>`;
  }

  const cockpit = f ? `<ellipse cx="112" cy="55" rx="16" ry="9" fill="#0d1116"/>` : `<rect x="92" y="34" width="44" height="42" rx="8" fill="#0d1116" opacity=".85"/>`;
  const nx = f ? 160 : 76;
  return `<defs><clipPath id="${clip}"><path d="${body}"/></clipPath></defs>${trail}${flame}${wheels}${wings}${coolers}
    <g${fl("body")}><path d="${body}" fill="${look.color}" stroke="#1a1d22" stroke-width="${sw}"/><g clip-path="url(#${clip})">${pattern}</g>${armour}</g>${cells}${cockpit}
    <circle cx="${nx}" cy="55" r="11" fill="#fff"/><text x="${nx}" y="59.5" text-anchor="middle" font-family="Arial Narrow, sans-serif" font-weight="700" font-size="13" fill="#111">${esc(number)}</text>`;
}
