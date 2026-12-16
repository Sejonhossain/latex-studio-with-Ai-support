/**
 * Glue between the UI and the compiler plug-in: project import with package checks, and the
 * compile pipeline (sync → compile → parse log → load PDF and SyncTeX).
 */
import { defaultCompiler, type CompilerBackend } from "@latex-studio/compiler";
import { SyncTex, importZip, parseTexLog, scanProject, scanSummary, uniquePackageNames, distributionPackage, engineLabel, formatDuration } from "@latex-studio/core";
import type { Project } from "@latex-studio/core";
import { useStore } from "../state/store";
import { saveProject } from "./storage";

let backend: CompilerBackend | null = null;
let backendUrl = "";

export function compiler(): CompilerBackend {
  const url = useStore.getState().settings.serverUrl;
  if (!backend || url !== backendUrl) {
    backend = defaultCompiler(url);
    backendUrl = url;
  }
  return backend;
}

const emit = (e: Parameters<ReturnType<typeof useStore.getState>["pushEvent"]>[0]) => useStore.getState().pushEvent(e);

/** Ask the backend what TeX it has. Safe to call often. */
export async function refreshTexStatus() {
  const c = compiler();
  const reachable = await c.available();
  useStore.getState().patch({ compilerReachable: reachable });
  if (!reachable) return null;
  try {
    const tex = await c.status();
    useStore.getState().patch({ tex });
    return tex;
  } catch {
    useStore.getState().patch({ compilerReachable: false });
    return null;
  }
}

