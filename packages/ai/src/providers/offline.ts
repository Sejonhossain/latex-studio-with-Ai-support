import type { AiProvider, ChatRequest, ChatOptions } from "../types";

/** A provider that needs no key and no network: echoes what it was sent. For testing the panel. */
export const offline: AiProvider = {
  id: "offline",
  label: "Offline test",
  state: "ready",
  models: [{ id: "echo", label: "Echo" }],
  defaultModel: "echo",
  needsKey: false,
  async chat(req: ChatRequest, opts: ChatOptions) {
    const last = req.messages[req.messages.length - 1]?.content ?? "";
    const sel = req.context?.selection?.text;
    const text = `Offline test reply. You asked: “${last}”.${sel ? `\n\nSelected text has ${sel.length} characters.` : ""}\n\nAdd an API key in Settings to talk to a real model.`;
    for (const word of text.split(/(?<= )/)) {
      if (opts.signal?.aborted) break;
      opts.onText?.(word);
      await new Promise((r) => setTimeout(r, 12));
    }
    return { text, stopReason: "end_turn" };
  },
};
