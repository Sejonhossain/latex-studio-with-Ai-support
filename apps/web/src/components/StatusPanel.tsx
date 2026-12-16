import { useEffect, useRef } from "react";
import { CheckCircle2, AlertTriangle, XCircle, Info, ChevronDown, Loader2 } from "lucide-react";
import { useStore } from "../state/store";

const icon = (level?: string) =>
  level === "success" ? <CheckCircle2 size={14} className="flex-none text-green" /> :
  level === "error" ? <XCircle size={14} className="flex-none text-red" /> :
  level === "warn" ? <AlertTriangle size={14} className="flex-none text-amber" /> :
  <Info size={14} className="flex-none text-dim" />;

/** Bottom drawer: friendly activity feed, clickable problems, raw TeX log. */
export function StatusPanel() {
  const open = useStore((s) => s.statusOpen);
  const tab = useStore((s) => s.statusTab);
  const events = useStore((s) => s.events);
  const problems = useStore((s) => s.problems);
  const rawLog = useStore((s) => s.rawLog);
  const state = useStore((s) => s.compileState);
  const progress = useStore((s) => s.progress);
  const feed = useRef<HTMLDivElement>(null);
  const patch = useStore((s) => s.patch);

  useEffect(() => {
    feed.current?.scrollTo({ top: feed.current.scrollHeight });
  }, [events, rawLog, tab]);

  if (!open) return null;
  const errors = problems.filter((p) => p.level === "error").length;
  const warnings = problems.filter((p) => p.level === "warning").length;
  const busy = state === "preparing" || state === "compiling" || state === "installing";

  return (
    <div className="flex h-[min(38vh,320px)] min-h-[140px] flex-none flex-col border-t border-line bg-panel">
      <div className="relative flex h-9 flex-none items-center gap-1 border-b border-line px-2 text-xs">
        {busy && <div className="absolute bottom-0 left-0 h-0.5 bg-teal transition-all duration-500" style={{ width: `${Math.round(progress * 100)}%` }} />}
        <Tab active={tab === "activity"} onClick={() => patch({ statusTab: "activity" })}>{busy && <Loader2 size={12} className="animate-spin" />}Setup & compile</Tab>
        <Tab active={tab === "problems"} onClick={() => patch({ statusTab: "problems" })}>
          Problems
          {errors + warnings > 0 && <span className={`rounded px-1.5 text-[10px] ${errors ? "bg-red/20 text-red" : "bg-amber/15 text-amber"}`}>{errors + warnings}</span>}
        </Tab>
        <Tab active={tab === "log"} onClick={() => patch({ statusTab: "log" })}>Raw log</Tab>
        <button className="ml-auto grid h-7 w-7 place-items-center rounded text-dim hover:bg-raised" title="Close" onClick={() => patch({ statusOpen: false })}><ChevronDown size={15} /></button>
      </div>
      <div ref={feed} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-2 text-[13px]">
        {tab === "activity" && (events.length ? events.map((e) => (
          <div key={e.id} className="flex items-start gap-2 py-[3px]">
            <span className="mt-[2px]">{icon(e.level)}</span>
            <span className={`min-w-0 break-words ${e.level === "error" ? "text-red" : e.level === "success" ? "text-bright" : "text-soft"}`}>{e.message}</span>
            <span className="ml-auto flex-none pl-2 font-mono text-[11px] text-muted">{new Date(e.time ?? 0).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
          </div>
        )) : <p className="text-dim">Nothing yet. Import a project or press Compile.</p>)}
        {tab === "problems" && (problems.length ? problems.map((p, i) => (
          <button key={i} className="flex w-full items-start gap-2 rounded px-1 py-1 text-left hover:bg-raised" onClick={() => p.file && p.line && useStore.getState().goto(p.file, p.line)}>
            <span className="mt-[2px]">{icon(p.level === "warning" ? "warn" : p.level)}</span>
            <span className="min-w-0 flex-1 break-words text-soft">{p.message}</span>
            {p.file && <span className="flex-none pl-2 font-mono text-[11px] text-teal">{p.file}{p.line ? `:${p.line}` : ""}</span>}
          </button>
        )) : <p className="text-dim">No problems in the last compile.</p>)}
        {tab === "log" && <pre className="whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-dim">{rawLog.join("\n") || "The TeX output appears here while compiling."}</pre>}
      </div>
    </div>
  );
}

function Tab({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`flex items-center gap-1.5 rounded px-2 py-1 ${active ? "bg-raised text-bright" : "text-dim hover:text-soft"}`}>{children}</button>
  );
}
