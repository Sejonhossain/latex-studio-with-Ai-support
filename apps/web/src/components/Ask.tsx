/** Promise-based prompt/confirm that works the same in browsers and every desktop webview. */
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";

interface AskState {
  req: null | { kind: "prompt" | "confirm" | "alert"; title: string; value?: string; resolve: (v: string | boolean | null) => void };
}
const useAsk = create<AskState>(() => ({ req: null }));

export function askText(title: string, value = ""): Promise<string | null> {
  return new Promise((resolve) => useAsk.setState({ req: { kind: "prompt", title, value, resolve: resolve as (v: string | boolean | null) => void } }));
}
export function askConfirm(title: string): Promise<boolean> {
  return new Promise((resolve) => useAsk.setState({ req: { kind: "confirm", title, resolve: (v) => resolve(!!v) } }));
}
export function tell(title: string): Promise<void> {
  return new Promise((resolve) => useAsk.setState({ req: { kind: "alert", title, resolve: () => resolve() } }));
}

export function AskHost() {
  const req = useAsk((s) => s.req);
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setValue(req?.value ?? "");
    setTimeout(() => input.current?.select(), 0);
  }, [req]);
  if (!req) return null;
  const close = (v: string | boolean | null) => {
    useAsk.setState({ req: null });
    req.resolve(v);
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onMouseDown={() => close(req.kind === "prompt" ? null : false)}>
      <form
        className="w-full max-w-sm rounded-lg border border-line-strong bg-raised p-4 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); close(req.kind === "prompt" ? value : true); }}
      >
        <p className="mb-3 text-sm text-ink">{req.title}</p>
        {req.kind === "prompt" && <input ref={input} autoFocus value={value} onChange={(e) => setValue(e.target.value)} className="mb-3 w-full rounded border border-line-strong bg-panel px-2 py-1.5 font-mono text-sm text-bright outline-none focus:border-teal" />}
        <div className="flex justify-end gap-2">
          {req.kind !== "alert" && <button type="button" onClick={() => close(req.kind === "prompt" ? null : false)} className="rounded px-3 py-1.5 text-sm text-soft hover:bg-line">Cancel</button>}
          <button autoFocus={req.kind !== "prompt"} className="rounded bg-teal px-3 py-1.5 text-sm font-medium text-bg hover:bg-teal-soft">OK</button>
        </div>
      </form>
    </div>
  );
}
