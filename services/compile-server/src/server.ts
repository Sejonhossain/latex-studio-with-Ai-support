/**
 * LaTeX Studio local compile server.
 *
 * The website cannot run TeX by itself, so it talks to this small server on your own computer
 * (the desktop app does not need it: it runs TeX directly). Start it with `pnpm dev:server`.
 * It listens on 127.0.0.1 only and accepts requests only from the origins in ALLOWED_ORIGINS.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import type { CompileEvent, CompileRequest } from "@latex-studio/core";
import { build, detectTex, missingPackages } from "./tex";

const PORT = Number(process.env.PORT ?? 7878);
const HOST = process.env.HOST ?? "127.0.0.1";
const WORKSPACE = resolve(process.env.LATEX_STUDIO_WORKSPACE ?? join(homedir(), ".latex-studio-workspace"));
const ALLOWED = (process.env.ALLOWED_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,https://latex-studio.pages.dev,tauri://localhost,http://tauri.localhost")
  .split(",").map((s) => s.trim()).filter(Boolean);

mkdirSync(WORKSPACE, { recursive: true });

function cors(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin;
  if (origin && !ALLOWED.includes(origin) && !ALLOWED.includes("*")) {
    res.writeHead(403).end("Origin not allowed. Add it to ALLOWED_ORIGINS.");
    return false;
  }
  if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET,PUT,POST,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  return true;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
function projectDir(id: string): string {
  if (!ID.test(id)) throw new HttpError(400, "Bad project id");
  return join(WORKSPACE, id);
}
function safeJoin(root: string, rel: string): string {
  const p = resolve(root, rel);
  if (!p.startsWith(root + sep)) throw new HttpError(400, "Path escapes the project");
  return p;
}
class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

async function body(req: IncomingMessage, limit = 200 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > limit) throw new HttpError(413, "Too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}
const json = async <T>(req: IncomingMessage) => JSON.parse((await body(req, 5_000_000)).toString("utf8") || "{}") as T;
function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
}
function ndjson(res: ServerResponse) {
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
  return (obj: unknown) => res.write(JSON.stringify(obj) + "\n");
}

function listFiles(root: string, rel = ""): string[] {
  if (!existsSync(join(root, rel))) return [];
  const out: string[] = [];
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (e.name === ".build") continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(root, r));
    else out.push(r);
  }
  return out;
}

const server = createServer(async (req, res) => {
  try {
    if (!cors(req, res)) return;
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    const parts = url.pathname.split("/").filter(Boolean); // api, projects, :id, ...

    if (url.pathname === "/api/status" && req.method === "GET") {
      return send(res, 200, { server: "latex-studio-compile-server", version: "0.1.0", tex: detectTex() });
    }
    if (url.pathname === "/api/packages/check" && req.method === "POST") {
      const { packages } = await json<{ packages: string[] }>(req);
      return send(res, 200, { missing: missingPackages(packages ?? []) });
    }
    if (url.pathname === "/api/packages/install" && req.method === "POST") {
      const { packages } = await json<{ packages: string[] }>(req);
      return installPackages(packages ?? [], ndjson(res), res);
    }
    if (parts[0] === "api" && parts[1] === "projects" && parts[2]) {
      const dir = projectDir(parts[2]);
      const action = parts[3];
      if (action === "files" && req.method === "PUT") {
        const rel = url.searchParams.get("path") ?? "";
        const p = safeJoin(dir, rel);
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, await body(req));
        return send(res, 200, { ok: true });
      }
      if (action === "files" && req.method === "GET") {
        const files = listFiles(dir).map((f) => ({ path: f, size: statSync(join(dir, f)).size, mtime: statSync(join(dir, f)).mtimeMs }));
        return send(res, 200, { files });
      }
      if (action === "sync" && req.method === "POST") {
        // Remove files the editor no longer has (renamed / deleted).
        const { keep } = await json<{ keep: string[] }>(req);
        const k = new Set(keep);
        let removed = 0;
        for (const f of listFiles(dir)) if (!k.has(f)) { rmSync(safeJoin(dir, f)); removed++; }
        return send(res, 200, { removed });
      }
      if (action === "compile" && req.method === "POST") {
        const r = await json<CompileRequest>(req);
        mkdirSync(dir, { recursive: true });
        const write = ndjson(res);
        const ac = new AbortController();
        res.on("close", () => { if (!res.writableEnded) ac.abort(); });
        const out = await build(dir, { ...r, projectId: parts[2] }, (event: CompileEvent) => write({ type: "event", event: { ...event, time: Date.now() } }), ac.signal);
        write({
          type: "result",
          ok: out.ok,
          log: out.log,
          buildRoot: out.buildRoot,
          passes: out.passes,
          durationMs: out.durationMs,
          pdf: out.pdfPath ? `/api/projects/${parts[2]}/output/pdf` : null,
          synctex: out.synctexPath ? `/api/projects/${parts[2]}/output/synctex` : null,
          stamp: Date.now(),
        });
        return void res.end();
      }
      if (action === "output" && req.method === "GET") {
        const main = (url.searchParams.get("main") ?? "main.tex").replace(/\.tex$/, "");
        const p = safeJoin(dir, `.build/${main}.${parts[4] === "synctex" ? "synctex.gz" : "pdf"}`);
        if (!existsSync(p)) throw new HttpError(404, "No output yet");
        res.writeHead(200, { "content-type": parts[4] === "synctex" ? "application/gzip" : "application/pdf", "cache-control": "no-store" });
        return void createReadStream(p).pipe(res);
      }
      if (!action && req.method === "DELETE") {
        rmSync(dir, { recursive: true, force: true });
        return send(res, 200, { ok: true });
      }
    }
    send(res, 404, { error: "Not found" });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (!res.headersSent) send(res, status, { error: (e as Error).message });
    else res.end();
  }
});

function installPackages(pkgs: string[], write: (o: unknown) => void, res: ServerResponse) {
  const status = detectTex();
  const safe = pkgs.filter((p) => /^[A-Za-z0-9._-]+$/.test(p));
  if (!safe.length) { write({ type: "done", ok: true, installed: [] }); return void res.end(); }
  let cmd: string;
  let args: string[];
  if (status.distribution === "miktex") { cmd = "miktex"; args = ["packages", "install", ...safe]; }
  else if (status.distribution === "texlive") { cmd = "tlmgr"; args = ["install", ...safe]; }
  else {
    write({ type: "event", event: { stage: "packages", level: "info", message: "Tectonic fetches packages by itself during the compile." } });
    write({ type: "done", ok: true, installed: [] });
    return void res.end();
  }
  write({ type: "event", event: { stage: "packages", message: `Installing ${safe.length} package${safe.length === 1 ? "" : "s"}: ${safe.join(", ")}` } });
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
  const onData = (d: Buffer) => d.toString().split(/\r?\n/).filter(Boolean).forEach((l) => write({ type: "event", event: { stage: "packages", message: "", detail: l } }));
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("error", (e) => { write({ type: "done", ok: false, error: e.message }); res.end(); });
  child.on("close", (code) => {
    write({ type: "done", ok: code === 0, error: code === 0 ? undefined : status.distribution === "texlive" ? "tlmgr failed. On Linux TeX Live from your package manager cannot install packages this way: install texlive-full or the matching texlive-* package." : `Package install exited with code ${code}` });
    res.end();
  });
}

server.listen(PORT, HOST, () => {
  const t = detectTex();
  console.log(`LaTeX Studio compile server on http://${HOST}:${PORT}`);
  console.log(`Workspace: ${WORKSPACE}`);
  for (const n of t.notes) console.log(n);
});
