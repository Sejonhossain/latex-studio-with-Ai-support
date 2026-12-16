/** SyncTeX glue: editor ↔ PDF. */
import { useStore } from "../state/store";

/** Show the editor's current line in the PDF. */
export function forwardSync() {
  const s = useStore.getState();
  if (!s.synctex || !s.cursor) return false;
  const rects = s.synctex.forward(s.cursor.file, s.cursor.line);
  if (rects.length) s.highlightPdf(rects);
  return rects.length > 0;
}

/** A double-click on the PDF: open the source line that produced it. */
export function inverseSync(page: number, x: number, y: number) {
  const s = useStore.getState();
  if (!s.synctex || !s.project) return false;
  const loc = s.synctex.inverse(page, x, y);
  if (!loc) return false;
  const file = loc.file in s.project.files ? loc.file : Object.keys(s.project.files).find((p) => p.endsWith(loc.file) || loc.file.endsWith(p));
  if (!file) return false;
  s.goto(file, loc.line);
  return true;
}
