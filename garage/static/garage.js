// Race Against Machine garage. Plain JavaScript, no build step.
// Loads the bot's car.json, lets the participant change it, shows estimates from the
// server (which uses the engine), and saves car.json back into the bot folder.

import { carSvg, TYRE_COLORS } from "./car.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fx = (v, d = 0) => Number(v).toFixed(d);
const sgn = (v, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v).toFixed(d);

const DEFAULT = { wing: 5, gearing: 3.9, boost: "hybrid", batteryKJ: 740, rechargeS: 10, tyres: "medium", body: "standard" };
const DEFAULT_LOOK = { body: "formula", color: "#1f5fd6", accent: "#ffffff", pattern: "stripe" };
const PRESETS = {
  "Dengeli": {},
  "Düşük sürtünme": { wing: 2, gearing: 3.6 },
  "Yüksek basınç": { wing: 9, gearing: 4.3 },
  "Sıralama özel": { tyres: "soft", boost: "overboost", rechargeS: 8 },
  "Uzun yarış": { tyres: "hard", wing: 4 },
  "Kavgacı": { body: "reinforced", tyres: "hard" },
};
const BOOSTS = {
  hybrid: ["Hibrit batarya", "Fren yaptıkça dolar. Şarj varken istediğin an boost."],
  overboost: ["Overboost", "3 saniye %35 fazla güç, sonra kendi kendine dolar."],
};
const TYRES = {
  soft: ["Yumuşak", "En çok tutuş. Yaklaşık 5 km sonra biter."],
  medium: ["Orta", "Arada. Yaklaşık 8 km."],
  hard: ["Sert", "Biraz daha az tutuş. Yaklaşık 14 km dayanır."],
  wet: ["Yağmur", "Yağmur için. Kuru pistte yavaş."],
};
const BODIES = {
  light: ["Hafif", "10 kg daha hafif. Küçük çarpmalarda bile hasar alır."],
  standard: ["Standart", "Normal ağırlık ve dayanıklılık."],
  reinforced: ["Güçlendirilmiş", "18 kg daha ağır. Darbelere çok daha dayanıklı, temasta üstün gelir."],
};

let car = { name: "", number: 7, look: { ...DEFAULT_LOOK }, setup: { ...DEFAULT } };
let tyreKeys = ["soft", "medium", "hard"];
let prev = null, dirty = false, estimateSeq = 0, last = null;

// ---------- load ----------
const info = await (await fetch("api/car")).json();
$("where").textContent = `${info.botName} · ${info.folder}`;
tyreKeys = info.tyres;
if (info.saved) {
  const s = info.saved;
  car = {
    name: s.name ?? info.botName, number: s.number ?? 7,
    look: { ...DEFAULT_LOOK, ...s.look }, setup: { ...DEFAULT, ...s.setup },
  };
  setStatus("Kaydedilmiş car.json yüklendi.", "");
} else {
  car.name = info.botName.slice(0, 20);
  setStatus(info.problem ?? "Bu botun henüz car.json dosyası yok. Dengeli ayarla başlıyor.", info.problem ? "bad" : "");
}

function setStatus(text, cls) {
  $("status").textContent = text;
  $("status").className = "status " + cls;
}
function changed() {
  dirty = true;
  setStatus("Kaydedilmemiş değişiklikler var.", "warn");
  update();
}

