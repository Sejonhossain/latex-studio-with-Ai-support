/** Turns a TeX .log file into a list of errors and warnings with file and line. */

export interface LogEntry {
  level: "error" | "warning" | "info";
  message: string;
  file: string | null;
  line: number | null;
  /** Raw lines from the log, for the details view. */
  raw: string;
}

export interface ParsedLog {
  entries: LogEntry[];
  errors: number;
  warnings: number;
  pages: number | null;
  /** Packages TeX could not find (`File 'xurl.sty' not found`). */
  missingFiles: string[];
  rerunNeeded: boolean;
}

export function parseTexLog(log: string, mainFile = "main.tex", buildRoot?: string): ParsedLog {
  // TeX wraps log lines at 79 chars; joining them makes file paths and messages whole again.
  const lines = unwrap(log.split(/\r?\n/));
  const entries: LogEntry[] = [];
  const missing = new Set<string>();
  const stack: string[] = [];
  let pages: number | null = null;
  let rerun = false;

  const root = buildRoot ? buildRoot.replace(/\\/g, "/").replace(/\/$/, "") + "/" : null;
  const clean = (f: string) => {
    let p = f.replace(/\\/g, "/");
    if (root && p.startsWith(root)) p = p.slice(root.length);
    return p.replace(/^\.\//, "");
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];

    // Track which file TeX is in from "(./chapters/intro.tex" and ")" tokens.
    for (const tok of l.matchAll(/\((\.?\/?[^()\s]+\.(?:tex|sty|cls|bbl|aux|toc|lof|lot|def|cfg|clo|fd))|\)/g)) {
      if (tok[0] === ")") stack.pop();
      else stack.push(clean(tok[1]));
    }
    const current = [...stack].reverse().find((f) => f.endsWith(".tex")) ?? mainFile;

    let m: RegExpExecArray | null;
    if ((m = /File [`'"]([^'"]+)['"] not found/.exec(l))) missing.add(m[1]);
    // -file-line-error style: ./chapters/intro.tex:42: Undefined control sequence.
    if ((m = /^(\.?\/?[^:\s][^:]*\.(?:tex|sty|cls|bbl)):(\d+): (.*)$/.exec(l))) {
      const ctx = lines.slice(i + 1, i + 4).join("\n");
      // These two only restate the error before them.
      const followUp = /^(Emergency stop\.|==> Fatal error occurred)/.test(m[3].trim());
      entries.push({ level: followUp ? "info" : "error", message: m[3].trim(), file: clean(m[1]), line: +m[2], raw: `${l}\n${ctx}` });
      continue;
    }
    if (l.startsWith("! ")) {
      const ln = lines.slice(i + 1, i + 14).map((x) => /^l\.(\d+)/.exec(x)).find(Boolean);
      entries.push({ level: "error", message: l.slice(2).trim(), file: current, line: ln ? +ln[1] : null, raw: lines.slice(i, i + 6).join("\n") });
      continue;
    }
    if ((m = /^(?:LaTeX|Package|Class) (?:(\S+) )?Warning: (.*)$/.exec(l))) {
      let msg = m[2];
      let j = i + 1;
      while (j < lines.length && /^\(\S+\)\s/.test(lines[j])) msg += " " + lines[j++].replace(/^\(\S+\)\s+/, "");
      const ln = /on input line (\d+)/.exec(msg);
      entries.push({ level: "warning", message: (m[1] ? `${m[1]}: ` : "") + msg.trim(), file: current, line: ln ? +ln[1] : null, raw: l });
      if (/Rerun to get|Label\(s\) may have changed|rerunfilecheck/.test(msg)) rerun = true;
      continue;
    }
    if ((m = /^(Overfull|Underfull) \\[hv]box (.*?)(?:in paragraph |detected )?at lines? (\d+)/.exec(l))) {
      entries.push({ level: "info", message: `${m[1]} box ${m[2].trim()}`, file: current, line: +m[3], raw: l });
      continue;
    }
    if ((m = /Output written on .*?\((\d+) pages?/.exec(l))) pages = +m[1];
  }

  return {
    entries,
    errors: entries.filter((e) => e.level === "error").length,
    warnings: entries.filter((e) => e.level === "warning").length,
    pages,
    missingFiles: [...missing],
    rerunNeeded: rerun,
  };
}

function unwrap(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    if (out.length && out[out.length - 1].length === 79 && !l.startsWith("!") && !/^(LaTeX|Package)/.test(l)) out[out.length - 1] += l;
    else out.push(l);
  }
  return out;
}
