import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { SyncTex, importZip, parseTexLog, relativeSourcePath, scanProject, stripComments } from "../src";

const fx = (n: string) => readFileSync(join(__dirname, "fixtures", n));

describe("zip import", () => {
  it("strips the shared top folder, skips build files and finds the main file", () => {
    const zip = zipSync({
      "thesis/main.tex": strToU8("\\documentclass{report}\n\\begin{document}\nHi\n\\end{document}\n"),
      "thesis/chapters/a.tex": strToU8("A"),
      "thesis/main.aux": strToU8("junk"),
      "thesis/images/x.png": new Uint8Array([137, 80, 78, 71]),
      "__MACOSX/thesis/._main.tex": strToU8("junk"),
    });
    const { project, skipped } = importZip(zip);
    expect(project.name).toBe("thesis");
    expect(project.mainFile).toBe("main.tex");
    expect(Object.keys(project.files).sort()).toEqual(["chapters/a.tex", "images/x.png", "main.tex"]);
    expect(project.files["images/x.png"].data).toBeInstanceOf(Uint8Array);
    expect(skipped).toHaveLength(2);
  });
});

describe("scanner", () => {
  it("finds packages, providers, bibliography and engine", () => {
    const zip = zipSync({
      "main.tex": strToU8(
        "\\documentclass[12pt]{report}\n\\usepackage{algpseudocode,amssymb}\n% \\usepackage{ignored}\n\\usepackage[backend=biber,style=ieee]{biblatex}\n\\addbibresource{refs.bib}\n\\begin{document}\\input{chapters/one}\\includegraphics{missing}\\end{document}",
      ),
      "chapters/one.tex": strToU8("\\usepackage{fontspec}\\setmainfont{Times New Roman}"),
    });
    const scan = scanProject(importZip(zip).project);
    const names = scan.packages.map((p) => p.name);
    expect(names).toContain("algpseudocode");
    expect(names).not.toContain("ignored");
    expect(scan.requiredDistPackages).toContain("algorithmicx");
    expect(scan.requiredDistPackages).toContain("amsfonts");
    expect(scan.bibliography).toMatchObject({ tool: "biber", files: ["refs.bib"], style: "ieee", missing: ["refs.bib"] });
    expect(scan.fonts).toContain("Times New Roman");
    expect(scan.suggestedEngine).toBe("xelatex");
    expect(scan.missingGraphics).toEqual(["missing"]);
  });

  it("keeps escaped percent signs", () => {
    expect(stripComments("50\\% done % comment")).toBe("50\\% done ");
  });
});

describe("synctex", () => {
  const st = SyncTex.from(new Uint8Array(fx("small.synctex.gz")), "/tmp/fx");

  it("maps paths relative to the build folder", () => {
    expect(relativeSourcePath("/tmp/fx/./chapters/two.tex", "/tmp/fx")).toBe("chapters/two.tex");
    expect(relativeSourcePath("/usr/share/texmf/tex/latex/base/article.cls", "/tmp/fx")).toBe("/usr/share/texmf/tex/latex/base/article.cls");
  });

  it("forward search finds the line in the PDF and inverse search comes back", () => {
    for (const [file, line] of [["main.tex", 5], ["chapters/two.tex", 2], ["chapters/two.tex", 4]] as const) {
      const rects = st.forward(file, line);
      expect(rects.length, `${file}:${line}`).toBeGreaterThan(0);
      const r = rects[0];
      const back = st.inverse(r.page, r.x + 5, r.y + r.height / 2);
      expect(back?.file).toBe(file);
      expect(Math.abs((back?.line ?? 0) - line)).toBeLessThanOrEqual(1);
    }
  });
});

describe("log parser", () => {
  it("reads pages and has no errors for a clean log", () => {
    const log = parseTexLog(fx("small-log.txt").toString("latin1"));
    expect(log.errors).toBe(0);
    expect(log.pages).toBe(1);
  });

  it("finds file:line errors and missing packages", () => {
    const log = parseTexLog("(./main.tex\n! LaTeX Error: File `xurl.sty' not found.\n\nl.12 \\usepackage\n./chapters/a.tex:7: Undefined control sequence.\nl.7 \\foo\n");
    expect(log.missingFiles).toEqual(["xurl.sty"]);
    const errs = log.entries.filter((e) => e.level === "error");
    expect(errs[0]).toMatchObject({ file: "main.tex", line: 12 });
    expect(errs[1]).toMatchObject({ file: "chapters/a.tex", line: 7, message: "Undefined control sequence." });
  });
});