// ---------- choices ----------
function cards(key, opts, value) {
  return `<div class="parts" role="group">` + Object.entries(opts)
    .filter(([v]) => key !== "tyres" || tyreKeys.includes(v))
    .map(([v, [label, text]]) => `<button type="button" class="part" data-key="${key}" data-v="${v}" aria-pressed="${value === v}"><b>${label}</b><span>${text}</span></button>`)
    .join("") + `</div>`;
}
function slider(key, label, min, max, step, unit, digits, ends, value) {
  return `<div class="slider"><span class="name">${label}</span><output id="o-${key}">${fx(value, digits)} ${unit}</output>
    <input type="range" data-key="${key}" data-unit="${unit}" data-digits="${digits}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${label}">
    <span class="ends"><span>${ends[0]}</span><span>${ends[1]}</span></span></div>`;
}
function renderChoices() {
  const s = car.setup, L = car.look;
  $("choices").innerHTML = `
    <div class="choice"><div class="head"><h2>Kanat</h2><span class="step">1 / 5</span></div>
      <p class="trade">Daha çok kanat: <b>virajda daha hızlı</b>, düzlükte daha yavaş.</p>
      ${slider("wing", "Kanat açısı", 0, 10, 1, "/10", 0, ["Son hız", "Viraj tutuşu"], s.wing)}
      <p class="live" id="l-wing"></p></div>
    <div class="choice"><div class="head"><h2>Vites oranı</h2><span class="step">2 / 5</span></div>
      <p class="trade">Kısa vites: <b>daha hızlı kalkış</b>, ama motor devir sınırına daha erken gelir.</p>
      ${slider("gearing", "Son dişli oranı", 3.4, 4.4, 0.05, ":1", 2, ["Uzun: son hız", "Kısa: hızlanma"], s.gearing)}
      <p class="live" id="l-gearing"></p></div>
    <div class="choice"><div class="head"><h2>Boost</h2><span class="step">3 / 5</span></div>
      ${cards("boost", BOOSTS, s.boost)}
      ${s.boost === "hybrid"
        ? `<p class="trade">Büyük batarya: <b>daha uzun boost</b>, daha ağır araba.</p>${slider("batteryKJ", "Batarya boyutu", 400, 1200, 20, "kJ", 0, ["Hafif", "Uzun boost"], s.batteryKJ)}`
        : `<p class="trade">Hızlı dolum: <b>daha sık boost</b>, ama büyüyen soğutucu son hızı düşürür.</p>${slider("rechargeS", "Dolma süresi", 6, 10, 0.5, "sn", 1, ["6 sn'de bir, araba yavaş", "10 sn'de bir, tam hız"], s.rechargeS)}`}
      <p class="live" id="l-boost"></p></div>
    <div class="choice"><div class="head"><h2>Lastik</h2><span class="step">4 / 5</span></div>
      <p class="trade">Yumuşak lastik: <b>daha çok tutuş</b>, daha çabuk aşınma. Sıralama 2 tur, final 3 tur.</p>
      ${cards("tyres", TYRES, s.tyres)}</div>
    <div class="choice"><div class="head"><h2>Gövde</h2><span class="step">5 / 5</span></div>
      <p class="trade">Sağlam gövde: finalde <b>çarpışmaya dayanır</b>, ama her yerde ağırdır.</p>
      ${cards("body", BODIES, s.body)}</div>
    <div class="choice"><details><summary>Görünüm <span class="note" style="text-transform:none;letter-spacing:0;font-family:var(--f-body)">sadece görüntü, hıza etkisi yok</span></summary>
      <div class="fields">
        <div class="field wide"><label for="f-name">Takım adı</label><input id="f-name" type="text" maxlength="20" value="${esc(car.name)}"></div>
        <div class="field"><label for="f-number">Numara</label><input id="f-number" type="number" min="1" max="99" value="${car.number}"></div>
        <div class="field"><label for="f-body">Kasa</label><select id="f-body">${["formula", "gt", "rally"].map((b) => `<option value="${b}" ${L.body === b ? "selected" : ""}>${{ formula: "Formula", gt: "GT", rally: "Ralli" }[b]}</option>`).join("")}</select></div>
        <div class="field"><label for="f-color">Ana renk</label><input id="f-color" type="color" value="${L.color}"></div>
        <div class="field"><label for="f-accent">İkinci renk</label><input id="f-accent" type="color" value="${L.accent}"></div>
        <div class="field wide"><span class="lbl">Desen</span><div class="seg" id="f-pattern">${["solid", "stripe", "split", "chevron"].map((p) => `<button type="button" data-v="${p}" aria-pressed="${L.pattern === p}">${{ solid: "Düz", stripe: "Şerit", split: "İkiye bölünmüş", chevron: "Ok" }[p]}</button>`).join("")}</div></div>
      </div></details></div>`;
  $("f-name").oninput = (e) => { car.name = e.target.value; changed(); };
  $("f-number").oninput = (e) => { car.number = Math.max(1, Math.min(99, parseInt(e.target.value) || 1)); changed(); };
  $("f-body").onchange = (e) => { car.look.body = e.target.value; changed(); };
  $("f-color").oninput = (e) => { car.look.color = e.target.value; changed(); };
  $("f-accent").oninput = (e) => { car.look.accent = e.target.value; changed(); };
  $("f-pattern").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    car.look.pattern = b.dataset.v;
    for (const x of $("f-pattern").children) x.setAttribute("aria-pressed", x === b);
    changed();
  };
}
$("choices").addEventListener("input", (e) => {
  const el = e.target; if (el.type !== "range") return;
  car.setup[el.dataset.key] = parseFloat(el.value);
  $("o-" + el.dataset.key).textContent = `${fx(el.value, +el.dataset.digits)} ${el.dataset.unit}`;
  changed();
});
$("choices").addEventListener("click", (e) => {
  const b = e.target.closest("button.part"); if (!b) return;
  car.setup[b.dataset.key] = b.dataset.v;
  renderChoices(); changed();
});
$("presets").innerHTML = `<span class="lbl">Hazır ayar</span>` + Object.keys(PRESETS).map((n) => `<button class="chip" type="button" data-preset="${esc(n)}">${esc(n)}</button>`).join("");
$("presets").addEventListener("click", (e) => {
  const b = e.target.closest("[data-preset]"); if (!b) return;
  car.setup = { ...DEFAULT, ...PRESETS[b.dataset.preset] };
  renderChoices(); changed();
});

