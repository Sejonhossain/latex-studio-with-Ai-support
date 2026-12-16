import { Play, Settings, Upload, PanelLeft, Sparkles, Loader2, CheckCircle2, XCircle, Wrench, Home, TerminalSquare } from "lucide-react";
import { useStore } from "../state/store";
import { compileNow } from "../lib/compiler";
import { formatDuration, engineLabel } from "@latex-studio/core";

export function TopBar({ compact }: { compact: boolean }) {
  const project = useStore((s) => s.project);
  const state = useStore((s) => s.compileState);
  const ms = useStore((s) => s.lastDurationMs);
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const patch = useStore((s) => s.patch);
  const tex = useStore((s) => s.tex);
  const reachable = useStore((s) => s.compilerReachable);
  const busy = state === "preparing" || state === "compiling" || state === "installing";

  const chip = busy ? (
    <span className="flex items-center gap-1.5 text-teal"><Loader2 size={13} className="animate-spin" />{state === "installing" ? "Installing packages" : state === "preparing" ? "Preparing" : "Compiling"}</span>
  ) : state === "done" ? (
    <span className="flex items-center gap-1.5 text-green"><CheckCircle2 size={13} />Compiled{ms ? ` · ${formatDuration(ms)}` : ""}</span>
  ) : state === "failed" ? (
    <span className="flex items-center gap-1.5 text-red"><XCircle size={13} />Failed</span>
  ) : reachable === false ? (
    <span className="flex items-center gap-1.5 text-amber"><Wrench size={13} />Compiler not connected</span>
  ) : tex ? (
    <span className="text-dim">{tex.distribution === "miktex" ? "MiKTeX" : tex.distribution === "tectonic" ? "Tectonic" : tex.distribution === "texlive" ? "TeX Live" : "No TeX yet"}</span>
  ) : null;

  return (
    <header className="flex h-12 flex-none items-center gap-1 border-b border-line bg-bg px-2 sm:gap-2 sm:px-3">
      <button onClick={() => useStore.getState().setProject(null)} title="All projects" className="flex min-w-0 items-center gap-2 rounded px-1 py-1 hover:bg-raised">
        <span className="grid h-7 w-7 flex-none place-items-center rounded-md bg-teal-deep font-serif text-[15px] text-teal">Tₑ</span>
        {!compact && <span className="hidden text-sm font-semibold text-bright md:inline">LaTeX Studio</span>}
      </button>
      {project && (
        <>
          <span className="hidden text-muted sm:inline">/</span>
          <span className="min-w-0 truncate text-sm text-soft" title={project.name}>{project.name}</span>
          <span className="hidden flex-none rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-dim lg:inline">{engineLabel(project.engine)}</span>
        </>
      )}
      <div className="ml-auto flex flex-none items-center gap-1 sm:gap-2">
        <button onClick={() => patch({ statusOpen: !useStore.getState().statusOpen })} className="hidden items-center gap-1 rounded px-2 py-1 text-xs hover:bg-raised sm:flex" title="Setup & compile status">{chip}</button>
        {project && !compact && (
          <>
            <IconBtn title="Show files" active={settings.showFiles} onClick={() => setSettings({ showFiles: !settings.showFiles })}><PanelLeft size={16} /></IconBtn>
            <IconBtn title="Show AI panel" active={settings.showAi} onClick={() => setSettings({ showAi: !settings.showAi })}><Sparkles size={16} /></IconBtn>
          </>
        )}
        {project && <IconBtn title="Setup & compile status" onClick={() => patch({ statusOpen: !useStore.getState().statusOpen })}><TerminalSquare size={16} /></IconBtn>}
        {!project && <IconBtn title="All projects" onClick={() => useStore.getState().setProject(null)}><Home size={16} /></IconBtn>}
        <IconBtn title="Import a .zip project" onClick={() => patch({ dialog: "import" })}><Upload size={16} /></IconBtn>
        <IconBtn title="TeX setup" onClick={() => patch({ dialog: "setup" })}><Wrench size={16} /></IconBtn>
        <IconBtn title="Settings" onClick={() => patch({ dialog: "settings" })}><Settings size={16} /></IconBtn>
        {project && (
          <button
            onClick={() => void compileNow()}
            disabled={busy}
            title="Compile (Ctrl+Enter)"
            className="flex h-8 items-center gap-1.5 rounded-md bg-teal px-3 text-sm font-semibold text-bg hover:bg-teal-soft disabled:opacity-60"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} className="fill-bg" />}
            <span className="hidden sm:inline">Compile</span>
          </button>
        )}
      </div>
    </header>
  );
}

function IconBtn({ children, active, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return <button {...rest} className={`grid h-8 w-8 flex-none place-items-center rounded ${active ? "text-teal" : "text-dim"} hover:bg-raised hover:text-bright`}>{children}</button>;
}
