/**
 * Maps a LaTeX package name (what you write in \usepackage) to the distribution package that
 * ships it. MiKTeX and TeX Live use the same names for almost everything; the table only lists
 * the exceptions. Unknown names map to themselves, which is right far more often than not.
 */
const PROVIDED_BY: Record<string, string> = {
  graphicx: "graphics", graphics: "graphics", color: "graphics", trig: "graphics",
  amsmath: "amsmath", amstext: "amsmath", amsopn: "amsmath", amsbsy: "amsmath", amscd: "amsmath",
  amssymb: "amsfonts", amsfonts: "amsfonts",
  amsthm: "amscls",
  tabularx: "tools", array: "tools", longtable: "tools", afterpage: "tools", multicol: "tools",
  calc: "tools", verbatim: "tools", xspace: "tools", enumerate: "tools", bm: "tools", dcolumn: "tools",
  delarray: "tools", hhline: "tools", indentfirst: "tools", ftnright: "tools", layout: "tools", theorem: "tools",
  algpseudocode: "algorithmicx", algorithmicx: "algorithmicx",
  algorithm: "algorithms", algorithmic: "algorithms",
  subcaption: "caption", caption: "caption",
  pgf: "pgf", pgfpages: "pgf", tikz: "pgf", pgfcore: "pgf",
  pgfplots: "pgfplots",
  appendix: "appendix",
  hyperref: "hyperref", nameref: "hyperref",
  ulem: "ulem",
  sectsty: "sectsty",
  xurl: "xurl", url: "url",
  lmodern: "lm",
  nomencl: "nomencl",
  biblatex: "biblatex",
  "unicode-math": "unicode-math",
  siunitx: "siunitx",
  cleveref: "cleveref",
  mathtools: "mathtools",
  babel: "babel",
  csquotes: "csquotes",
  float: "float",
  wrapfig: "wrapfig",
  enumitem: "enumitem",
  titlesec: "titlesec",
  natbib: "natbib",
  cite: "cite",
  listings: "listings",
  minted: "minted",
  geometry: "geometry",
  fancyhdr: "fancyhdr",
  setspace: "setspace",
  booktabs: "booktabs",
  multirow: "multirow",
  colortbl: "colortbl",
  xcolor: "xcolor",
};

/** Packages that are part of the LaTeX kernel / base install. */
const BUILTIN = new Set([
  "inputenc", "fontenc", "textcomp", "latexsym", "ifthen", "makeidx", "showidx", "alltt", "doc", "exscale",
  "fix-cm", "flafter", "fontspec-luatex", "graphpap", "shortvrb", "syntonly", "tracefnt", "ltxdoc",
  "article", "report", "book", "letter", "proc", "slides", "minimal",
]);

export function distributionPackage(name: string): { provider: string; builtin: boolean } {
  if (BUILTIN.has(name)) return { provider: "latex", builtin: true };
  return { provider: PROVIDED_BY[name] ?? name, builtin: false };
}