// ---------- car.json ----------
function carJson() {
  const s = car.setup, setup = { wing: s.wing, gearing: s.gearing, boost: s.boost };
  if (s.boost === "hybrid") setup.batteryKJ = s.batteryKJ; else setup.rechargeS = s.rechargeS;
  setup.tyres = s.tyres; setup.body = s.body;
  const out = { name: car.name.trim() || undefined, number: car.number, look: car.look, setup };
  if (!out.name) delete out.name;
  return out;
}
$("save").addEventListener("click", async () => {
  const res = await fetch("api/car", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(carJson()) });
  const body = await res.json();
  if (res.ok) { dirty = false; setStatus("Kaydedildi: " + body.saved, "good"); }
  else setStatus("Kaydedilemedi: " + body.errors.join(" · "), "bad");
});
addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });

// ---------- read-out ----------
let raf = 0;
function update() { cancelAnimationFrame(raf); raf = requestAnimationFrame(updateNow); }
function updateNow() {
  const c = car.setup;
  const flash = new Set();
  if (prev) {
    if (c.wing !== prev.wing) flash.add("wing").add("trail");
    if (c.gearing !== prev.gearing) flash.add("trail");
    if (c.boost !== prev.boost || c.batteryKJ !== prev.batteryKJ || c.rechargeS !== prev.rechargeS) flash.add("boost").add("trail");
    if (c.tyres !== prev.tyres) flash.add("tyres");
    if (c.body !== prev.body) flash.add("body");
  }
  prev = { ...c };
  drawCar(flash);
  $("car-tags").innerHTML = [
    `Kanat ${c.wing}/10`, `${c.gearing >= 4.05 ? "Kısa" : c.gearing <= 3.75 ? "Uzun" : "Orta"} vites`,
    c.boost === "hybrid" ? `Hibrit ${c.batteryKJ} kJ` : `${fx(c.rechargeS + 3, 1)} sn'de bir overboost`,
    `<i style="background:${TYRE_COLORS[c.tyres] ?? "#888"}"></i>${(TYRES[c.tyres] ?? [c.tyres])[0]} lastik`, `${BODIES[c.body][0]} gövde`,
  ].map((t) => `<span>${t}</span>`).join("");
  $("json").textContent = JSON.stringify(carJson(), null, 2);
  requestEstimate();
}
function drawCar(flash) {
  const trail = last ? { top: last.stats.topBoost, zeroTo100: last.stats.zeroTo100 } : null;
  $("car-big").innerHTML = carSvg(car.look, car.number, car.setup, { flash, trail });
}

