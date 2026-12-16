import type { AiProvider, ChatRequest, ChatOptions, ChatResult } from "../types";
import { LATEX_SYSTEM_PROMPT, contextBlock } from "../types";

/** Anthropic Claude through the official SDK, called straight from the app with the user's key. */
export const claude: AiProvider = {
  id: "claude",
  label: "Claude",
  state: "ready",
  models: [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  ],
  defaultModel: "claude-opus-5-5",
  needsKey: true,
  keyUrl: "https://platform.claude.com/settings/keys",
  keyPlaceholder: "sk-ant-…",

  async chat(req: ChatRequest, opts: ChatOptions): Promise<ChatResult> {
    // Loaded on first use so the SDK is not in the editor's startup bundle.
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey: opts.apiKey, dangerouslyAllowBrowser: true });
    const system = [req.system ?? LATEX_SYSTEM_PROMPT, contextBlock(req.context)].filter(Boolean).join("\n\n");

    const params = {
      model: req.model || this.defaultModel,
      max_tokens: 64000,
      system,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      // If a safety classifier declines, the API retries on a fallback model by itself.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    };
    // `fallbacks` is newer than some SDK type definitions, hence the cast.
    const stream = client.beta.messages.stream(params as never, { signal: opts.signal });
    stream.on("text", (t: string) => opts.onText?.(t));
    const msg = await stream.finalMessage();

    if (msg.stop_reason === "refusal") {
      return { text: "Claude declined this request.", stopReason: "refusal" };
    }
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return {
      text,
      stopReason: msg.stop_reason ?? null,
      usage: { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens },
    };
  },
};
