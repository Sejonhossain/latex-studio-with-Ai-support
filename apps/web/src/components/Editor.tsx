import { useEffect, useRef } from "react";
import { EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, dropCursor, rectangularSelection, crosshairCursor, highlightSpecialChars } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { StreamLanguage, bracketMatching, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { tags as t } from "@lezer/highlight";
import { useStore } from "../state/store";
import { compileNow } from "../lib/compiler";
import { forwardSync } from "../lib/sync";

const theme = EditorView.theme(
  {
    "&": { backgroundColor: "var(--color-panel)", color: "var(--color-ink)" },
    ".cm-content": { caretColor: "var(--color-teal)", padding: "12px 0" },
    ".cm-cursor": { borderLeftColor: "var(--color-teal)", borderLeftWidth: "2px" },
    ".cm-gutters": { backgroundColor: "var(--color-panel)", color: "var(--color-muted)", border: "none" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--color-soft)" },
    ".cm-activeLine": { backgroundColor: "rgba(255,255,255,0.025)" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "rgba(94,209,198,0.22) !important" },
    ".cm-matchingBracket": { backgroundColor: "rgba(94,209,198,0.18)", outline: "1px solid rgba(94,209,198,0.5)" },
    ".cm-searchMatch": { backgroundColor: "rgba(229,192,123,0.25)" },
    ".cm-panels": { backgroundColor: "var(--color-raised)", color: "var(--color-ink)", borderColor: "var(--color-line)" },
    ".cm-tooltip": { backgroundColor: "var(--color-raised)", border: "1px solid var(--color-line-strong)", color: "var(--color-ink)" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--color-teal-deep)", color: "var(--color-bright)" },
    ".cm-foldGutter span": { color: "var(--color-muted)" },
    ".cm-lineWrapping": { wordBreak: "break-word" },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.tagName], color: "#5ED1C6" },
  { tag: t.atom, color: "#D8A7E8" },
  { tag: [t.bracket, t.paren, t.squareBracket], color: "#8A9099" },
  { tag: t.comment, color: "#5C636D", fontStyle: "italic" },
  { tag: [t.string, t.special(t.string)], color: "#E5C07B" },
  { tag: t.number, color: "#F2877B" },
  { tag: [t.variableName, t.typeName], color: "#7FD6CC" },
  { tag: t.meta, color: "#D8A7E8" },
  { tag: t.heading, color: "#F2F4F6", fontWeight: "600" },
]);

