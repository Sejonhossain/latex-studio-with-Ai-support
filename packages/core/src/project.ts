/** In-memory model of a LaTeX project. Shared by the web app, the desktop shell and the compile server. */

export type FileKind = "tex" | "bib" | "image" | "pdf" | "text" | "binary";
export type Engine = "pdflatex" | "xelatex" | "lualatex";

export interface ProjectFile {
  /** POSIX-style path relative to the project root, e.g. `chapters/intro.tex`. */
  path: string;
  kind: FileKind;
  /** Present for text files (tex, bib, sty, cls, md, …). */
  text?: string;
  /** Present for binary files (images, PDFs, fonts). */
  data?: Uint8Array;
  size: number;
  updatedAt: number;
}

export interface Project {
  id: string;
  name: string;
  mainFile: string;
  engine: Engine;
  files: Record<string, ProjectFile>;
  createdAt: number;
  updatedAt: number;
}

const TEXT_EXT = new Set([
  "tex", "ltx", "sty", "cls", "bst", "bbx", "cbx", "def", "cfg", "clo", "dtx", "ins",
  "md", "txt", "csv", "tsv", "json", "yaml", "yml", "toml", "py", "m", "r", "lua", "sh",
]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "svg", "eps", "bmp", "webp", "tif", "tiff"]);

export function extOf(path: string): string {
  const name = path.split("/").pop() ?? path;
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
}

export function kindOf(path: string): FileKind {
  const ext = extOf(path);
  if (ext === "tex" || ext === "ltx") return "tex";
  if (ext === "bib") return "bib";
  if (ext === "pdf") return "pdf";
  if (IMAGE_EXT.has(ext) && ext !== "svg" && ext !== "eps") return "image";
  if (TEXT_EXT.has(ext) || ext === "svg" || ext === "eps" || ext === "") return "text";
  return "binary";
}

export function isTextKind(kind: FileKind): boolean {
  return kind === "tex" || kind === "bib" || kind === "text";
}

export function normalizePath(p: string): string {
  const parts: string[] = [];
  for (const seg of p.replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

export function newId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return g.crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function makeFile(path: string, content: string | Uint8Array): ProjectFile {
  const kind = kindOf(path);
  const now = Date.now();
  if (typeof content === "string") {
    return { path, kind, text: content, size: content.length, updatedAt: now };
  }
  return { path, kind, data: content, size: content.byteLength, updatedAt: now };
}

/** Bytes of a file as it should be written to disk. */
export function fileBytes(f: ProjectFile): Uint8Array {
  if (f.data) return f.data;
  return new TextEncoder().encode(f.text ?? "");
}

/** Pick the most likely root document: has \documentclass and \begin{document}. */
export function detectMainFile(files: Record<string, ProjectFile>): string | null {
  const candidates = Object.values(files).filter(
    (f) => f.kind === "tex" && f.text && /^[^%\n]*\\documentclass/m.test(f.text) && /\\begin\{document\}/.test(f.text),
  );
  if (!candidates.length) return null;
  candidates.sort((a, b) => score(b.path) - score(a.path));
  return candidates[0].path;

  function score(p: string): number {
    const name = p.split("/").pop()!.toLowerCase();
    let s = 0;
    if (!p.includes("/")) s += 10;
    if (name === "main.tex") s += 5;
    if (/thesis|report|paper|root/.test(name)) s += 2;
    if (/previous|old|backup|copy/.test(name)) s -= 5;
    return s - p.split("/").length;
  }
}

export function emptyProject(name: string): Project {
  const now = Date.now();
  const main = `\\documentclass{article}
\\usepackage{amsmath}
\\title{${name}}
\\author{}
\\begin{document}
\\maketitle

\\section{Introduction}
Start writing here. Press Ctrl+Enter (or Cmd+Enter) to compile.

\\end{document}
`;
  return {
    id: newId(),
    name,
    mainFile: "main.tex",
    engine: "pdflatex",
    files: { "main.tex": makeFile("main.tex", main) },
    createdAt: now,
    updatedAt: now,
  };
}
