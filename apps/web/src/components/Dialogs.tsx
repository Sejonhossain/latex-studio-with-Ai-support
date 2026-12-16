import { useEffect, useState } from "react";
import { X, UploadCloud, Loader2, CheckCircle2, ExternalLink } from "lucide-react";
import { providers } from "@latex-studio/ai";
import { isTauri } from "@latex-studio/compiler";
import type { Engine } from "@latex-studio/core";
import { useStore } from "../state/store";
import { compiler, ensurePackages, importProjectZip, refreshTexStatus } from "../lib/compiler";
import { saveProject } from "../lib/storage";

function Shell({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/55 p-3" onMouseDown={onClose}>
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-xl border border-line-strong bg-raised shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center border-b border-line px-4 py-3">
          <h2 className="text-[15px] font-semibold text-bright">{title}</h2>
          <button className="ml-auto grid h-7 w-7 place-items-center rounded text-dim hover:bg-line" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="min-h-0 overflow-y-auto overflow-x-hidden p-4 text-sm">{children}</div>
      </div>
    </div>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-dim">{children}</div>;
const inputCls = "w-full rounded border border-line-strong bg-panel px-2 py-1.5 text-[13px] text-bright outline-none focus:border-teal";

export function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  const close = () => useStore.getState().patch({ dialog: null });
  if (dialog === "settings") return <Shell title="Settings" onClose={close}><SettingsBody /></Shell>;
  if (dialog === "setup") return <Shell title="TeX setup" onClose={close}><SetupBody /></Shell>;
  if (dialog === "import") return <Shell title="Import a project" onClose={close}><ImportBody /></Shell>;
  return null;
}

function SettingsBody() {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const project = useStore((s) => s.project);
  const patch = useStore((s) => s.patch);
  const texFiles = project ? Object.keys(project.files).filter((p) => p.endsWith(".tex")) : [];
  return (
    <div className="space-y-5">
      {project && (
        <section className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>Main file</Label>
            <select className={inputCls} value={project.mainFile} onChange={(e) => useStore.getState().setMainFile(e.target.value)}>
              {texFiles.map((f) => <option key={f}>{f}</option>)}
            </select>
          </div>
          <div>
            <Label>Engine</Label>
            <select className={inputCls} value={project.engine} onChange={(e) => { const next = { ...project, engine: e.target.value as Engine }; patch({ project: next }); void saveProject(next); }}>
              <option value="pdflatex">pdfLaTeX</option>
              <option value="xelatex">XeLaTeX</option>
              <option value="lualatex">LuaLaTeX</option>
            </select>
          </div>
        </section>
      )}
      <section>
        <label className="flex items-center gap-2 text-ink">
          <input type="checkbox" checked={settings.autoCompile} onChange={(e) => setSettings({ autoCompile: e.target.checked })} className="accent-teal" />
          Compile automatically when I stop typing
        </label>
      </section>
      {!isTauri() && (
        <section>
          <Label>Compile server address</Label>
          <input className={inputCls} value={settings.serverUrl} onChange={(e) => setSettings({ serverUrl: e.target.value })} />
          <p className="mt-1 text-xs text-dim">The website compiles through a small server on your own computer. The desktop app does not need it.</p>
        </section>
      )}
      <section className="space-y-3">
        <Label>AI keys (bring your own)</Label>
        <p className="text-xs text-dim">Keys are stored only on this device and are sent only to that provider.</p>
        {providers.filter((p) => p.needsKey).map((p) => (
          <div key={p.id}>
            <div className="mb-1 flex items-center gap-2 text-[13px] text-soft">
              {p.label}
              {p.state === "coming-soon" && <span className="rounded bg-line px-1.5 text-[10px] text-dim">coming soon</span>}
              {p.keyUrl && <a href={p.keyUrl} target="_blank" rel="noreferrer" className="ml-auto flex items-center gap-1 text-xs text-teal hover:underline">Get a key <ExternalLink size={11} /></a>}
            </div>
            <input
              type="password"
              autoComplete="off"
              placeholder={p.keyPlaceholder}
              className={inputCls}
              value={settings.aiKeys[p.id] ?? ""}
              onChange={(e) => setSettings({ aiKeys: { ...settings.aiKeys, [p.id]: e.target.value.trim() } })}
            />
          </div>
        ))}
      </section>
    </div>
  );
}

function SetupBody() {
  const tex = useStore((s) => s.tex);
  const reachable = useStore((s) => s.compilerReachable);
  const project = useStore((s) => s.project);
  const events = useStore((s) => s.events);
  const [busy, setBusy] = useState(false);
  const desktop = isTauri();

  useEffect(() => void refreshTexStatus(), []);

  const install = async (prefer: "auto" | "miktex" | "tectonic" | "system") => {
    setBusy(true);
    useStore.getState().patch({ statusOpen: true, statusTab: "activity" });
    try {
      const s = await compiler().setup({ prefer }, (e) => useStore.getState().pushEvent(e));
      useStore.getState().patch({ tex: s });
    } catch (e) {
      useStore.getState().pushEvent({ stage: "setup", level: "error", message: (e as Error).message });
    } finally {
      setBusy(false);
      void refreshTexStatus();
    }
  };

  const recent = events.filter((e) => e.stage === "setup" || e.stage === "packages").slice(-6);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-line bg-panel p-3">
        {reachable === false ? (
          <p className="text-amber">{desktop ? "The desktop compiler did not answer." : "The compile server is not running."}</p>
        ) : tex ? (
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-bright">
              {tex.distribution === "none" ? "No TeX installed yet" : <><CheckCircle2 size={15} className="text-green" />{tex.version ?? tex.distribution}</>}
            </p>
            {tex.distribution !== "none" && (
              <p className="text-xs text-dim">
                Engines: {tex.engines.join(", ") || "none"} · Bibliography: {[tex.bibtex && "BibTeX", tex.biber && "Biber"].filter(Boolean).join(", ") || "none"} · {tex.autoInstall ? "installs missing packages on its own" : "packages are installed with tlmgr"}
              </p>
            )}
            {tex.notes.slice(1).map((n, i) => <p key={i} className="text-xs text-dim">{n}</p>)}
          </div>
        ) : (
          <p className="flex items-center gap-2 text-dim"><Loader2 size={14} className="animate-spin" /> Checking…</p>
        )}
      </div>

      {desktop ? (
        <div className="space-y-2">
          <p className="text-soft">The desktop app can set up TeX for you. It downloads MiKTeX on Windows (no admin rights needed) and turns on automatic package installs. On macOS and Linux it uses the TeX you already have, or downloads Tectonic, a single-file TeX engine.</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={busy} onClick={() => void install("auto")} className="flex items-center gap-2 rounded-md bg-teal px-3 py-1.5 font-medium text-bg hover:bg-teal-soft disabled:opacity-60">
              {busy && <Loader2 size={14} className="animate-spin" />} {tex && tex.distribution !== "none" ? "Check / repair TeX" : "Set up TeX for me"}
            </button>
            <button disabled={busy} onClick={() => void install("tectonic")} className="rounded-md border border-line-strong px-3 py-1.5 text-ink hover:border-teal disabled:opacity-60">Use Tectonic instead</button>
          </div>
        </div>
      ) : (
        <div className="space-y-2 text-soft">
          <p>The website compiles on your own computer through a small local server:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Install a TeX distribution. <a className="text-teal hover:underline" href="https://miktex.org/download" target="_blank" rel="noreferrer">MiKTeX</a> is easiest: it installs missing packages by itself. TeX Live also works.</li>
            <li>In the LaTeX Studio folder run <code className="rounded bg-panel px-1 font-mono text-[12px] text-bright">pnpm dev:server</code>.</li>
            <li>Keep it running, then press Compile.</li>
          </ol>
          <p className="text-xs text-dim">Prefer no setup at all? The desktop app downloads and configures TeX on first run.</p>
        </div>
      )}

      {project && (
        <button disabled={busy} onClick={async () => { setBusy(true); await ensurePackages(useStore.getState().project!); setBusy(false); }} className="rounded-md border border-line-strong px-3 py-1.5 text-ink hover:border-teal disabled:opacity-60">
          Check and install missing packages for this project
        </button>
      )}

      {recent.length > 0 && (
        <div className="space-y-1 border-t border-line pt-3 text-[13px]">
          {recent.map((e) => <p key={e.id} className={e.level === "error" ? "text-red" : e.level === "success" ? "text-green" : "text-soft"}>{e.message}</p>)}
        </div>
      )}
    </div>
  );
}

function ImportBody() {
  const [drag, setDrag] = useState(false);
  return (
    <label
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void importProjectZip(f); }}
      className={`flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-10 text-center ${drag ? "border-teal bg-teal-deep/40" : "border-line-strong hover:border-teal/70"}`}
    >
      <UploadCloud size={30} className="text-teal" />
      <span className="text-bright">Drop a .zip here, or click to choose</span>
      <span className="text-xs text-dim">The project opens right away. Package checks and the first compile run in the status panel.</span>
      <input type="file" accept=".zip,application/zip" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importProjectZip(f); }} />
    </label>
  );
}