const flashLine = StateEffect.define<number | null>();
const flashField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(flashLine)) {
        if (e.value == null) return Decoration.none;
        const line = tr.state.doc.line(Math.min(Math.max(e.value, 1), tr.state.doc.lines));
        return Decoration.set([Decoration.line({ class: "cm-sync-flash" }).range(line.from)]);
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const COMMANDS = ["section", "subsection", "subsubsection", "chapter", "paragraph", "textbf", "textit", "emph", "cite", "ref", "label", "eqref", "autoref", "cref", "includegraphics", "begin", "end", "item", "caption", "centering", "footnote", "url", "href", "input", "include", "usepackage", "newcommand", "renewcommand", "frac", "sqrt", "sum", "int", "left", "right", "mathbf", "mathrm", "texttt", "hline", "toprule", "midrule", "bottomrule", "multicolumn", "multirow", "vspace", "hspace", "newpage", "clearpage", "tableofcontents", "bibliography", "bibliographystyle", "printbibliography", "addbibresource"];
const ENVS = ["figure", "table", "tabular", "tabularx", "equation", "align", "itemize", "enumerate", "description", "center", "minipage", "algorithm", "algorithmic", "lstlisting", "verbatim", "abstract", "quote", "subfigure", "longtable", "document"];

function latexCompletions(ctx: import("@codemirror/autocomplete").CompletionContext) {
  const env = ctx.matchBefore(/\\begin\{\w*/);
  if (env) return { from: env.from + 7, options: ENVS.map((e) => ({ label: e, type: "type" })) };
  const word = ctx.matchBefore(/\\[A-Za-z]*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  return { from: word.from + 1, options: COMMANDS.map((c) => ({ label: c, type: "keyword" })) };
}

export function Editor() {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const current = useRef<string | null>(null);
  const project = useStore((s) => s.project);
  const activeFile = useStore((s) => s.activeFile);
  const gotoRequest = useStore((s) => s.gotoRequest);

  const projectId = project?.id;
  // A new project: forget cached editor states.
  useEffect(() => {
    states.current.clear();
    current.current = null;
  }, [projectId]);

  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({ parent: host.current });
    view.current = v;
    return () => v.destroy();
  }, []);

  // Swap documents when the active file changes, keeping undo history per file.
  useEffect(() => {
    const v = view.current;
    const p = useStore.getState().project;
    if (!v || !p || !activeFile) return;
    const f = p.files[activeFile];
    if (!f || f.text == null) return;
    if (current.current === activeFile) return;
    if (current.current) states.current.set(current.current, v.state);
    let st = states.current.get(activeFile);
    if (!st || st.doc.toString() !== f.text) st = EditorState.create({ doc: f.text, extensions: extensions(activeFile) });
    v.setState(st);
    current.current = activeFile;
  }, [activeFile, projectId]);

  // Jump to a line (inverse search, problem click).
  useEffect(() => {
    const v = view.current;
    if (!v || !gotoRequest || gotoRequest.file !== current.current) return;
    const n = Math.min(Math.max(gotoRequest.line, 1), v.state.doc.lines);
    const line = v.state.doc.line(n);
    v.dispatch({ selection: { anchor: line.from }, effects: [EditorView.scrollIntoView(line.from, { y: "center" }), flashLine.of(n)] });
    v.focus();
    const timer = setTimeout(() => v.dispatch({ effects: flashLine.of(null) }), 1600);
    return () => clearTimeout(timer);
  }, [gotoRequest, activeFile]);

  const f = project && activeFile ? project.files[activeFile] : null;
  const isText = f && f.text != null;

  return (
    <div className="relative h-full min-w-0">
      <div ref={host} className={`h-full ${isText ? "" : "hidden"}`} />
      {!isText && f && <BinaryPreview path={f.path} data={f.data} />}
      {!f && <div className="grid h-full place-items-center text-sm text-dim">Pick a file on the left.</div>}
    </div>
  );
}

function extensions(path: string): Extension[] {
  let autoTimer: ReturnType<typeof setTimeout> | undefined;
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    drawSelection(),
    dropCursor(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ override: [latexCompletions] }),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    EditorView.lineWrapping,
    StreamLanguage.define(stex),
    syntaxHighlighting(highlight),
    theme,
    flashField,
    keymap.of([
      { key: "Mod-Enter", run: () => (void compileNow(), true) },
      { key: "Mod-s", run: () => (void compileNow(), true) },
      { key: "Mod-Shift-Enter", run: () => (forwardSync(), true) },
      { key: "Mod-Alt-j", run: () => (forwardSync(), true) },
      indentWithTab,
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
    ]),
    EditorView.updateListener.of((u) => {
      const s = useStore.getState();
      if (u.docChanged) {
        s.updateFile(path, u.state.doc.toString());
        if (s.settings.autoCompile) {
          clearTimeout(autoTimer);
          autoTimer = setTimeout(() => void compileNow(), 1500);
        }
      }
      if (u.selectionSet || u.docChanged) {
        const sel = u.state.selection.main;
        s.patch({
          cursor: { file: path, line: u.state.doc.lineAt(sel.head).number, selection: u.state.sliceDoc(sel.from, sel.to), from: sel.from, to: sel.to },
        });
      }
    }),
  ];
}

function BinaryPreview({ path, data }: { path: string; data?: Uint8Array }) {
  const isImage = /\.(png|jpe?g|gif|webp|bmp)$/i.test(path);
  const url = isImage && data ? URL.createObjectURL(new Blob([data as BlobPart])) : null;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return (
    <div className="grid h-full place-items-center overflow-auto bg-panel p-6">
      {url ? (
        <img src={url} alt={path} className="max-h-full max-w-full rounded border border-line" />
      ) : (
        <p className="text-sm text-dim">{path} is a binary file ({((data?.byteLength ?? 0) / 1024).toFixed(0)} KB). It is used when you compile.</p>
      )}
    </div>
  );
}
