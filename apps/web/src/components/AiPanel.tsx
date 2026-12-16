import { useRef, useState } from "react";
import { Send, Sparkles, Square, KeyRound } from "lucide-react";
import { providers, getProvider, type ChatMessage } from "@latex-studio/ai";
import { isTauri } from "@latex-studio/compiler";
import { useStore } from "../state/store";

/**
 * Stage 1 AI panel: provider + model picker and a plain chat that sees the open file and the
 * selection. Diffs you can accept, table edits and Style DNA arrive in stage 2.
 */
export function AiPanel() {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const cursor = useStore((s) => s.cursor);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const provider = getProvider(settings.aiProvider) ?? providers[0];
  const model = settings.aiModel[provider.id] ?? provider.defaultModel;
  const key = settings.aiKeys[provider.id] ?? "";

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setError(null);
    if (provider.needsKey && !key) {
      setError(`Add your ${provider.label} API key in Settings first.`);
      return;
    }
    const s = useStore.getState();
    const file = s.activeFile && s.project?.files[s.activeFile];
    const next: ChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages([...next, { role: "assistant", content: "" }]);
    setDraft("");
    setBusy(true);
    const ac = new AbortController();
    abort.current = ac;
    try {
      await provider.chat(
        {
          model,
          messages: next,
          context: file && file.text != null ? {
            file: file.path,
            document: file.text,
            selection: s.cursor && s.cursor.file === file.path && s.cursor.selection ? { from: s.cursor.from, to: s.cursor.to, text: s.cursor.selection } : undefined,
            errors: s.problems.filter((p) => p.level === "error").slice(0, 10).map((p) => `${p.file}:${p.line}: ${p.message}`),
          } : undefined,
        },
        {
          apiKey: key,
          signal: ac.signal,
          onText: (chunk) => {
            setMessages((m) => {
              const copy = m.slice();
              copy[copy.length - 1] = { role: "assistant", content: copy[copy.length - 1].content + chunk };
              return copy;
            });
            list.current?.scrollTo({ top: list.current.scrollHeight });
          },
        },
      );
    } catch (e) {
      if (!ac.signal.aborted) {
        setError((e as Error).message);
        setMessages((m) => (m[m.length - 1]?.content ? m : m.slice(0, -1)));
      }
    } finally {
      setBusy(false);
      abort.current = null;
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-col bg-panel">
      <div className="flex h-9 flex-none items-center gap-2 border-b border-line px-2">
        <Sparkles size={14} className="flex-none text-teal" />
        <select
          className="min-w-0 flex-1 truncate rounded bg-transparent py-1 text-[13px] text-ink outline-none hover:bg-raised"
          value={provider.id}
          onChange={(e) => setSettings({ aiProvider: e.target.value })}
        >
          {providers.filter((p) => !p.desktopOnly || isTauri()).map((p) => (
            <option key={p.id} value={p.id} className="bg-raised">{p.label}{p.state === "coming-soon" ? " (coming soon)" : ""}</option>
          ))}
        </select>
        <select
          className="min-w-0 max-w-[45%] truncate rounded bg-transparent py-1 text-[12px] text-dim outline-none hover:bg-raised"
          value={model}
          onChange={(e) => setSettings({ aiModel: { ...settings.aiModel, [provider.id]: e.target.value } })}
        >
          {provider.models.map((m) => <option key={m.id} value={m.id} className="bg-raised">{m.label}</option>)}
        </select>
      </div>

      <div ref={list} className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden p-3 text-[13px] leading-relaxed">
        {!messages.length && (
          <div className="space-y-3 text-dim">
            <p>Ask about the open file, or select text first and ask for a rewrite.</p>
            {provider.state === "coming-soon" && <p className="rounded border border-line bg-raised p-2 text-soft">{provider.label} is set up as a plug-in slot and will be connected in a later stage. Claude works now.</p>}
            {provider.needsKey && !key && (
              <button onClick={() => useStore.getState().patch({ dialog: "settings" })} className="flex items-center gap-2 rounded border border-line-strong px-2 py-1.5 text-soft hover:border-teal hover:text-bright">
                <KeyRound size={13} /> Add your {provider.label} API key
              </button>
            )}
            <p className="text-[12px] text-muted">Coming in stage 2: suggested edits shown as diffs you accept or reject, table edits in plain words, and Style DNA.</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-6 rounded-lg bg-teal-deep px-3 py-2 text-bright" : "whitespace-pre-wrap break-words text-ink"}>
            {m.content || (busy && i === messages.length - 1 ? <span className="pulse text-dim">Thinking…</span> : "")}
          </div>
        ))}
        {error && <p className="rounded border border-red/40 bg-red/10 p-2 text-red">{error}</p>}
      </div>

      <div className="flex-none border-t border-line p-2">
        {cursor?.selection && <p className="mb-1 truncate text-[11px] text-dim">Using your selection ({cursor.selection.length} characters) from {cursor.file}</p>}
        <div className="flex items-end gap-2 rounded-lg border border-line-strong bg-raised p-1.5 focus-within:border-teal">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
            rows={2}
            placeholder={`Ask ${provider.label}…`}
            className="max-h-40 min-h-[2.5rem] min-w-0 flex-1 resize-none bg-transparent px-1 text-[13px] text-bright outline-none placeholder:text-muted"
          />
          {busy ? (
            <button title="Stop" onClick={() => abort.current?.abort()} className="grid h-8 w-8 flex-none place-items-center rounded bg-line text-bright"><Square size={13} /></button>
          ) : (
            <button title="Send (Enter)" onClick={() => void send()} className="grid h-8 w-8 flex-none place-items-center rounded bg-teal text-bg hover:bg-teal-soft disabled:opacity-40" disabled={!draft.trim()}><Send size={14} /></button>
          )}
        </div>
      </div>
    </div>
  );
}
