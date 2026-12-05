// Code editor beside the 2D race (npm run dev <bot folder>). Bundled by serve.ts into /editor.js.
// Saving only writes the file. "Derle ve yarıştır" saves, builds, races, and plays the new race.

import { basicSetup, EditorView } from "codemirror";
import { Compartment, EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, keymap, type DecorationSet } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { oneDark } from "@codemirror/theme-one-dark";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { rust } from "@codemirror/lang-rust";
import { go } from "@codemirror/lang-go";
import { findErrorLine } from "./errors.ts";

interface Bot { name: string; folder: string; language?: string; entry?: string; files: string[] }
interface Run { seed: string; time: number | null; status: string; position: number; at: string }
interface BenchRow { seed: string; status: string; time: number | null; reference: number | null; score: number }
interface Bench { ok: boolean; build?: string; score: number; finished: number; rows: BenchRow[]; at: string }
interface RaceResult {
  ok: boolean;
  seed?: string;
  previous?: Run | null;
  best?: Run | null;
  build?: string;
  error?: string;
  replay?: string;
  results?: { position: number; status: string; finishTime: number | null; name: string; you: boolean }[];
  log?: string[];
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function language(path: string): Extension {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (ext === ".py") return python();
  if ([".js", ".mjs", ".cjs", ".json"].includes(ext)) return javascript();
  if (ext === ".ts") return javascript({ typescript: true });
  if ([".c", ".h", ".cc", ".cpp", ".hpp"].includes(ext)) return cpp();
  if (ext === ".java") return java();
  if (ext === ".rs") return rust();
  if (ext === ".go") return go();
  return [];
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const STATUS: Record<string, string> = {
  finished: "bitirdi", timeout: "süre aşımı", invalid: "geçersiz çıktı", crashed: "çöktü",
  stalled: "takıldı", wrecked: "hurda", unfinished: "bitiremedi",
};

/** How this race compares with the last one on the same track, and the best there. */
function compare(time: number | null, previous: Run | null, best: Run | null): string {
  if (!previous) return `\n<span class="muted">Bu pistte ilk denemen. Kodu değiştirip aynı pistte tekrar yarıştır: önceki denemen hayalet olur.</span>`;
  const was = previous.time;
  let line = "\n";
  if (time !== null && was !== null) {
    const d = time - was;
    line += `<span class="${d <= 0 ? "ok" : "bad"}">${d <= 0 ? "▲" : "▼"} ${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d).toFixed(2)} sn</span> <span class="muted">önceki denemene göre (${was.toFixed(2)} sn)</span>`;
  } else if (time !== null) {
    line += `<span class="ok">▲ Bu sefer bitirdin.</span> <span class="muted">Önceki denemen bitirememişti.</span>`;
  } else {
    line += `<span class="bad">▼ Önceki denemen bitirmişti (${was?.toFixed(2)} sn).</span>`;
  }
  if (best?.time != null && time !== null && time <= best.time) line += `  <span class="ok">bu pistteki en iyin</span>`;
  else if (best?.time != null) line += `  <span class="muted">en iyin ${best.time.toFixed(2)} sn</span>`;
  return line;
}

const markError = StateEffect.define<number | null>();
/** The line marked red after a crash, until the code changes. */
const errorLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    if (tr.docChanged) return Decoration.none;
    for (const e of tr.effects) {
      if (e.is(markError)) deco = e.value === null ? Decoration.none : Decoration.set([Decoration.line({ class: "cm-error-line" }).range(e.value)]);
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const TIPS = [
  "Aynı pistte tekrar yarıştır: önceki denemen yarı saydam bir hayalet olur, üstte farkını görürsün.",
  "Botun stderr'e \"@ dot x y\" ya da \"@ line x1 y1 x2 y2\" yazarsa pistte çizilir. say ile arabanın yanında yazı çıkar.",
  "\"Antrenman: 10 pist\" botunu sıralama turları gibi puanlar. Başlangıç botu 100 alır.",
  "Bir arabaya tıkla ya da 1–9'a bas: sağda tur ve sektör süreleri, turdaki hız grafiği çıkar. H ile yolu hıza göre renklenir.",
  "Gerçek sıralama pistleri gizli: tek bir pistte değil, birçok pistte iyi sürmek önemli.",
  "Bitiremediğin her sıralama pisti 0 puan. Hızdan önce güvenilirlik.",
  "Yardım için ? tuşuna bas.",
];

export async function startEditor(bot: Bot) {
  const panel = $("code"), toggle = $<HTMLButtonElement>("code-toggle"), main = document.querySelector("main")!;
  const fileSel = $<HTMLSelectElement>("code-file"), status = $("code-status"), out = $("code-out");
  const splitter = $("splitter");
  const show = (on: boolean) => {
    panel.hidden = !on;
    splitter.hidden = !on;
    main.classList.toggle("coding", on);
    toggle.classList.toggle("on", on);
    dispatchEvent(new Event("resize")); // the race canvas gets narrower or wider
  };
  toggle.hidden = false;
  toggle.onclick = () => show(panel.hidden);
  // Drag the splitter to give the editor or the race more room; remembered in this browser.
  try { const w = localStorage.getItem("ram-code-w"); if (w) main.style.setProperty("--code-w", w); } catch {}
  splitter.onpointerdown = (e) => {
    splitter.setPointerCapture(e.pointerId);
    splitter.classList.add("dragging");
    const move = (ev: PointerEvent) => {
      const px = Math.max(320, Math.min(window.innerWidth - 640, ev.clientX - main.getBoundingClientRect().left));
      main.style.setProperty("--code-w", `${px}px`);
      dispatchEvent(new Event("resize"));
    };
    const up = () => {
      splitter.classList.remove("dragging");
      splitter.removeEventListener("pointermove", move);
      try { localStorage.setItem("ram-code-w", main.style.getPropertyValue("--code-w")); } catch {}
    };
    splitter.addEventListener("pointermove", move);
    splitter.addEventListener("pointerup", up, { once: true });
  };
  show(true);
  $("bot-name").textContent = bot.name;

  let current = "";
  let saved = "";
  const lang = new Compartment();
  const view = new EditorView({
    parent: $("code-editor"),
    state: EditorState.create({
      extensions: [
        basicSetup, oneDark, keymap.of([indentWithTab]), lang.of([]), errorLine,
        EditorView.theme({ ".cm-line.cm-error-line": { backgroundColor: "rgba(255, 80, 70, 0.30) !important", boxShadow: "inset 3px 0 0 #ff5046" } }),
        keymap.of([
          { key: "Mod-s", preventDefault: true, run: () => (void save(), true) },
          { key: "Mod-Enter", preventDefault: true, run: () => (void race(), true) },
        ]),
        EditorView.updateListener.of((u) => { if (u.docChanged) setStatus(); }),
      ],
    }),
  });
  function setStatus() {
    const dirty = view.state.doc.toString() !== saved;
    status.textContent = dirty ? "kaydedilmedi" : "kaydedildi";
    status.className = dirty ? "dirty" : "muted";
  }
  const setDoc = (text: string, path: string) =>
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, effects: lang.reconfigure(language(path)) });

  /** A link to the line an error points to; when that file is open, the line is marked at once. */
  function errorLink(text: string): string {
    const at = findErrorLine(text, bot.files);
    if (!at) return "";
    if (at.file === current) setTimeout(() => goToLine(at.line), 0);
    return `\n<button class="link" data-goto="${esc(at.file)}" data-line="${at.line}">→ ${esc(at.file)}, satır ${at.line}</button>`;
  }

  function goToLine(n: number) {
    const doc = view.state.doc;
    const line = doc.line(Math.max(1, Math.min(doc.lines, n)));
    view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true, effects: markError.of(line.from) });
    view.focus();
  }

  async function open(path: string) {
    if (current && view.state.doc.toString() !== saved && !confirm(`${current} kaydedilmedi. Değişiklikler kaybolsun mu?`)) {
      fileSel.value = current;
      return;
    }
    const { content } = (await (await fetch(`api/bot/file?path=${encodeURIComponent(path)}`)).json()) as { content: string };
    current = path;
    saved = content;
    setDoc(content, path);
    setStatus();
  }

  async function save(): Promise<boolean> {
    const content = view.state.doc.toString();
    const r = await fetch("api/bot/file", { method: "POST", body: JSON.stringify({ path: current, content }) });
    if (!r.ok) {
      out.innerHTML = `<span class="bad">Kaydedilemedi: ${esc(((await r.json()) as { error: string }).error)}</span>`;
      return false;
    }
    saved = content;
    setStatus();
    return true;
  }

  const raceBtn = $<HTMLButtonElement>("code-race");
  async function race() {
    if (raceBtn.disabled) return;
    if (!(await save())) return;
    raceBtn.disabled = true;
    raceBtn.textContent = "Yarış sürüyor…";
    out.className = "";
    out.innerHTML = `<span class="muted">Derleniyor ve yarış koşuluyor…</span>`;
    try {
      const res = await fetch("api/bot/race", {
        method: "POST",
        body: JSON.stringify({ rivals: Number($<HTMLSelectElement>("code-rivals").value), seed: seedBox.value.trim() }),
      });
      const r = (await res.json()) as RaceResult;
      if (r.error) throw new Error(r.error);
      // Keep the track, so the next race after a code change is on the same one.
      if (r.seed) seedBox.value = r.seed;
      if (!r.ok) {
        out.innerHTML = `<span class="bad">Derleme hatası</span>${errorLink(r.build ?? "")}\n\n${esc(r.build ?? "")}`;
        return;
      }
      const rows = (r.results ?? []).sort((a, b) => a.position - b.position).map((x) => {
        const time = x.finishTime != null ? `${x.finishTime.toFixed(3)} sn` : (STATUS[x.status] ?? x.status);
        const line = `${x.position}. ${x.name}  ${time}`;
        return x.you ? `<span class="you">${esc(line)}  ← sen</span>` : esc(line);
      });
      const me = r.results?.find((x) => x.you);
      const head = me?.status === "finished"
        ? `<span class="ok">Bitirdin: ${me.position}. sıra</span>`
        : `<span class="bad">Botun yarışı bitiremedi: ${esc(STATUS[me?.status ?? ""] ?? me?.status ?? "?")}</span>`;
      const log = (r.log ?? []).slice(-60).map(esc).join("\n");
      const where = me?.status === "finished" ? "" : errorLink((r.log ?? []).join("\n"));
      out.innerHTML = `${head}${where}${compare(me?.finishTime ?? null, r.previous ?? null, r.best ?? null)}\n\n${rows.join("\n")}\n\n<span class="muted">Botunun stderr çıktısı (son satırlar):</span>\n${log || '<span class="muted">(boş)</span>'}`;
      dispatchEvent(new CustomEvent("ram:replay", { detail: r.replay }));
    } catch (e) {
      out.innerHTML = `<span class="bad">Yarış koşulamadı: ${esc((e as Error).message)}</span>`;
    } finally {
      raceBtn.disabled = false;
      raceBtn.textContent = "Derle ve yarıştır";
    }
  }

  // The track: "Yeni pist" makes a random one and shows it; races run on the one in the box.
  const seedBox = $<HTMLInputElement>("code-seed");
  async function showTrack(seed: string) {
    const res = await fetch(`api/bot/track?seed=${encodeURIComponent(seed)}`);
    const r = await res.json();
    if (!res.ok) {
      out.innerHTML = `<span class="bad">${esc(r.error)}</span>`;
      return;
    }
    dispatchEvent(new CustomEvent("ram:preview", { detail: r }));
    out.className = "muted";
    out.textContent = `Pist ${seed}. "Derle ve yarıştır" bu pistte koşar. Kutuyu boşaltırsan her yarışta yeni bir pist gelir.`;
  }
  $("code-new-track").onclick = () => {
    seedBox.value = Math.random().toString(36).slice(2, 8);
    void showTrack(seedBox.value);
  };
  $("code-show-track").onclick = () => { if (seedBox.value.trim()) void showTrack(seedBox.value.trim()); };
  seedBox.onkeydown = (e) => { if (e.key === "Enter" && seedBox.value.trim()) void showTrack(seedBox.value.trim()); };

  // The training benchmark: alone on 10 fixed tracks, scored like qualifying.
  const benchBtn = $<HTMLButtonElement>("code-bench"), benchScore = $("code-bench-score");
  const showLastScore = (history: Bench[]) => {
    const last = history.at(-1);
    benchScore.textContent = last ? `son puan ${last.score.toFixed(1)} · ${last.finished}/10 bitirdi` : "başlangıç botu = 100";
  };
  async function benchState() {
    return (await (await fetch("api/bot/bench")).json()) as { running: boolean; done: number; total: number; result: Bench | null; error: string | null; history: Bench[] };
  }
  benchBtn.onclick = async () => {
    if (benchBtn.disabled) return;
    if (!(await save())) return;
    const before = (await benchState()).history.at(-1) ?? null;
    benchBtn.disabled = true;
    raceBtn.disabled = true;
    out.className = "";
    await fetch("api/bot/bench", { method: "POST" });
    let st = await benchState();
    while (st.running) {
      benchBtn.textContent = `Antrenman: ${st.done}/${st.total}`;
      out.innerHTML = `<span class="muted">Botun 10 antrenman pistinde tek başına yarışıyor… ${st.done}/${st.total}</span>`;
      await new Promise((ok) => setTimeout(ok, 600));
      st = await benchState();
    }
    benchBtn.disabled = false;
    raceBtn.disabled = false;
    benchBtn.textContent = "Antrenman: 10 pist";
    if (st.error) { out.innerHTML = `<span class="bad">Antrenman koşulamadı: ${esc(st.error)}</span>`; return; }
    const b = st.result!;
    if (!b.ok) { out.innerHTML = `<span class="bad">Derleme hatası</span>\n\n${esc(b.build ?? "")}`; return; }
    showLastScore(st.history);
    const diff = before ? b.score - before.score : null;
    const head = `<span class="${b.finished === b.rows.length ? "ok" : "bad"}">Antrenman puanı ${b.score.toFixed(1)}</span>` +
      (diff !== null ? `  <span class="${diff >= 0 ? "ok" : "bad"}">${diff >= 0 ? "+" : ""}${diff.toFixed(1)}</span> <span class="muted">(önceki ${before!.score.toFixed(1)})</span>` : "") +
      `\n<span class="muted">${b.finished}/${b.rows.length} pisti bitirdi. Başlangıç botu her pistte 100 alır; bitiremediğin pist 0.</span>\n\n`;
    const lines = b.rows.map((r) => {
      const time = r.time !== null ? `${r.time.toFixed(2).padStart(8)} sn` : (STATUS[r.status] ?? r.status).toUpperCase().padStart(11);
      const score = r.time !== null ? r.score.toFixed(1).padStart(6) : "     0";
      // Change on this track since the last benchmark.
      const was = before?.rows.find((x) => x.seed === r.seed);
      let delta = "".padStart(9);
      if (was && was.time !== null && r.time !== null) {
        const d = r.time - was.time;
        delta = `<span class="${d <= 0 ? "ok" : "bad"}">${((d > 0 ? "+" : d < 0 ? "−" : "±") + Math.abs(d).toFixed(2)).padStart(9)}</span>`;
      } else if (was && (was.time === null) !== (r.time === null)) {
        delta = r.time === null ? '<span class="bad">  yeni DNF</span>' : '<span class="ok"> artık bitti</span>';
      }
      const open = `<button class="link" data-seed="${esc(r.seed)}">aç</button>`;
      return `${r.time === null ? '<span class="bad">' : ""}${r.seed.padEnd(13)} ${time}  ${score}${r.time === null ? "</span>" : ""}  ${delta}  ${open}`;
    });
    out.innerHTML = head + `<span class="muted">${"pist".padEnd(13)} ${"süre".padStart(11)}  ${"puan".padStart(6)}  ${before ? "öncekine göre" : ""}</span>\n` + lines.join("\n");
  };
  // "aç": put that training track in the track box and show it. "satır": go to an error.
  out.addEventListener("click", (e) => {
    const g = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-goto]");
    if (g) {
      const [file, line] = [g.dataset.goto!, Number(g.dataset.line)];
      void (async () => {
        if (file !== current) { fileSel.value = file; await open(file); }
        goToLine(line);
      })();
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-seed]");
    if (!b) return;
    seedBox.value = b.dataset.seed!;
    void showTrack(seedBox.value);
  });
  void benchState().then((st) => showLastScore(st.history));

  // Which file the race runs, so it is clear that editing bot.json or car.json does not change that.
  $("code-runs").textContent = bot.entry ? `koşan: ${bot.entry}` : "";
  fileSel.innerHTML = bot.files.map((f) => `<option>${esc(f)}</option>`).join("");
  fileSel.onchange = () => void open(fileSel.value);
  $("code-save").onclick = () => void save();
  raceBtn.onclick = () => void race();
  // Load a file from the computer into the editor. Saving writes it to the selected bot file.
  $<HTMLInputElement>("code-local").onchange = async (e) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    setDoc(await f.text(), f.name);
    out.className = "muted";
    out.textContent = `${f.name} editöre yüklendi. Kaydedince ${current} dosyasının yerine yazılır.`;
  };
  addEventListener("beforeunload", (e) => { if (view.state.doc.toString() !== saved) e.preventDefault(); });

  out.innerHTML = `<span class="muted">Botunu düzenle, "Derle ve yarıştır"a bas (Ctrl+Enter / ⌘Enter). Yeni yarış rastgele bir pistte, rastgele ayarlı rakiplerle koşulur ve hemen yanda oynar.\n\nİpucu: ${esc(TIPS[Math.floor(Math.random() * TIPS.length)]!)}</span>`;

  const first = bot.entry && bot.files.includes(bot.entry) ? bot.entry : bot.files[0];
  if (first) {
    fileSel.value = first;
    await open(first);
  }
}
