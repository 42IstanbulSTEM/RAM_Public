// Code editor beside the 2D race (pnpm dev <bot folder>). Bundled by serve.ts into /editor.js.
// Saving only writes the file. "Derle ve yarıştır" saves, builds, races, and plays the new race.

import { basicSetup, EditorView } from "codemirror";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { oneDark } from "@codemirror/theme-one-dark";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { rust } from "@codemirror/lang-rust";
import { go } from "@codemirror/lang-go";

interface Bot { name: string; folder: string; language?: string; entry?: string; files: string[] }
interface RaceResult {
  ok: boolean;
  seed?: string;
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

export async function startEditor(bot: Bot) {
  const panel = $("code"), toggle = $<HTMLButtonElement>("code-toggle"), main = document.querySelector("main")!;
  const fileSel = $<HTMLSelectElement>("code-file"), status = $("code-status"), out = $("code-out");
  const show = (on: boolean) => {
    panel.hidden = !on;
    main.classList.toggle("coding", on);
    toggle.classList.toggle("on", on);
    dispatchEvent(new Event("resize")); // the race canvas gets narrower or wider
  };
  toggle.hidden = false;
  toggle.onclick = () => show(panel.hidden);
  show(true);
  $("bot-name").textContent = bot.name;

  let current = "";
  let saved = "";
  const lang = new Compartment();
  const view = new EditorView({
    parent: $("code-editor"),
    state: EditorState.create({
      extensions: [
        basicSetup, oneDark, keymap.of([indentWithTab]), lang.of([]),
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
        out.innerHTML = `<span class="bad">Derleme hatası</span>\n\n${esc(r.build ?? "")}`;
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
      out.innerHTML = `${head}\n\n${rows.join("\n")}\n\n<span class="muted">Botunun stderr çıktısı (son satırlar):</span>\n${log || '<span class="muted">(boş)</span>'}`;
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

  const first = bot.entry && bot.files.includes(bot.entry) ? bot.entry : bot.files[0];
  if (first) {
    fileSel.value = first;
    await open(first);
  }
}
