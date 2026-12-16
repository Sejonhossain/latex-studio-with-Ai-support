import { unzipSync, zipSync, strFromU8 } from "fflate";
import { type Project, type ProjectFile, detectMainFile, isTextKind, kindOf, makeFile, newId, normalizePath } from "./project";

const SKIP = [/^__MACOSX\//, /(^|\/)\.DS_Store$/, /(^|\/)Thumbs\.db$/, /(^|\/)\.git\//];
/** Build artefacts we never import: they are regenerated on compile. */
const BUILD_EXT = /\.(aux|log|out|toc|lof|lot|fls|fdb_latexmk|synctex\.gz|synctex|bbl|blg|bcf|run\.xml|nlo|nls|ilg|idx|ind|xdv)$/i;

export interface ZipImportResult {
  project: Project;
  skipped: string[];
  warnings: string[];
}

export interface ZipImportOptions {
  name?: string;
  /** Called for each file as it is unpacked, for progress messages. */
  onFile?: (path: string, index: number, total: number) => void;
}

export function importZip(bytes: Uint8Array, opts: ZipImportOptions = {}): ZipImportResult {
  const entries = unzipSync(bytes);
  let paths = Object.keys(entries).filter((p) => !p.endsWith("/"));
  const skipped: string[] = [];
  const warnings: string[] = [];

  paths = paths.filter((p) => {
    if (SKIP.some((r) => r.test(p)) || BUILD_EXT.test(p)) {
      skipped.push(p);
      return false;
    }
    return true;
  });

  // Strip a single shared top-level folder ("CSE_400_Report/main.tex" → "main.tex").
  const prefix = commonTopFolder(paths);
  const files: Record<string, ProjectFile> = {};
  paths.forEach((raw, i) => {
    const path = normalizePath(prefix ? raw.slice(prefix.length) : raw);
    if (!path) return;
    opts.onFile?.(path, i + 1, paths.length);
    const data = entries[raw];
    const kind = kindOf(path);
    if (isTextKind(kind)) {
      let text: string;
      try {
        text = strFromU8(data);
      } catch {
        text = new TextDecoder("latin1").decode(data);
        warnings.push(`${path} is not UTF-8; it was read as Latin-1.`);
      }
      files[path] = makeFile(path, text);
    } else {
      files[path] = makeFile(path, data);
    }
  });

  const mainFile = detectMainFile(files);
  if (!mainFile) warnings.push("No file with \\documentclass and \\begin{document} was found. Pick the main file in the file list.");
  const now = Date.now();
  const name = opts.name ?? (prefix ? prefix.replace(/\/$/, "") : "Imported project");

  return {
    project: {
      id: newId(),
      name,
      mainFile: mainFile ?? Object.keys(files).find((p) => p.endsWith(".tex")) ?? "main.tex",
      engine: "pdflatex",
      files,
      createdAt: now,
      updatedAt: now,
    },
    skipped,
    warnings,
  };
}

function commonTopFolder(paths: string[]): string {
  if (!paths.length) return "";
  const first = paths[0].split("/")[0];
  if (!paths.every((p) => p.startsWith(first + "/"))) return "";
  return first + "/";
}

export function exportZip(project: Project): Uint8Array {
  const out: Record<string, Uint8Array> = {};
  for (const f of Object.values(project.files)) {
    out[`${project.name}/${f.path}`] = f.data ?? new TextEncoder().encode(f.text ?? "");
  }
  return zipSync(out, { level: 6 });
}
