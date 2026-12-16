import { create } from "zustand";
import type { CompileEvent, LogEntry, PdfRect, Project, ProjectScan, TexStatus } from "@latex-studio/core";
import { SyncTex, makeFile } from "@latex-studio/core";
import { loadSettings, saveProject, saveSettings } from "../lib/storage";

export type Pane = "files" | "editor" | "pdf" | "ai";
export type CompileState = "idle" | "preparing" | "installing" | "compiling" | "done" | "failed";

export interface Settings {
  serverUrl: string;
  autoCompile: boolean;
  aiProvider: string;
  aiModel: Record<string, string>;
  /** Bring-your-own keys, kept only in this browser / app. */
  aiKeys: Record<string, string>;
  showAi: boolean;
  showFiles: boolean;
  /** Fractions of the main row: files, editor, pdf, ai. */
  widths: [number, number, number, number];
}

const defaultSettings: Settings = {
  serverUrl: "http://127.0.0.1:7878",
  autoCompile: false,
  aiProvider: "claude",
  aiModel: {},
  aiKeys: {},
  showAi: true,
  showFiles: true,
  widths: [0.16, 0.36, 0.3, 0.18],
};

export interface StatusLine extends CompileEvent {
  id: number;
}

interface State {
  project: Project | null;
  activeFile: string | null;
  /** Files edited since the compiler last saw them. */
  dirty: Set<string>;
  needsFullSync: boolean;
  scan: ProjectScan | null;

  tex: TexStatus | null;
  compilerReachable: boolean | null;
  compileState: CompileState;
  progress: number;
  events: StatusLine[];
  rawLog: string[];
  problems: LogEntry[];
  pdf: Uint8Array | null;
  pdfVersion: number;
  synctex: SyncTex | null;
  lastDurationMs: number | null;

  /** Request for the editor to jump to a line (inverse sync / problem click). */
  gotoRequest: { file: string; line: number; nonce: number } | null;
  /** Rectangles to flash on the PDF (forward sync). */
  pdfHighlight: { rects: PdfRect[]; nonce: number } | null;
  /** Cursor position reported by the editor, used by forward sync and the AI panel. */
  cursor: { file: string; line: number; selection: string; from: number; to: number } | null;

  settings: Settings;
  mobilePane: Pane;
  statusOpen: boolean;
  statusTab: "activity" | "problems" | "log";
  dialog: null | "settings" | "import" | "setup";

  setProject(p: Project | null): void;
  openFile(path: string): void;
  updateFile(path: string, text: string): void;
  addFile(path: string, content: string | Uint8Array): void;
  deleteFile(path: string): void;
  renameFile(from: string, to: string): void;
  setMainFile(path: string): void;
  setScan(s: ProjectScan | null): void;
  pushEvent(e: CompileEvent): void;
  clearEvents(): void;
  patch(p: Partial<State>): void;
  setSettings(p: Partial<Settings>): void;
  goto(file: string, line: number): void;
  highlightPdf(rects: PdfRect[]): void;
}

let eventId = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persist(p: Project | null) {
  if (!p) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveProject(p), 400);
}

export const useStore = create<State>((set, get) => ({
  project: null,
  activeFile: null,
  dirty: new Set(),
  needsFullSync: true,
  scan: null,
  tex: null,
  compilerReachable: null,
  compileState: "idle",
  progress: 0,
  events: [],
  rawLog: [],
  problems: [],
  pdf: null,
  pdfVersion: 0,
  synctex: null,
  lastDurationMs: null,
  gotoRequest: null,
  pdfHighlight: null,
  cursor: null,
  settings: loadSettings(defaultSettings),
  mobilePane: "editor",
  statusOpen: false,
  statusTab: "activity",
  dialog: null,

  setProject(p) {
    set({
      project: p,
      activeFile: p?.mainFile ?? null,
      dirty: new Set(),
      needsFullSync: true,
      pdf: null,
      synctex: null,
      problems: [],
      events: [],
      rawLog: [],
      compileState: "idle",
      scan: null,
    });
    if (p) localStorage.setItem("latex-studio.lastProject", p.id);
    else localStorage.removeItem("latex-studio.lastProject");
  },
  openFile(path) {
    set({ activeFile: path, mobilePane: "editor" });
  },
  updateFile(path, text) {
    const p = get().project;
    if (!p || !p.files[path]) return;
    const files = { ...p.files, [path]: { ...p.files[path], text, size: text.length, updatedAt: Date.now() } };
    const project = { ...p, files, updatedAt: Date.now() };
    const dirty = new Set(get().dirty).add(path);
    set({ project, dirty });
    persist(project);
  },
  addFile(path, content) {
    const p = get().project;
    if (!p) return;
    const project = { ...p, files: { ...p.files, [path]: makeFile(path, content) }, updatedAt: Date.now() };
    set({ project, dirty: new Set(get().dirty).add(path) });
    persist(project);
  },
  deleteFile(path) {
    const p = get().project;
    if (!p) return;
    const files = { ...p.files };
    delete files[path];
    const project = { ...p, files, updatedAt: Date.now() };
    set({ project, needsFullSync: true, activeFile: get().activeFile === path ? p.mainFile : get().activeFile });
    persist(project);
  },
  renameFile(from, to) {
    const p = get().project;
    if (!p || !p.files[from] || p.files[to]) return;
    const files = { ...p.files };
    files[to] = { ...files[from], path: to };
    delete files[from];
    const project = { ...p, files, mainFile: p.mainFile === from ? to : p.mainFile, updatedAt: Date.now() };
    set({ project, needsFullSync: true, activeFile: get().activeFile === from ? to : get().activeFile });
    persist(project);
  },
  setMainFile(path) {
    const p = get().project;
    if (!p) return;
    const project = { ...p, mainFile: path, updatedAt: Date.now() };
    set({ project });
    persist(project);
  },
  setScan(scan) {
    set({ scan });
  },
  pushEvent(e) {
    set((s) => {
      const rawLog = e.detail != null ? [...s.rawLog.slice(-4000), e.detail] : s.rawLog;
      let events = s.events;
      if (e.message) {
        const line = { ...e, id: ++eventId, time: e.time ?? Date.now() };
        const last = events[events.length - 1];
        // "Typesetting chapters/x.tex" lines replace each other instead of piling up.
        const rolling = (m?: string) => !!m && m.startsWith("Typesetting ");
        events = last && rolling(last.message) && rolling(e.message) ? [...events.slice(0, -1), line] : [...events.slice(-300), line];
      }
      return { events, rawLog, progress: e.progress ?? s.progress };
    });
  },
  clearEvents() {
    set({ events: [], rawLog: [], progress: 0 });
  },
  patch(p) {
    set(p);
  },
  setSettings(p) {
    const settings = { ...get().settings, ...p };
    saveSettings(settings);
    set({ settings });
  },
  goto(file, line) {
    set({ activeFile: file, gotoRequest: { file, line, nonce: Date.now() }, mobilePane: "editor" });
  },
  highlightPdf(rects) {
    set({ pdfHighlight: { rects, nonce: Date.now() }, mobilePane: "pdf" });
  },
}));

// Handy for debugging in the browser console during development.
if (import.meta.env.DEV) (globalThis as Record<string, unknown>).__latexStudio = useStore;
