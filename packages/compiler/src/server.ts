import type { CompileEvent, CompileRequest, CompileResult, Project, SetupRequest, TexStatus } from "@latex-studio/core";
import { fileBytes } from "@latex-studio/core";
import type { CompilerBackend, OnEvent } from "./types";

export const DEFAULT_SERVER_URL = "http://127.0.0.1:7878";

/** Talks to services/compile-server running on the user's own computer (used by the website). */
export class ServerCompiler implements CompilerBackend {
  readonly id = "server" as const;
  readonly label = "Local compile server";
  constructor(public baseUrl = DEFAULT_SERVER_URL) {}

  private url(p: string) {
    return this.baseUrl.replace(/\/$/, "") + p;
  }

  async available() {
    try {
      const r = await fetch(this.url("/api/status"), { signal: AbortSignal.timeout(2500) });
      return r.ok;
    } catch {
      return false;
    }
  }

  async status(): Promise<TexStatus> {
    const r = await fetch(this.url("/api/status"));
    if (!r.ok) throw new Error(`Compile server answered ${r.status}`);
    return (await r.json()).tex as TexStatus;
  }

  async setup(_req: SetupRequest, onEvent: OnEvent): Promise<TexStatus> {
    const s = await this.status();
    if (s.distribution === "none") {
      onEvent({ stage: "setup", level: "warn", message: "The compile server found no TeX on this computer. Install MiKTeX from miktex.org (it installs missing packages by itself), then restart the server." });
    } else {
      onEvent({ stage: "setup", level: "success", message: s.notes[0] ?? "TeX is ready." });
    }
    return s;
  }

  async checkPackages(names: string[]) {
    const r = await fetch(this.url("/api/packages/check"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ packages: names }) });
    return ((await r.json()).missing ?? []) as string[];
  }

  async installPackages(packages: string[], onEvent: OnEvent) {
    const r = await fetch(this.url("/api/packages/install"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ packages }) });
    let ok = false;
    await readNdjson(r, (m) => {
      if (m.type === "event") onEvent(m.event as CompileEvent);
      if (m.type === "done") {
        ok = !!m.ok;
        if (m.error) onEvent({ stage: "packages", level: "error", message: String(m.error) });
      }
    });
    return ok;
  }

  async sync(project: Project, changed: Set<string> | "all", onEvent: OnEvent) {
    const paths = changed === "all" ? Object.keys(project.files) : [...changed].filter((p) => p in project.files);
    let i = 0;
    for (const p of paths) {
      i++;
      if (paths.length > 10 && (i % 10 === 0 || i === paths.length)) onEvent({ stage: "sync", message: `Copying files to the compiler (${i} of ${paths.length})`, progress: i / paths.length });
      const body = fileBytes(project.files[p]);
      const r = await fetch(this.url(`/api/projects/${project.id}/files?path=${encodeURIComponent(p)}`), { method: "PUT", body: body as BodyInit });
      if (!r.ok) throw new Error(`Could not copy ${p}: ${r.status}`);
    }
    if (changed === "all") {
      await fetch(this.url(`/api/projects/${project.id}/sync`), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keep: Object.keys(project.files) }) });
    }
  }

  async compile(req: CompileRequest, onEvent: OnEvent, signal?: AbortSignal): Promise<CompileResult> {
    const r = await fetch(this.url(`/api/projects/${req.projectId}/compile`), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req), signal });
    if (!r.ok) throw new Error(`Compile request failed: ${r.status}`);
    let result: Record<string, unknown> | null = null;
    await readNdjson(r, (m) => {
      if (m.type === "event") onEvent(m.event as CompileEvent);
      if (m.type === "result") result = m;
    });
    if (!result) throw new Error("The compile server closed the connection early.");
    const res = result as Record<string, unknown>;
    const q = `?main=${encodeURIComponent(req.mainFile)}&t=${res.stamp}`;
    const get = async (u: unknown) => (u ? new Uint8Array(await (await fetch(this.url(String(u)) + q)).arrayBuffer()) : null);
    return {
      ok: !!res.ok,
      pdf: await get(res.pdf),
      synctex: await get(res.synctex),
      log: String(res.log ?? ""),
      buildRoot: String(res.buildRoot ?? ""),
      durationMs: Number(res.durationMs ?? 0),
      passes: Number(res.passes ?? 0),
    };
  }
}

async function readNdjson(r: Response, on: (m: Record<string, unknown>) => void) {
  const reader = r.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) on(JSON.parse(line));
    }
  }
  if (buf.trim()) on(JSON.parse(buf));
}
