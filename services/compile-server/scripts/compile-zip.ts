/**
 * Compile a project .zip from the command line with the same pipeline the app uses:
 *   pnpm --filter @latex-studio/compile-server compile-zip path/to/project.zip
 * Prints the friendly progress messages, the problems found, and a SyncTeX round trip.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SyncTex, fileBytes, importZip, parseTexLog, scanProject, scanSummary } from "@latex-studio/core";
import { build, missingPackages } from "../src/tex";

const zipPath = process.argv[2];
if (!zipPath) {
  console.error("usage: compile-zip <project.zip>");
  process.exit(2);
}
const { project, warnings } = importZip(new Uint8Array(readFileSync(zipPath)));
console.log(`${Object.keys(project.files).length} files, main file ${project.mainFile}`);
warnings.forEach((w) => console.log(`warning: ${w}`));
const scan = scanProject(project);
scanSummary(scan).forEach((l) => console.log(l));
const missing = missingPackages([...new Set(scan.packages.filter((p) => !p.builtin).map((p) => p.name))]);
console.log(missing.length ? `Missing packages: ${missing.join(", ")}` : "All packages installed.");

const dir = join(tmpdir(), `latex-studio-${project.id}`);
rmSync(dir, { recursive: true, force: true });
for (const f of Object.values(project.files)) {
  const p = join(dir, f.path);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, fileBytes(f));
}
const out = await build(dir, { projectId: project.id, mainFile: project.mainFile, engine: scan.suggestedEngine, bibTool: scan.bibliography.tool }, (e) => {
  if (e.message && !e.message.startsWith("Typesetting")) console.log(`[${e.stage}] ${e.message}`);
});
const log = parseTexLog(out.log, project.mainFile, out.buildRoot);
console.log(`${out.ok ? "OK" : "FAILED"}: ${out.passes} passes, ${(out.durationMs / 1000).toFixed(1)} s, ${log.pages ?? 0} pages, ${log.errors} errors, ${log.warnings} warnings`);
log.entries.filter((e) => e.level === "error").slice(0, 10).forEach((e) => console.log(`  ${e.file}:${e.line ?? "?"} ${e.message}`));
if (out.synctexPath) {
  const st = SyncTex.from(new Uint8Array(readFileSync(out.synctexPath)), out.buildRoot);
  const r = st.forward(project.mainFile, 1)[0] ?? null;
  console.log(`SyncTeX: ${st.data.pages.size} pages indexed${r ? `, ${project.mainFile}:1 → page ${r.page}` : ""}`);
}
console.log(`Output: ${out.pdfPath ?? "none"}`);
