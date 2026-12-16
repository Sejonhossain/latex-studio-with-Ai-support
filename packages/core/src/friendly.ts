/** Friendly, short status messages for the setup / compile panel. */
import type { ProjectScan } from "./scan";

export function scanSummary(scan: ProjectScan): string[] {
  const out: string[] = [];
  const pk = new Set(scan.packages.map((p) => p.name)).size;
  out.push(`Found ${pk} package${pk === 1 ? "" : "s"}${scan.documentClass ? ` and the “${scan.documentClass.name}” class` : ""}.`);
  if (scan.fonts.length) out.push(`Fonts: ${scan.fonts.join(", ")}.`);
  if (scan.bibliography.tool) {
    const files = scan.bibliography.files.join(", ") || "no .bib file yet";
    out.push(`Bibliography with ${scan.bibliography.tool === "biber" ? "biblatex + Biber" : "BibTeX"} (${files}${scan.bibliography.style ? `, style ${scan.bibliography.style}` : ""}).`);
  }
  if (scan.bibliography.missing.length) out.push(`Missing bibliography file: ${scan.bibliography.missing.join(", ")}.`);
  if (scan.missingIncludes.length) out.push(`Missing input files: ${scan.missingIncludes.slice(0, 5).join(", ")}${scan.missingIncludes.length > 5 ? "…" : ""}.`);
  if (scan.missingGraphics.length) out.push(`${scan.missingGraphics.length} image${scan.missingGraphics.length === 1 ? " is" : "s are"} referenced but not in the project.`);
  if (scan.suggestedEngine !== "pdflatex") out.push(`This project needs ${scan.suggestedEngine === "xelatex" ? "XeLaTeX" : "LuaLaTeX"} (it uses system fonts).`);
  return out;
}

export function engineLabel(engine: string): string {
  return engine === "xelatex" ? "XeLaTeX" : engine === "lualatex" ? "LuaLaTeX" : "pdfLaTeX";
}

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}
