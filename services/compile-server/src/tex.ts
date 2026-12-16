/**
 * Finds a TeX distribution on this machine and runs builds with it. This mirrors the Rust code in
 * apps/desktop/src-tauri/src/tex.rs so the website (via this server) and the desktop app behave alike.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import type { CompileEvent, CompileRequest, Distribution, Engine, TexStatus } from "@latex-studio/core";
import { parseTexLog } from "@latex-studio/core";

const isWin = process.platform === "win32";

function which(cmd: string): string | null {
  const exts = isWin ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    for (const e of exts) {
      const p = join(dir, cmd + e);
      if (dir && existsSync(p)) return p;
    }
  }
  return null;
}

function versionOf(cmd: string, args = ["--version"]): string | null {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 10_000 });
  if (r.status !== 0 && !r.stdout) return null;
  return (r.stdout || r.stderr).split("\n")[0]?.trim() ?? null;
}

export function detectTex(): TexStatus {
  const notes: string[] = [];
  const pdflatex = which("pdflatex");
  const tectonic = which("tectonic");
  let distribution: Distribution = "none";
  let version: string | null = null;
  if (pdflatex) {
    version = versionOf(pdflatex);
    distribution = /MiKTeX/i.test(version ?? "") ? "miktex" : "texlive";
    notes.push(`${distribution === "miktex" ? "MiKTeX" : "TeX Live"} found: ${version}`);
  } else if (tectonic) {
    distribution = "tectonic";
    version = versionOf(tectonic);
    notes.push(`Tectonic found: ${version}`);
  } else {
    notes.push("No TeX distribution found. Install MiKTeX (https://miktex.org) or TeX Live, or use the desktop app, which sets one up for you.");
  }
  const engines = (["pdflatex", "xelatex", "lualatex"] as Engine[]).filter((e) => distribution === "tectonic" ? e === "xelatex" : !!which(e));
  const latexmk = !!which("latexmk") && !!which("perl");
  return {
    distribution,
    version,
    latexmk,
    engines: distribution === "tectonic" ? ["pdflatex", "xelatex"] : engines,
    biber: !!which("biber"),
    bibtex: !!which("bibtex") || distribution === "tectonic",
    autoInstall: distribution === "miktex" || distribution === "tectonic",
    managedRoot: null,
    notes,
  };
}

/** Which of these .sty/.cls names TeX cannot find. Uses kpsewhich (TeX Live and MiKTeX both ship it). */
export function missingPackages(names: string[]): string[] {
  const kpse = which("kpsewhich");
  if (!kpse || !names.length) return [];
  const files = names.map((n) => (/\.\w+$/.test(n) ? n : `${n}.sty`));
  const r = spawnSync(kpse, files, { encoding: "utf8", timeout: 30_000 });
  const found = new Set((r.stdout ?? "").split(/\r?\n/).filter(Boolean).map((p) => p.replace(/\\/g, "/").split("/").pop()));
  return names.filter((n, i) => !found.has(files[i]));
}

type Emit = (e: CompileEvent) => void;

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, onLine: (l: string) => void, signal?: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    const abort = () => child.kill();
    signal?.addEventListener("abort", abort);
    let buf = "";
    const feed = (d: Buffer) => {
      buf += d.toString("utf8");
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        onLine(buf.slice(0, i).replace(/\r$/, ""));
        buf = buf.slice(i + 1);
      }
    };
    child.stdout.on("data", feed);
    child.stderr.on("data", feed);
    child.on("error", reject);
    child.on("close", (code) => {
      signal?.removeEventListener("abort", abort);
      if (buf) onLine(buf);
      resolve(code ?? 1);
    });
  });
}

