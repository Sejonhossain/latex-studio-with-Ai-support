import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Minus, Plus, MoveHorizontal, Download, Crosshair } from "lucide-react";
import { useStore } from "../state/store";
import { forwardSync, inverseSync } from "../lib/sync";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type Doc = pdfjs.PDFDocumentProxy;
interface PageInfo { width: number; height: number }

/**
 * PDF preview. Pages render lazily as they scroll into view, at the container's width
 * ("fit width") times the zoom. Double-click a spot to jump to its source line.
 */
export function PdfViewer() {
  const pdf = useStore((s) => s.pdf);
  const pdfVersion = useStore((s) => s.pdfVersion);
  const highlight = useStore((s) => s.pdfHighlight);
  const compileState = useStore((s) => s.compileState);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [zoom, setZoom] = useState(1); // relative to fit-width
  const [width, setWidth] = useState(600);
  const scroller = useRef<HTMLDivElement>(null);
  const keepScroll = useRef<{ top: number; ratio: number } | null>(null);
  const loading = useRef<pdfjs.PDFDocumentLoadingTask | null>(null);

  // Track container width so pages always fit: no horizontal scroll at zoom 1.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(el.clientWidth - 32, 120)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    const el = scroller.current;
    if (el && doc) keepScroll.current = { top: el.scrollTop, ratio: el.scrollTop / Math.max(el.scrollHeight, 1) };
    // pdf.js takes ownership of the buffer, so hand it a copy.
    const task = pdfjs.getDocument({ data: pdf.slice() });
    task.promise.then(async (d) => {
      if (cancelled) return void task.destroy();
      const info: PageInfo[] = [];
      for (let i = 1; i <= d.numPages; i++) {
        const p = await d.getPage(i);
        const vp = p.getViewport({ scale: 1 });
        info.push({ width: vp.width, height: vp.height });
      }
      if (cancelled) return void task.destroy();
      const old = loading.current;
      loading.current = task;
      void old?.destroy();
      setDoc(d);
      setPages(info);
    }).catch((e) => console.error("PDF load failed", e));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfVersion]);

  // Keep the reader's place after a recompile.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && keepScroll.current) {
      el.scrollTop = keepScroll.current.ratio * el.scrollHeight;
      keepScroll.current = null;
    }
  }, [pages]);

  const scaleFor = useCallback((p: PageInfo) => (width / p.width) * zoom, [width, zoom]);

  // Forward sync: scroll the first rectangle into view.
  useEffect(() => {
    if (!highlight || !pages.length || !scroller.current) return;
    const r = highlight.rects[0];
    const pageEl = scroller.current.querySelector<HTMLElement>(`[data-page="${r.page}"]`);
    if (!pageEl) return;
    const scale = scaleFor(pages[r.page - 1]);
    scroller.current.scrollTo({ top: pageEl.offsetTop + r.y * scale - scroller.current.clientHeight / 3, behavior: "smooth" });
  }, [highlight, pages, scaleFor]);

  const download = () => {
    if (!pdf) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([pdf as BlobPart], { type: "application/pdf" }));
    a.download = (useStore.getState().project?.mainFile.replace(/\.tex$/, "").split("/").pop() ?? "output") + ".pdf";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div className="flex h-full min-w-0 flex-col bg-[#1a1c20]">
      <div className="flex h-9 flex-none items-center gap-1 border-b border-line bg-panel px-2 text-xs text-soft">
        <span className="truncate px-1 text-dim">{doc ? `${doc.numPages} pages` : "PDF"}</span>
        <div className="ml-auto flex items-center gap-0.5">
          <IconBtn title="Show the cursor's line in the PDF (Ctrl+Shift+Enter)" onClick={() => forwardSync()}><Crosshair size={14} /></IconBtn>
          <IconBtn title="Zoom out" onClick={() => setZoom((z) => Math.max(0.3, +(z - 0.1).toFixed(2)))}><Minus size={14} /></IconBtn>
          <button className="w-11 rounded px-1 py-0.5 text-center tabular-nums hover:bg-raised" title="Fit width" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <IconBtn title="Zoom in" onClick={() => setZoom((z) => Math.min(4, +(z + 0.1).toFixed(2)))}><Plus size={14} /></IconBtn>
          <IconBtn title="Fit width" onClick={() => setZoom(1)}><MoveHorizontal size={14} /></IconBtn>
          <IconBtn title="Download PDF" onClick={download}><Download size={14} /></IconBtn>
        </div>
      </div>
      <div ref={scroller} className={`relative min-h-0 flex-1 overflow-y-auto ${zoom > 1 ? "overflow-x-auto" : "overflow-x-hidden"}`}>
        {!pdf && (
          <div className="grid h-full place-items-center p-6 text-center text-sm text-dim">
            {compileState === "compiling" || compileState === "preparing" || compileState === "installing" ? "Compiling…" : "Compile (Ctrl+Enter) to see the PDF here."}
          </div>
        )}
        <div className="flex flex-col items-center gap-4 py-4">
          {doc && pages.map((p, i) => (
            <PdfPage key={`${pdfVersion}-${i}`} doc={doc} index={i + 1} info={p} scale={scaleFor(p)} highlight={highlight} />
          ))}
        </div>
      </div>
    </div>
  );
}

function PdfPage({ doc, index, info, scale, highlight }: { doc: Doc; index: number; info: PageInfo; scale: number; highlight: { rects: import("@latex-studio/core").PdfRect[]; nonce: number } | null }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(index <= 2);
  const rendered = useRef<number>(0);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !canvas.current) return;
    if (rendered.current === scale) return;
    let task: pdfjs.RenderTask | null = null;
    let cancelled = false;
    doc.getPage(index).then((page) => {
      if (cancelled || !canvas.current) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const vp = page.getViewport({ scale: scale * dpr });
      const c = canvas.current;
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      task = page.render({ canvas: c, viewport: vp });
      task.promise.then(() => (rendered.current = scale)).catch(() => {});
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [visible, scale, doc, index]);

  const onDoubleClick = (e: React.MouseEvent) => {
    const box = holder.current!.getBoundingClientRect();
    const x = (e.clientX - box.left) / scale;
    const y = (e.clientY - box.top) / scale;
    inverseSync(index, x, y);
  };

  const rects = highlight?.rects.filter((r) => r.page === index) ?? [];
  const w = info.width * scale;
  const h = info.height * scale;
  return (
    <div ref={holder} data-page={index} className="pdf-page relative flex-none bg-white" style={{ width: w, height: h }} onDoubleClick={onDoubleClick} title="Double-click to jump to the source">
      <canvas ref={canvas} style={{ width: w, height: h, display: "block" }} />
      {rects.map((r, i) => (
        <div key={`${highlight!.nonce}-${i}`} className="sync-rect" style={{ left: r.x * scale - 2, top: r.y * scale - 2, width: r.width * scale + 4, height: r.height * scale + 4 }} />
      ))}
    </div>
  );
}

function IconBtn({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...rest} className="grid h-7 w-7 place-items-center rounded text-soft hover:bg-raised hover:text-bright">{children}</button>;
}
