import type { Engine, Project } from "./project";
import { normalizePath } from "./project";
import { distributionPackage } from "./texPackages";

export interface UsedPackage {
  /** LaTeX name as written in \usepackage, e.g. `algpseudocode`. */
  name: string;
  options: string;
  file: string;
  line: number;
  /** Distribution package that provides it (MiKTeX/TeX Live), e.g. `algorithmicx`. */
  provider: string;
  /** Part of every LaTeX install; never needs installing. */
  builtin: boolean;
}

export interface ProjectScan {
  documentClass: { name: string; options: string } | null;
  packages: UsedPackage[];
  /** Fonts the project asks for (font packages and fontspec font names). */
  fonts: string[];
  bibliography: {
    tool: "bibtex" | "biber" | null;
    files: string[];
    style: string | null;
    missing: string[];
  };
  /** Files pulled in with \input / \include / \subfile. */
  includes: string[];
  missingIncludes: string[];
  missingGraphics: string[];
  suggestedEngine: Engine;
  /** Distribution packages to make sure are installed (deduplicated). */
  requiredDistPackages: string[];
}

/** Remove comments while keeping line numbers (escaped \% is kept). */
export function stripComments(src: string): string {
  return src
    .split("\n")
    .map((l) => {
      for (let i = 0; i < l.length; i++) {
        if (l[i] === "%" && (i === 0 || l[i - 1] !== "\\" || (i > 1 && l[i - 2] === "\\"))) return l.slice(0, i);
      }
      return l;
    })
    .join("\n");
}

function lineAt(src: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) n++;
  return n;
}

const FONT_PACKAGES = new Set([
  "lmodern", "times", "mathptmx", "newtxtext", "newtxmath", "newpxtext", "newpxmath", "txfonts", "pxfonts",
  "palatino", "helvet", "courier", "charter", "libertine", "libertinus", "sourcesanspro", "sourceserifpro",
  "roboto", "noto", "fourier", "kpfonts", "stix", "stix2", "xcharter", "baskervald", "ebgaramond", "garamondx",
  "tgtermes", "tgpagella", "tgheros", "tgbonum", "inconsolata", "beramono", "fira", "opensans", "lato", "cmbright",
]);

export function scanProject(project: Project): ProjectScan {
  const packages: UsedPackage[] = [];
  const fonts = new Set<string>();
  const bibFiles = new Set<string>();
  const includes = new Set<string>();
  const graphics: string[] = [];
  let documentClass: ProjectScan["documentClass"] = null;
  let bibTool: "bibtex" | "biber" | null = null;
  let bibStyle: string | null = null;
  const graphicsPaths: string[] = [""];
  let needsUnicodeEngine = false;
  let wantsLua = false;

  const texFiles = Object.values(project.files).filter((f) => f.kind === "tex" || /\.(sty|cls)$/.test(f.path));
  const localSty = new Set(
    Object.keys(project.files).filter((p) => /\.(sty|cls)$/.test(p)).map((p) => p.split("/").pop()!.replace(/\.(sty|cls)$/, "")),
  );

  for (const f of texFiles) {
    if (!f.text) continue;
    const src = stripComments(f.text);
    let m: RegExpExecArray | null;

    const cls = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/.exec(src);
    if (cls && !documentClass) documentClass = { name: cls[2].trim(), options: (cls[1] ?? "").trim() };

    const usep = /\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/g;
    while ((m = usep.exec(src))) {
      const line = lineAt(src, m.index);
      for (const raw of m[2].split(",")) {
        const name = raw.trim();
        if (!name || localSty.has(name)) continue;
        const { provider, builtin } = distributionPackage(name);
        packages.push({ name, options: (m[1] ?? "").trim(), file: f.path, line, provider, builtin });
        if (FONT_PACKAGES.has(name)) fonts.add(name);
        if (name === "fontspec" || name === "unicode-math" || name === "polyglossia") needsUnicodeEngine = true;
        if (name === "luacode" || name === "luatexbase" || name === "luaotfload") wantsLua = true;
        if (name === "biblatex") {
          bibTool = /backend\s*=\s*bibtex/.test(m[1] ?? "") ? "bibtex" : "biber";
          const st = /(?:^|,)\s*style\s*=\s*([\w-]+)/.exec(m[1] ?? "");
          if (st) bibStyle = st[1];
        }
      }
    }

    const fontCmd = /\\set(?:main|sans|mono|math)font\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g;
    while ((m = fontCmd.exec(src))) fonts.add(m[1].trim());

    const addbib = /\\addbibresource\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g;
    while ((m = addbib.exec(src))) bibFiles.add(normalizePath(m[1].trim()));
    const bibcmd = /\\bibliography\s*\{([^}]+)\}/g;
    while ((m = bibcmd.exec(src))) {
      if (!bibTool) bibTool = "bibtex";
      for (const b of m[1].split(",")) bibFiles.add(normalizePath(b.trim().replace(/\.bib$/, "") + ".bib"));
    }
    const bst = /\\bibliographystyle\s*\{([^}]+)\}/.exec(src);
    if (bst) bibStyle = bst[1].trim();

    const inc = /\\(?:input|include|subfile|includeonly)\s*\{([^}]+)\}/g;
    while ((m = inc.exec(src))) {
      const p = normalizePath(m[1].trim());
      includes.add(/\.\w+$/.test(p) ? p : p + ".tex");
    }

    const gp = /\\graphicspath\s*\{((?:\s*\{[^}]*\})+)\s*\}/.exec(src);
    if (gp) for (const g of gp[1].matchAll(/\{([^}]*)\}/g)) graphicsPaths.push(normalizePath(g[1].trim()));

    const ig = /\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g;
    while ((m = ig.exec(src))) graphics.push(m[1].trim());
  }

  const exists = (p: string) => p in project.files;
  const missingIncludes = [...includes].filter((p) => !exists(p) && !exists(p.replace(/\.tex$/, "")));
  const missingGraphics = graphics.filter((g) => {
    if (g.includes("\\") || g.includes("#")) return false; // macro-built path, cannot check statically
    return !graphicsPaths.some((dir) => {
      const base = normalizePath(dir ? `${dir}/${g}` : g);
      return exists(base) || ["png", "jpg", "jpeg", "pdf", "eps"].some((e) => exists(`${base}.${e}`));
    });
  });
  const missingBib = [...bibFiles].filter((b) => !exists(b));

  const dist = new Set<string>();
  for (const p of packages) if (!p.builtin) dist.add(p.provider);
  if (documentClass) {
    const c = distributionPackage(documentClass.name);
    if (!c.builtin) dist.add(c.provider);
  }
  if (bibTool === "biber") dist.add("biber");

  return {
    documentClass,
    packages,
    fonts: [...fonts],
    bibliography: { tool: bibTool, files: [...bibFiles], style: bibStyle, missing: missingBib },
    includes: [...includes],
    missingIncludes,
    missingGraphics,
    suggestedEngine: wantsLua ? "lualatex" : needsUnicodeEngine ? "xelatex" : "pdflatex",
    requiredDistPackages: [...dist].sort(),
  };
}

/** Unique LaTeX package names, in first-use order. */
export function uniquePackageNames(scan: ProjectScan): string[] {
  return [...new Set(scan.packages.map((p) => p.name))];
}