/** Creates build/<dir> for every folder holding .tex files, so \include can write its .aux files. */
function mirrorDirs(projectDir: string, buildDir: string) {
  const walk = (rel: string) => {
    for (const e of readdirSync(join(projectDir, rel), { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      mkdirSync(join(buildDir, r), { recursive: true });
      walk(r);
    }
  };
  mkdirSync(buildDir, { recursive: true });
  walk("");
}

export interface BuildOutput {
  ok: boolean;
  pdfPath: string | null;
  synctexPath: string | null;
  log: string;
  buildRoot: string;
  passes: number;
  durationMs: number;
}

const BUILD = ".build";

export async function build(projectDir: string, req: CompileRequest, emit: Emit, signal?: AbortSignal): Promise<BuildOutput> {
  const t0 = Date.now();
  const status = detectTex();
  const buildDir = join(projectDir, BUILD);
  mirrorDirs(projectDir, buildDir);
  const base = req.mainFile.replace(/\.tex$/, "");
  const jobDir = dirname(join(buildDir, req.mainFile));
  const env = {
    ...process.env,
    BIBINPUTS: projectDir + delimiter,
    BSTINPUTS: projectDir + delimiter,
    max_print_line: "10000",
  };

  if (status.distribution === "none") {
    emit({ stage: "error", level: "error", message: "No TeX distribution found on this computer. See the setup panel for how to install one." });
    return { ok: false, pdfPath: null, synctexPath: null, log: "", buildRoot: projectDir, passes: 0, durationMs: Date.now() - t0 };
  }

  let passes = 0;
  const onTexLine = (line: string) => {
    let m: RegExpExecArray | null;
    if ((m = /\((\.\/[^()\s]+\.tex)/.exec(line))) emit({ stage: "latex", message: `Typesetting ${m[1].slice(2)}`, detail: line });
    else if ((m = /Installing package (\S+)|installing package (\S+)/i.exec(line))) emit({ stage: "packages", level: "info", message: `Installing missing package “${m[1] ?? m[2]}”…`, detail: line });
    else if (/^(!|.*:\d+: )/.test(line)) emit({ stage: "latex", level: "error", message: line.replace(/^!\s*/, ""), detail: line });
    else emit({ stage: "latex", message: "", detail: line });
  };

  if (status.distribution === "tectonic") {
    emit({ stage: "latex", message: "Compiling with Tectonic (it downloads packages as needed)…" });
    const code = await run("tectonic", ["--synctex", "--keep-logs", "--keep-intermediates", "--outdir", buildDir, req.mainFile], projectDir, env, onTexLine, signal);
    passes = 1;
    return finish(code === 0);
  }

  const engine = status.engines.includes(req.engine) ? req.engine : "pdflatex";
  const engineArgs = [
    "-synctex=1", "-interaction=nonstopmode", "-file-line-error", "-no-shell-escape",
    `-output-directory=${BUILD}`,
    ...(status.distribution === "miktex" ? ["-enable-installer"] : []),
    req.mainFile,
  ];
  const label = engine === "xelatex" ? "XeLaTeX" : engine === "lualatex" ? "LuaLaTeX" : "pdfLaTeX";
  const pass = async (why: string) => {
    passes++;
    emit({ stage: "latex", message: `Running ${label} — pass ${passes}${why ? ` (${why})` : ""}`, progress: Math.min(0.15 + passes * 0.2, 0.9) });
    return run(engine, engineArgs, projectDir, env, onTexLine, signal);
  };

  await pass("");
  const logPath = join(jobDir, `${base.split("/").pop()}.log`);
  const auxPath = join(jobDir, `${base.split("/").pop()}.aux`);
  const readLog = () => (existsSync(logPath) ? readFileSync(logPath, "latin1") : "");

  if (/Fatal error occurred|Emergency stop/.test(readLog()) && !existsSync(join(jobDir, `${base.split("/").pop()}.pdf`))) {
    emit({ stage: "error", level: "error", message: "The compile stopped on an error. See the problems list." });
    return finish(false);
  }
  let ranExtra = false;
  const aux = existsSync(auxPath) ? readFileSync(auxPath, "latin1") : "";
  const bcf = join(jobDir, `${base.split("/").pop()}.bcf`);
  if ((req.bibTool === "biber" || existsSync(bcf)) && existsSync(bcf)) {
    emit({ stage: "bibliography", message: "Building the bibliography with Biber…" });
    await run("biber", ["--input-directory", projectDir, "--output-directory", jobDir, base.split("/").pop()!], projectDir, env, (l) => emit({ stage: "bibliography", message: "", detail: l }), signal);
    ranExtra = true;
  } else if (/\\bibdata\{/.test(aux)) {
    emit({ stage: "bibliography", message: "Building the bibliography with BibTeX…" });
    await run("bibtex", [base.split("/").pop()!], jobDir, env, (l) => emit({ stage: "bibliography", level: /^(I couldn't|Warning--|---)/.test(l) ? "warn" : undefined, message: "", detail: l }), signal);
    ranExtra = true;
  }
  const nlo = join(jobDir, `${base.split("/").pop()}.nlo`);
  if (existsSync(nlo) && statSync(nlo).size > 0) {
    emit({ stage: "index", message: "Building the nomenclature…" });
    await run("makeindex", [`${base.split("/").pop()}.nlo`, "-s", "nomencl.ist", "-o", `${base.split("/").pop()}.nls`], jobDir, env, (l) => emit({ stage: "index", message: "", detail: l }), signal);
    ranExtra = true;
  }
  const idx = join(jobDir, `${base.split("/").pop()}.idx`);
  if (existsSync(idx) && statSync(idx).size > 0) {
    emit({ stage: "index", message: "Building the index…" });
    await run("makeindex", [`${base.split("/").pop()}.idx`], jobDir, env, (l) => emit({ stage: "index", message: "", detail: l }), signal);
    ranExtra = true;
  }

  if (ranExtra) await pass("adding references");
  let code = 0;
  while (passes < 5 && parseTexLog(readLog(), req.mainFile).rerunNeeded) code = await pass("fixing cross-references");
  if (passes === 1 && !ranExtra && /\\(tableofcontents|listoffigures|listoftables|ref|cite)/.test(aux + readLog())) code = await pass("fixing cross-references");
  void code;
  return finish(existsSync(join(jobDir, `${base.split("/").pop()}.pdf`)));

  function finish(ok: boolean): BuildOutput {
    const name = base.split("/").pop()!;
    const pdf = join(jobDir, `${name}.pdf`);
    const sync = join(jobDir, `${name}.synctex.gz`);
    const log = existsSync(join(jobDir, `${name}.log`)) ? readFileSync(join(jobDir, `${name}.log`), "latin1") : "";
    return {
      ok: ok && existsSync(pdf),
      pdfPath: existsSync(pdf) ? pdf : null,
      synctexPath: existsSync(sync) ? sync : null,
      log,
      buildRoot: projectDir,
      passes,
      durationMs: Date.now() - t0,
    };
  }
}