/** Unpack a .zip, scan it, and make sure its packages are installed, with friendly progress. */
export async function importProjectZip(file: File) {
  const s = useStore.getState();
  s.clearEvents();
  s.patch({ statusOpen: true, statusTab: "activity", compileState: "preparing", dialog: null });
  emit({ stage: "setup", message: `Opening ${file.name}…`, progress: 0.05 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  await tick();
  const { project, skipped, warnings } = importZip(bytes, { name: file.name.replace(/\.zip$/i, "") });
  const count = Object.keys(project.files).length;
  emit({ stage: "setup", level: "success", message: `Unpacked ${count} files${skipped.length ? ` (left out ${skipped.length} old build files)` : ""}.`, progress: 0.2 });
  for (const w of warnings) emit({ stage: "setup", level: "warn", message: w });
  emit({ stage: "setup", message: `Main file: ${project.mainFile}` });

  const scan = scanProject(project);
  project.engine = scan.suggestedEngine;
  for (const line of scanSummary(scan)) emit({ stage: "setup", message: line });
  await saveProject(project);
  useStore.getState().setProject(project);
  useStore.getState().setScan(scan);
  useStore.getState().patch({ statusOpen: true, compileState: "preparing" });

  await ensurePackages(project);
  await compileNow();
}

export async function createProject(p: Project) {
  await saveProject(p);
  useStore.getState().setProject(p);
  useStore.getState().setScan(scanProject(p));
}

/** Check every \usepackage against the TeX install and install what is missing. */
export async function ensurePackages(project: Project) {
  const c = compiler();
  const tex = await refreshTexStatus();
  if (!tex) {
    emit({ stage: "packages", level: "warn", message: c.id === "server" ? "The compile server is not running, so packages could not be checked. Start it with “pnpm dev:server”, or use the desktop app." : "The compiler is not ready yet. Open Setup to install TeX." });
    useStore.getState().patch({ compileState: "idle" });
    return;
  }
  if (tex.distribution === "none") {
    emit({ stage: "packages", level: "warn", message: "No TeX is installed yet. Open Setup to install it (one time, a few minutes)." });
    useStore.getState().patch({ compileState: "idle", dialog: "setup" });
    return;
  }
  if (tex.distribution === "tectonic") {
    emit({ stage: "packages", level: "info", message: "Tectonic downloads packages during the first compile. Nothing to install now." });
    return;
  }
  const scan = useStore.getState().scan ?? scanProject(project);
  const names = uniquePackageNames(scan).filter((n) => !distributionPackage(n).builtin);
  emit({ stage: "packages", message: `Checking ${names.length} packages against ${tex.distribution === "miktex" ? "MiKTeX" : "TeX Live"}…`, progress: 0.3 });
  const missing = await c.checkPackages(names);
  if (!missing.length) {
    emit({ stage: "packages", level: "success", message: `All ${names.length} packages are installed.`, progress: 0.4 });
    return;
  }
  const dist = [...new Set(missing.map((m) => distributionPackage(m).provider))];
  emit({ stage: "packages", level: "warn", message: `${missing.length} package${missing.length === 1 ? " is" : "s are"} missing: ${missing.join(", ")}.` });
  if (!tex.autoInstall && tex.distribution === "texlive") {
    emit({ stage: "packages", message: `Trying to install them with tlmgr (${dist.join(", ")})…` });
  } else {
    emit({ stage: "packages", message: `Installing ${dist.length} package${dist.length === 1 ? "" : "s"} for you…` });
  }
  useStore.getState().patch({ compileState: "installing" });
  let done = 0;
  const ok = await c.installPackages(dist, (e) => {
    if (e.detail && /install|download/i.test(e.detail)) done++;
    emit({ ...e, progress: 0.4 + Math.min(done / Math.max(dist.length * 2, 1), 1) * 0.3 });
  });
  if (ok) emit({ stage: "packages", level: "success", message: "Packages installed." });
  else emit({ stage: "packages", level: tex.autoInstall ? "info" : "warn", message: tex.autoInstall ? "Some packages will be installed during the compile instead." : "Some packages could not be installed automatically. The compile will show which ones are still missing." });
}

let running: AbortController | null = null;

export async function compileNow() {
  const s = useStore.getState();
  const project = s.project;
  if (!project) return;
  running?.abort();
  const ac = new AbortController();
  running = ac;
  const c = compiler();

  s.patch({ compileState: "preparing", statusTab: s.statusTab === "log" ? "log" : "activity" });
  const reachable = await c.available();
  if (!reachable) {
    s.patch({ compilerReachable: false, compileState: "failed", statusOpen: true });
    emit({ stage: "error", level: "error", message: c.id === "server" ? `Can't reach the compile server at ${s.settings.serverUrl}. Start it with “pnpm dev:server” (see Setup), or use the desktop app.` : "The desktop compiler is not available." });
    return;
  }
  const scan = scanProject(project);
  s.setScan(scan);

  try {
    const changed: Set<string> | "all" = s.needsFullSync ? "all" : new Set(s.dirty);
    await c.sync(project, changed, emit);
    useStore.getState().patch({ needsFullSync: false, dirty: new Set() });

    useStore.getState().patch({ compileState: "compiling", progress: 0.1 });
    emit({ stage: "latex", message: `Compiling ${project.mainFile} with ${engineLabel(project.engine)}…` });
    const res = await c.compile(
      { projectId: project.id, mainFile: project.mainFile, engine: project.engine, bibTool: scan.bibliography.tool },
      (e) => {
        if (!ac.signal.aborted) emit(e);
      },
      ac.signal,
    );
    if (ac.signal.aborted) return;
    const log = parseTexLog(res.log, project.mainFile, res.buildRoot);
    const synctex = res.synctex ? safeSync(res.synctex, res.buildRoot) : null;
    const st = useStore.getState();
    st.patch({
      problems: log.entries.filter((e) => e.level !== "info" || /box/.test(e.message)),
      lastDurationMs: res.durationMs,
      ...(res.pdf ? { pdf: res.pdf, pdfVersion: st.pdfVersion + 1, synctex } : {}),
      compileState: res.ok ? "done" : "failed",
      progress: 1,
    });
    if (res.ok) {
      emit({ stage: "done", level: "success", message: `Done in ${formatDuration(res.durationMs)}${log.pages ? `, ${log.pages} pages` : ""}${log.errors ? `, ${log.errors} error${log.errors === 1 ? "" : "s"}` : ""}${log.warnings ? `, ${log.warnings} warning${log.warnings === 1 ? "" : "s"}` : ""}.` });
    } else {
      const first = log.entries.find((e) => e.level === "error");
      emit({ stage: "error", level: "error", message: first ? `Compile failed: ${first.message}${first.file ? ` (${first.file}${first.line ? `:${first.line}` : ""})` : ""}` : "Compile failed. See the raw log." });
      if (log.missingFiles.length) emit({ stage: "packages", level: "warn", message: `TeX could not find: ${log.missingFiles.join(", ")}. Open Setup → “Install missing packages”.` });
      st.patch({ statusOpen: true, statusTab: first ? "problems" : "log" });
    }
  } catch (e) {
    if (ac.signal.aborted) return;
    useStore.getState().patch({ compileState: "failed", statusOpen: true });
    emit({ stage: "error", level: "error", message: (e as Error).message });
  } finally {
    if (running === ac) running = null;
  }
}

function safeSync(bytes: Uint8Array, root: string) {
  try {
    return SyncTex.from(bytes, root);
  } catch (e) {
    console.warn("SyncTeX parse failed", e);
    return null;
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
