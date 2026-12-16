/**
 * The compile protocol shared by every compiler backend (Tauri desktop, local compile server).
 * Backends stream CompileEvent values while they work and finish with a CompileResult.
 */
import type { Engine } from "./project";

export type Distribution = "miktex" | "texlive" | "tectonic" | "none";

export interface TexStatus {
  /** Which distribution the backend will use. */
  distribution: Distribution;
  version: string | null;
  /** latexmk is present and runnable (needs Perl on Windows). Otherwise the built-in pass runner is used. */
  latexmk: boolean;
  engines: Engine[];
  biber: boolean;
  bibtex: boolean;
  /** Packages can be fetched on demand (MiKTeX AutoInstall, Tectonic bundles, tlmgr). */
  autoInstall: boolean;
  /** Directory the app manages its own TeX in, when it installed one. */
  managedRoot: string | null;
  /** Human-readable notes, e.g. "TeX Live 2023 found at /usr/bin". */
  notes: string[];
}

export type CompileStage = "setup" | "sync" | "packages" | "latex" | "bibliography" | "index" | "done" | "error";

export interface CompileEvent {
  stage: CompileStage;
  /** Friendly one-liner shown in the status panel. */
  message: string;
  /** Raw tool output line, shown in the details log. */
  detail?: string;
  /** 0..1 when known. */
  progress?: number;
  level?: "info" | "warn" | "error" | "success";
  time?: number;
}

export interface CompileRequest {
  projectId: string;
  mainFile: string;
  engine: Engine;
  /** Use the bibliography tool found by the scanner. */
  bibTool: "bibtex" | "biber" | null;
  /** Ask the backend to run `makeindex`/nomenclature when it sees .idx/.nlo files. */
  makeIndex?: boolean;
  /** Run passes even when nothing changed. */
  force?: boolean;
}

export interface CompileResult {
  ok: boolean;
  pdf: Uint8Array | null;
  synctex: Uint8Array | null;
  log: string;
  /** Absolute directory TeX ran in; synctex paths are relative to it. */
  buildRoot: string;
  durationMs: number;
  passes: number;
}

export interface SetupRequest {
  /** "auto" picks MiKTeX on Windows, an existing TeX on macOS/Linux, else Tectonic. */
  prefer: "auto" | "miktex" | "tectonic" | "system";
}

export interface PackageInstallRequest {
  packages: string[];
}
