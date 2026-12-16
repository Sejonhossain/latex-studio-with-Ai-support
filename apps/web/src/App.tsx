import { useEffect, useRef, useState } from "react";
import { Files, FileCode2, FileText, Sparkles } from "lucide-react";
import { useStore, type Pane } from "./state/store";
import { TopBar } from "./components/TopBar";
import { FileTree } from "./components/FileTree";
import { Editor } from "./components/Editor";
import { PdfViewer } from "./components/PdfViewer";
import { AiPanel } from "./components/AiPanel";
import { StatusPanel } from "./components/StatusPanel";
import { Welcome } from "./components/Welcome";
import { Dialogs } from "./components/Dialogs";
import { AskHost } from "./components/Ask";
import { loadProject } from "./lib/storage";
import { refreshTexStatus } from "./lib/compiler";
import { scanProject } from "@latex-studio/core";

function useWidth() {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}

export function App() {
  const project = useStore((s) => s.project);
  const width = useWidth();
  const compact = width < 1024;

  useEffect(() => {
    const last = localStorage.getItem("latex-studio.lastProject");
    if (last) void loadProject(last).then((p) => {
      if (p && !useStore.getState().project) {
        useStore.getState().setProject(p);
        useStore.getState().setScan(scanProject(p));
      }
    });
    void refreshTexStatus();
  }, []);

  return (
    <div className="flex h-full w-full min-w-0 flex-col overflow-hidden">
      <TopBar compact={compact} />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        {project ? (compact ? <CompactLayout twoUp={width >= 720} /> : <WideLayout />) : <Welcome />}
        {project && !compact && <StatusPanel />}
      </main>
      <Dialogs />
      <AskHost />
    </div>
  );
}

/** ≥1024 px: files | editor | PDF | AI, with draggable dividers. */
function WideLayout() {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const row = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const show = [settings.showFiles, true, true, settings.showAi];
  const panes = [<FileTree key="f" />, <Editor key="e" />, <PdfViewer key="p" />, <AiPanel key="a" />];
  const visible = [0, 1, 2, 3].filter((i) => show[i]);
  const total = visible.reduce((a, i) => a + settings.widths[i], 0);

  const startDrag = (left: number, right: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    const el = row.current!;
    const startX = e.clientX;
    const w = [...settings.widths] as typeof settings.widths;
    const px = el.clientWidth / total;
    setActive(left);
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - startX) / px;
      const min = 0.08;
      const a = Math.max(min, Math.min(w[left] + d, w[left] + w[right] - min));
      const next = [...w] as typeof w;
      next[left] = a;
      next[right] = w[left] + w[right] - a;
      setSettings({ widths: next });
    };
    const up = () => {
      setActive(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div ref={row} className={`flex min-h-0 min-w-0 flex-1 ${active != null ? "select-none" : ""}`}>
      {visible.map((i, k) => (
        <div key={i} className="contents">
          {k > 0 && <div className="splitter" data-active={active === visible[k - 1]} onPointerDown={startDrag(visible[k - 1], i)} />}
          <section className="min-h-0 min-w-0 overflow-hidden" style={{ flex: `${settings.widths[i] / total} 1 0px` }}>{panes[i]}</section>
        </div>
      ))}
    </div>
  );
}

/** Phones: one pane at a time. Tablets: editor and PDF side by side. A tab bar switches. */
function CompactLayout({ twoUp }: { twoUp: boolean }) {
  const pane = useStore((s) => s.mobilePane);
  const patch = useStore((s) => s.patch);
  const tabs: { id: Pane; label: string; icon: React.ReactNode }[] = [
    { id: "files", label: "Files", icon: <Files size={18} /> },
    { id: "editor", label: twoUp ? "Write" : "Code", icon: <FileCode2 size={18} /> },
    ...(twoUp ? [] : [{ id: "pdf" as Pane, label: "PDF", icon: <FileText size={18} /> }]),
    { id: "ai", label: "AI", icon: <Sparkles size={18} /> },
  ];
  const current = twoUp && pane === "pdf" ? "editor" : pane;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 min-w-0 flex-1">
        {/* Panes stay mounted so the editor keeps its state when you switch tabs. */}
        <section className={`min-h-0 min-w-0 flex-1 ${current === "files" ? "" : "hidden"}`}><FileTree /></section>
        <section className={`min-h-0 min-w-0 flex-1 ${current === "editor" ? "" : "hidden"}`}><Editor /></section>
        {twoUp && current === "editor" && <div className="w-px flex-none bg-line" />}
        <section className={`min-h-0 min-w-0 flex-1 ${current === "pdf" || (twoUp && current === "editor") ? "" : "hidden"}`}><PdfViewer /></section>
        <section className={`min-h-0 min-w-0 flex-1 ${current === "ai" ? "" : "hidden"}`}><AiPanel /></section>
      </div>
      <StatusPanel />
      <nav className="flex h-14 flex-none border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]">
        {tabs.map((t) => (
          <button key={t.id} onClick={() => patch({ mobilePane: t.id })} className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] ${current === t.id ? "text-teal" : "text-dim"}`}>
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
