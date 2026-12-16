import type { CompileEvent, CompileRequest, CompileResult, Project, SetupRequest, TexStatus } from "@latex-studio/core";

export type OnEvent = (e: CompileEvent) => void;

/**
 * A compiler plug-in. The app talks only to this interface, so a new backend (a cloud
 * compiler, a WASM engine, …) is one new file that implements it.
 */
export interface CompilerBackend {
  readonly id: "desktop" | "server" | "none";
  readonly label: string;
  /** Is the backend reachable at all (server running, desktop shell present)? */
  available(): Promise<boolean>;
  status(): Promise<TexStatus>;
  /** Install or locate a TeX distribution. Desktop only; others explain what to do. */
  setup(req: SetupRequest, onEvent: OnEvent): Promise<TexStatus>;
  /** Return the subset of .sty names TeX cannot find. */
  checkPackages(names: string[]): Promise<string[]>;
  /** Install distribution packages (MiKTeX names). Resolves to true when all went in. */
  installPackages(packages: string[], onEvent: OnEvent): Promise<boolean>;
  /** Copy project files to where TeX runs. `changed` = paths edited since the last sync, or "all". */
  sync(project: Project, changed: Set<string> | "all", onEvent: OnEvent): Promise<void>;
  compile(req: CompileRequest, onEvent: OnEvent, signal?: AbortSignal): Promise<CompileResult>;
}
