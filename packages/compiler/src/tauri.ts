import { Channel, invoke } from "@tauri-apps/api/core";
import type { CompileEvent, CompileRequest, CompileResult, Project, SetupRequest, TexStatus } from "@latex-studio/core";
import { fileBytes } from "@latex-studio/core";
import type { CompilerBackend, OnEvent } from "./types";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Runs TeX through the desktop shell (apps/desktop/src-tauri/src/tex.rs). */
export class TauriCompiler implements CompilerBackend {
  readonly id = "desktop" as const;
  readonly label = "This computer (desktop app)";

  async available() {
    return isTauri();
  }

  status() {
    return invoke<TexStatus>("tex_status");
  }

  setup(req: SetupRequest, onEvent: OnEvent) {
    const ch = new Channel<CompileEvent>();
    ch.onmessage = onEvent;
    return invoke<TexStatus>("tex_setup", { prefer: req.prefer, onEvent: ch });
  }

  checkPackages(names: string[]) {
    return invoke<string[]>("tex_missing_packages", { names });
  }

  installPackages(packages: string[], onEvent: OnEvent) {
    const ch = new Channel<CompileEvent>();
    ch.onmessage = onEvent;
    return invoke<boolean>("tex_install_packages", { packages, onEvent: ch });
  }

  async sync(project: Project, changed: Set<string> | "all", onEvent: OnEvent) {
    const paths = changed === "all" ? Object.keys(project.files) : [...changed].filter((p) => p in project.files);
    let i = 0;
    for (const p of paths) {
      i++;
      if (paths.length > 10 && (i % 10 === 0 || i === paths.length)) onEvent({ stage: "sync", message: `Saving files (${i} of ${paths.length})`, progress: i / paths.length });
      await invoke("project_write_file", fileBytes(project.files[p]), {
        headers: { "x-project": project.id, "x-path": encodeURIComponent(p) },
      });
    }
    if (changed === "all") await invoke("project_prune", { projectId: project.id, keep: Object.keys(project.files) });
  }

  async compile(req: CompileRequest, onEvent: OnEvent): Promise<CompileResult> {
    const ch = new Channel<CompileEvent>();
    ch.onmessage = onEvent;
    const meta = await invoke<{ ok: boolean; log: string; buildRoot: string; durationMs: number; passes: number; hasPdf: boolean; hasSynctex: boolean }>("tex_compile", { req, onEvent: ch });
    const read = async (kind: "pdf" | "synctex") => new Uint8Array(await invoke<ArrayBuffer>("project_read_output", { projectId: req.projectId, mainFile: req.mainFile, kind }));
    return {
      ok: meta.ok,
      pdf: meta.hasPdf ? await read("pdf") : null,
      synctex: meta.hasSynctex ? await read("synctex") : null,
      log: meta.log,
      buildRoot: meta.buildRoot,
      durationMs: meta.durationMs,
      passes: meta.passes,
    };
  }
}
