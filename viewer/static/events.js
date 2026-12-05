// Race events, worked out once per replay: overtakes, hard hits, cars out, fastest laps, finishes.
// Shown as a feed on the track and as marks on the timeline.

const F = { CP: 4, STATE: 5, DAMAGE: 7 };
const SAMPLE = 10; // frames between order checks (0.5 s)
const HIT = 0.05; // damage in one frame that counts as a hard hit

/**
 * `order(frame)` gives the car ids in race order at a frame (the viewer's standings).
 * Returns events sorted by frame: { frame, kind, text, ids }.
 */
export function computeEvents(replay, tele, order, statusName) {
  const { frames, cars, results } = replay;
  const name = (id) => cars[id].name;
  const events = [];
  const status = new Map(results.map((r) => [r.id, r]));

  for (let k = 1; k < frames.length; k++) {
    for (const c of cars) {
      const a = frames[k - 1][c.id], b = frames[k][c.id];
      if (a[F.STATE] === 0 && b[F.STATE] === 2) {
        events.push({ frame: k, kind: "out", ids: [c.id], text: `${name(c.id)} yarış dışı: ${statusName(status.get(c.id)?.status ?? "")}` });
      } else if (a[F.STATE] === 0 && b[F.STATE] === 1) {
        const pos = status.get(c.id)?.position;
        events.push({ frame: k, kind: "finish", ids: [c.id], text: `${name(c.id)} bitirdi${pos ? `: ${pos}.` : ""}` });
      } else if (a[F.STATE] === 0 && (b[F.DAMAGE] ?? 0) - (a[F.DAMAGE] ?? 0) >= HIT) {
        events.push({ frame: k, kind: "hit", ids: [c.id], text: `${name(c.id)} sert çarptı (hasar %${Math.round((b[F.DAMAGE] ?? 0) * 100)})` });
      }
    }
  }

  // Fastest laps: each time someone beats the fastest lap so far.
  if (tele) {
    const laps = tele.cars.flatMap((c) => c.laps.filter((l) => l.time !== null).map((l) => ({ id: c.id, end: l.end, time: l.time, lap: l.lap })));
    laps.sort((a, b) => a.end - b.end);
    let best = Infinity;
    for (const l of laps) {
      if (l.time < best - 1e-9) {
        best = l.time;
        events.push({ frame: l.end, kind: "fastest", ids: [l.id], text: `${name(l.id)} en hızlı tur: ${l.time.toFixed(2)} sn (tur ${l.lap})` });
      }
    }
  }

  // Overtakes: a car that was behind another and stays ahead of it for two checks in a row.
  if (cars.length > 1) {
    const samples = [];
    for (let k = 0; k < frames.length; k += SAMPLE) samples.push([k, order(k)]);
    const rank = (list) => new Map(list.map((id, i) => [id, i]));
    for (let s = 2; s < samples.length; s++) {
      const [k] = samples[s - 1];
      const before = rank(samples[s - 2][1]), now = rank(samples[s - 1][1]), after = rank(samples[s][1]);
      for (const a of cars) for (const b of cars) {
        if (a.id === b.id) continue;
        const racing = frames[k][a.id][F.STATE] === 0 && frames[k][b.id][F.STATE] === 0;
        if (!racing || k < 40) continue; // the start is a scramble, not overtakes
        if (before.get(a.id) > before.get(b.id) && now.get(a.id) < now.get(b.id) && after.get(a.id) < after.get(b.id)) {
          // Written without Turkish suffixes after names, which change with each name.
          const lead = now.get(a.id) === 0 ? " · artık lider" : "";
          events.push({ frame: k, kind: "pass", ids: [a.id, b.id], text: `${name(a.id)} geçti: ${name(b.id)}${lead}` });
        }
      }
    }
  }
  return events.sort((x, y) => x.frame - y.frame);
}

export const EVENT_COLORS = { pass: "#e6edf3", hit: "#ff9f43", out: "#ff4d4d", fastest: "#c77dff", finish: "#4cd964" };
const ICON = { pass: "⇄", hit: "!", out: "✕", fastest: "◷", finish: "⚑" };

/** The last few events up to this frame, newest first, that happened in the last `window` frames. */
export function recentEvents(events, frame, window = 140, max = 4) {
  const out = [];
  for (let i = events.length - 1; i >= 0 && out.length < max; i--) {
    const e = events[i];
    if (e.frame > frame) continue;
    if (frame - e.frame > window) break;
    out.push(e);
  }
  return out;
}

export function feedHtml(list, frame, color, esc) {
  return list.map((e) => {
    const age = Math.min(1, (frame - e.frame) / 140);
    const sw = e.ids.map((id) => `<i style="background:${color(id)}"></i>`).join("");
    return `<div class="ev ${e.kind}" style="opacity:${(1 - age * 0.75).toFixed(2)}"><b style="color:${EVENT_COLORS[e.kind]}">${ICON[e.kind]}</b>${sw}<span>${esc(e.text)}</span></div>`;
  }).join("");
}

/** Marks on the timeline, one per event that matters (not every overtake when there are many). */
export function marksHtml(events, total) {
  const keep = events.filter((e) => e.kind !== "pass" || events.filter((x) => x.kind === "pass").length <= 40);
  return keep.map((e) =>
    `<button class="mark ${e.kind}" style="left:${((100 * e.frame) / Math.max(1, total - 1)).toFixed(2)}%;background:${EVENT_COLORS[e.kind]}" data-frame="${e.frame}" title="${e.text.replace(/"/g, "&quot;")}"></button>`).join("");
}
