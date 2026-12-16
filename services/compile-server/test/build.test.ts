import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, detectTex } from "../src/tex";

const hasTex = detectTex().distribution !== "none";

describe.skipIf(!hasTex)("build pipeline (needs TeX installed)", () => {
  it("runs pdfLaTeX, BibTeX and the rerun passes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ls-build-"));
    mkdirSync(join(dir, "chapters"));
    writeFileSync(join(dir, "main.tex"), "\\documentclass{article}\n\\begin{document}\n\\tableofcontents\n\\section{A}\\label{a}\nSee \\ref{a} and \\cite{k}.\n\\input{chapters/b}\n\\bibliographystyle{plain}\n\\bibliography{refs}\n\\end{document}\n");
    writeFileSync(join(dir, "chapters/b.tex"), "Second file.\n");
    writeFileSync(join(dir, "refs.bib"), "@book{k, title={T}, author={A. Author}, year={2020}, publisher={P}}\n");
    const stages = new Set<string>();
    const out = await build(dir, { projectId: "t", mainFile: "main.tex", engine: "pdflatex", bibTool: "bibtex" }, (e) => stages.add(e.stage));
    expect(out.ok).toBe(true);
    expect(stages.has("bibliography")).toBe(true);
    expect(out.passes).toBeGreaterThanOrEqual(2);
    expect(existsSync(out.synctexPath!)).toBe(true);
  }, 120_000);

  it("stops after one pass on a fatal error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ls-build-"));
    writeFileSync(join(dir, "main.tex"), "\\documentclass{article}\n\\usepackage{this-package-does-not-exist}\n\\begin{document}x\\end{document}\n");
    const out = await build(dir, { projectId: "t", mainFile: "main.tex", engine: "pdflatex", bibTool: null }, () => {});
    expect(out.ok).toBe(false);
    expect(out.passes).toBe(1);
  }, 60_000);
});
