/**
 * SyncTeX reader: parses the (gunzipped) .synctex file that pdfTeX/XeTeX/LuaTeX write with
 * `-synctex=1`, and answers the two questions the editor needs:
 *   - inverse search: "which source line produced this point on page N?"
 *   - forward search: "where on the PDF is line L of file F?"
 * Coordinates going in and out are PDF points (1/72 in) measured from the page's top-left corner,
 * which is what PDF.js uses once you flip its y axis.
 */
import { gunzipSync, strFromU8 } from "fflate";

export interface SyncBox {
  /** Index into SyncTexData.inputs. */
  input: number;
  line: number;
  page: number;
  /** "h" = hbox (a typeset line), "v" = vbox, "k"/"g"/"$"/"x" = point records. */
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
}

export interface SyncTexData {
  /** Input tag → file path as written by TeX (may be absolute or ./relative). */
  inputs: Record<number, string>;
  pages: Map<number, SyncBox[]>;
}

export interface SourceLocation {
  file: string;
  line: number;
}

export interface PdfRect {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 1 sp = 1/65536 pt (TeX point); 72.27 TeX pt = 72 PDF pt. */
const SP_TO_BP = 72 / 72.27 / 65536;

export function parseSyncTex(input: Uint8Array | string): SyncTexData {
  let text: string;
  if (typeof input === "string") text = input;
  else if (input[0] === 0x1f && input[1] === 0x8b) text = strFromU8(gunzipSync(input));
  else text = strFromU8(input);

  const inputs: Record<number, string> = {};
  const pages = new Map<number, SyncBox[]>();
  let unit = 1;
  let mag = 1;
  let xOff = 0;
  let yOff = 0;
  let page = 0;
  let list: SyncBox[] = [];
  let inContent = false;

  const lines = text.split("\n");
  for (const raw of lines) {
    if (!raw) continue;
    if (!inContent) {
      if (raw.startsWith("Input:")) {
        const m = /^Input:(\d+):(.*)$/.exec(raw);
        if (m) inputs[+m[1]] = m[2];
      } else if (raw.startsWith("Unit:")) unit = +raw.slice(5) || 1;
      else if (raw.startsWith("Magnification:")) mag = (+raw.slice(14) || 1000) / 1000;
      else if (raw.startsWith("X Offset:")) xOff = +raw.slice(9) || 0;
      else if (raw.startsWith("Y Offset:")) yOff = +raw.slice(9) || 0;
      else if (raw.startsWith("Content:")) inContent = true;
      continue;
    }
    const c = raw[0];
    if (c === "{") {
      page = parseInt(raw.slice(1), 10);
      list = [];
      pages.set(page, list);
      continue;
    }
    if (c === "}" || c === ")" || c === "]" || c === "!") continue;
    if (raw.startsWith("Input:")) {
      // Files opened mid-document (\input) are declared inside Content too.
      const m = /^Input:(\d+):(.*)$/.exec(raw);
      if (m) inputs[+m[1]] = m[2];
      continue;
    }
    if (raw.startsWith("Postamble:")) break;
    if (!"[(vhkg$x".includes(c)) continue;
    // Shape: <c><tag>,<line>[,<col>]:<x>,<y>[:<W>,<H>,<D>]
    const m = /^.(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(-?\d+)(?::(-?\d+),(-?\d+),(-?\d+))?/.exec(raw);
    if (!m) continue;
    const k = unit * mag * SP_TO_BP;
    list.push({
      input: +m[1],
      line: +m[2],
      page,
      type: c === "[" ? "v" : c === "(" ? "h" : c,
      x: (+m[3] + xOff) * k,
      y: (+m[4] + yOff) * k,
      width: m[5] ? +m[5] * k : 0,
      height: m[6] ? +m[6] * k : 0,
      depth: m[7] ? +m[7] * k : 0,
    });
  }
  return { inputs, pages };
}

/**
 * Turns TeX's view of a path into a project-relative path. `buildRoot` is the directory TeX ran
 * in (absolute, as it appears in the synctex file); anything under it becomes relative.
 */
export function relativeSourcePath(texPath: string, buildRoot?: string): string {
  let p = texPath.replace(/\\/g, "/");
  if (buildRoot) {
    const root = buildRoot.replace(/\\/g, "/").replace(/\/$/, "") + "/";
    if (p.toLowerCase().startsWith(root.toLowerCase())) p = p.slice(root.length);
  }
  // pdfTeX writes "/abs/dir/./chapters/intro.tex"; keep what follows the last "/./".
  const dot = p.lastIndexOf("/./");
  if (dot >= 0) p = p.slice(dot + 3);
  p = p.replace(/^\.\//, "");
  const abs = p.startsWith("/") || /^[A-Za-z]:\//.test(p);
  const rel = p.split("/").filter((s) => s && s !== ".").join("/");
  return abs && dot < 0 ? (p.startsWith("/") ? "/" : "") + rel : rel;
}

export class SyncTex {
  readonly data: SyncTexData;
  private files: Record<number, string> = {};

  constructor(data: SyncTexData, buildRoot?: string) {
    this.data = data;
    for (const [tag, path] of Object.entries(data.inputs)) this.files[+tag] = relativeSourcePath(path, buildRoot);
  }

  static from(input: Uint8Array | string, buildRoot?: string): SyncTex {
    return new SyncTex(parseSyncTex(input), buildRoot);
  }

  fileOf(tag: number): string {
    return this.files[tag] ?? "";
  }

  /** Inverse search: point on a page (PDF pt, top-left origin) → source location. */
  inverse(page: number, x: number, y: number): SourceLocation | null {
    const boxes = this.data.pages.get(page);
    if (!boxes?.length) return null;
    // 1) The typeset line (hbox) under the point, or the nearest one above/below it. Lines have
    //    gaps between them (leading), so "nearest" matters as much as "contains".
    let best: SyncBox | null = null;
    let bestScore = Infinity;
    for (const b of boxes) {
      if (b.type !== "h" || b.line <= 0 || b.width <= 0) continue;
      const top = b.y - Math.max(b.height, 1);
      const bottom = b.y + b.depth;
      const dy = y < top ? top - y : y > bottom ? y - bottom : 0;
      const dx = x < b.x ? b.x - x : x > b.x + b.width ? x - (b.x + b.width) : 0;
      if (dy > 24 || dx > 36) continue;
      // Prefer vertical closeness, then the smaller (more specific) box.
      const score = dy * 1000 + dx * 10 + (b.width * (b.height + b.depth)) / 1e4;
      if (score < bestScore) {
        bestScore = score;
        best = b;
      }
    }
    // 2) Inside that line, the nearest point record left of the click narrows it to the word's source line
    //    (paragraphs span several source lines, and the hbox itself carries the line where the paragraph ended).
    if (best) {
      const sameLine = boxes.filter(
        (b) => b.type !== "v" && b !== best && b.line > 0 && Math.abs(b.y - best!.y) <= 0.5 && b.x >= best!.x - 0.5 && b.x <= best!.x + best!.width + 0.5,
      );
      // The hbox's own tag is where the paragraph ended (often a blank line or even the parent
      // file after \input), so records with a different tag are the better witnesses.
      const informative = sameLine.filter((b) => b.input !== best!.input || b.line !== best!.line);
      const pool = informative.length ? informative : sameLine;
      let near: SyncBox | null = null;
      let nearDx = Infinity;
      for (const b of pool) {
        // Prefer the record just left of the click (the word it belongs to); else the nearest to the right.
        const dx = b.x <= x + 0.5 ? x - b.x : (b.x - x) * 1.5;
        if (dx < nearDx) {
          nearDx = dx;
          near = b;
        }
      }
      const pick = near ?? best;
      return { file: this.fileOf(pick.input), line: pick.line };
    }
    // 3) Otherwise the closest point record (vboxes are skipped: they span whole pages).
    let nearest: SyncBox | null = null;
    let nd = Infinity;
    for (const b of boxes) {
      if (b.line <= 0 || b.type === "v") continue;
      const cx = Math.max(b.x, Math.min(x, b.x + b.width));
      const cy = Math.max(b.y - b.height, Math.min(y, b.y + b.depth));
      const d = (cx - x) ** 2 + (cy - y) ** 2;
      if (d < nd) {
        nd = d;
        nearest = b;
      }
    }
    return nearest ? { file: this.fileOf(nearest.input), line: nearest.line } : null;
  }

  /** Forward search: source line → rectangles on the PDF (first page where it appears). */
  forward(file: string, line: number): PdfRect[] {
    const want = relativeSourcePath(file);
    const tags = Object.keys(this.files).map(Number).filter((t) => this.files[t] === want || this.files[t] === want.replace(/\.tex$/, ""));
    if (!tags.length) return [];
    const tagSet = new Set(tags);

    // Exact line first, otherwise the closest line after it (blank lines and comments produce no boxes).
    const byLine = new Map<number, SyncBox[]>();
    for (const [, boxes] of this.data.pages) {
      for (const b of boxes) {
        if (!tagSet.has(b.input) || b.line <= 0) continue;
        let arr = byLine.get(b.line);
        if (!arr) byLine.set(b.line, (arr = []));
        arr.push(b);
      }
    }
    if (!byLine.size) return [];
    let target = line;
    if (!byLine.has(target)) {
      const lines = [...byLine.keys()].sort((a, b) => a - b);
      target = lines.find((l) => l >= line) ?? lines[lines.length - 1];
    }
    const hits = byLine.get(target)!;
    const page = Math.min(...hits.map((b) => b.page));
    const onPage = hits.filter((b) => b.page === page);
    // Point records (glue, kerns) carry the exact source line; the typeset line around each one is
    // the hbox on the same baseline. Highlight those lines.
    const all = this.data.pages.get(page) ?? [];
    const lines = new Set<SyncBox>();
    for (const h of onPage) {
      if (h.type === "h" && h.width > 0) {
        lines.add(h);
        continue;
      }
      let enclosing: SyncBox | null = null;
      for (const b of all) {
        if (b.type !== "h" || b.width <= 0 || Math.abs(b.y - h.y) > 0.5 || h.x < b.x - 0.5 || h.x > b.x + b.width + 0.5) continue;
        if (!enclosing || b.width > enclosing.width) enclosing = b;
      }
      if (enclosing) lines.add(enclosing);
    }
    // Drop boxes nested inside another highlighted box on the same baseline (indent boxes etc.).
    const picked = [...lines];
    const outer = picked.filter((b) => !picked.some((o) => o !== b && Math.abs(o.y - b.y) <= 0.5 && o.width > b.width && o.x <= b.x + 0.5 && o.x + o.width >= b.x + b.width - 0.5));
    const use = outer.length ? outer : onPage;
    return use
      .sort((a, b) => a.y - b.y)
      .map((b) => ({
        page,
        x: b.x,
        y: b.y - Math.max(b.height, 6),
        width: Math.max(b.width, 4),
        height: Math.max(b.height + b.depth, 8),
      }));
  }
}