let timer = 0;
function requestEstimate() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const seq = ++estimateSeq;
    const res = await fetch("api/estimate", { method: "POST", body: JSON.stringify(carJson().setup) });
    const e = await res.json();
    if (seq !== estimateSeq) return;
    last = e;
    showEstimate(e);
    drawCar(new Set());
  }, 120);
}
function showEstimate(e) {
  const s = e.stats, b = e.baseStats, c = car.setup;
  $("l-wing").textContent = `Son hız ${fx(s.top)} km/sa · 200 km/sa'de tutuş ${fx(s.gripFast, 2)}× asfalt`;
  $("l-gearing").textContent = `0–100 km/sa: ${fx(s.zeroTo100, 2)} sn · devir sınırı ${fx(s.revLimit)} km/sa`;
  $("l-boost").textContent = c.boost === "hybrid"
    ? `Dolu bataryayla ${fx(s.boostSeconds, 1)} sn boost · araba ${fx(s.mass)} kg`
    : `Son hız ${fx(s.top)} km/sa (Dengeliye göre ${sgn(s.top - b.top, 0)}) · ${fx(s.boostEvery, 1)} sn'de bir boost`;
  const rows = [
    ["Son hız", s.top, b.top, "km/sa", 0, 1], ["Boost ile son hız", s.topBoost, b.topBoost, "km/sa", 0, 1],
    ["0–100 km/sa", s.zeroTo100, b.zeroTo100, "sn", 2, -1], ["200 km/sa'de tutuş", s.gripFast, b.gripFast, "×", 2, 1],
    ["Lastik ömrü", s.tyreLifeKm, b.tyreLifeKm, "km", 0, 1], ["15 m/sn'de dayanılan duvar darbesi", s.hitsSurvived, b.hitsSurvived, "", 1, 1],
    ["Ağırlık", s.mass, b.mass, "kg", 0, -1],
  ];
  $("stats").innerHTML = rows.map(([label, v, base, unit, d, dir]) => {
    const diff = v - base, eps = Math.pow(10, -d) / 2, cls = Math.abs(diff) < eps ? "" : diff * dir > 0 ? "good" : "bad";
    return `<div class="stat"><span>${label}</span><b>${fx(v, d)} ${unit}</b><em class="${cls}">${Math.abs(diff) < eps ? "aynı" : sgn(diff, d)}</em></div>`;
  }).join("");
  const cell = (v, dd) => `<td class="num">${fx(v, 1)} sn<small class="${Math.abs(dd) < 0.05 ? "" : dd < 0 ? "good" : "bad"}">${Math.abs(dd) < 0.05 ? "aynı" : sgn(dd, 1) + " sn"}</small></td>`;
  $("laps").innerHTML = e.tracks.map((t) => `<tr><td><b>${t.name}</b><span>${fx(t.km, 1)} km · ${t.blurb}</span></td>${cell(t.quali, t.quali - t.baseQuali)}${cell(t.final, t.final - t.baseFinal)}</tr>`).join("");
  const notes = e.errors.map((x) => `<li class="error">${esc(x)}</li>`);
  const longest = Math.max(...e.tracks.map((t) => t.km));
  if (s.tyreLifeKm < longest * 3) notes.push(`<li>${(TYRES[c.tyres] ?? [c.tyres])[0]} lastik, ${fx(longest, 1)} km'lik pistte 3 turluk final bitmeden aşınır.</li>`);
  if (s.topBoost >= s.revLimit - 0.5) notes.push(`<li>Boost ile devir sınırına (${fx(s.revLimit)} km/sa) geliyorsun. Daha uzun vites bu hızı kullanır.</li>`);
  $("checks").innerHTML = notes.join("");
}

// ---------- quick race ----------
// Opens the race page (the viewer in garage mode). It starts a race with the car on screen,
// and has "Yeni yarış" to race again.
$("race").addEventListener("click", () => {
  const q = new URLSearchParams({ garage: "1", start: "1", rivals: $("rivals").value, car: JSON.stringify(carJson()) });
  window.open("viewer/?" + q, "_blank");
  $("race-status").textContent = "Yarış sayfası yeni sekmede açıldı.";
});

renderChoices();
updateNow();
