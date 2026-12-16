/**
 * AI provider interface. Each provider lives in its own file under ./providers and registers
 * itself in ./registry.ts. Keys are the user's own (bring your own key) and never leave their
 * machine except to call that provider.
 */

export interface AiModel {
  id: string;
  label: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** What the editor knows when the user asks something. Later stages add diffs and tables. */
export interface EditorContext {
  file: string;
  /** Full text of the active file. */
  document: string;
  selection?: { from: number; to: number; text: string };
  /** Recent compile errors, already formatted. */
  errors?: string[];
}

export interface ChatRequest {
  model: string;
  system?: string;
  messages: ChatMessage[];
  context?: EditorContext;
}

export interface ChatOptions {
  apiKey: string;
  signal?: AbortSignal;
  /** Streamed text as it arrives. */
  onText?: (chunk: string) => void;
}

export interface ChatResult {
  text: string;
  stopReason: string | null;
  usage?: { inputTokens: number; outputTokens: number };
}

export type ProviderState = "ready" | "coming-soon";

export interface AiProvider {
  id: string;
  label: string;
  /** "ready" = works in this build; "coming-soon" = interface only, lands in a later stage. */
  state: ProviderState;
  models: AiModel[];
  defaultModel: string;
  needsKey: boolean;
  /** Where to get a key, shown in Settings. */
  keyUrl?: string;
  keyPlaceholder?: string;
  /** Desktop-only providers (e.g. Claude Code runs a local CLI). */
  desktopOnly?: boolean;
  chat(req: ChatRequest, opts: ChatOptions): Promise<ChatResult>;
}

export class ProviderNotReadyError extends Error {
  constructor(provider: string) {
    super(`${provider} is not wired up yet. It arrives in a later stage of LaTeX Studio.`);
  }
}

/** Shared system prompt: the provider adds the editor context after it. */
export const LATEX_SYSTEM_PROMPT = `You are the writing assistant inside LaTeX Studio, a LaTeX editor.
Answer in plain language. When you change LaTeX, return the full replacement for the selected text
in one \`\`\`latex block and keep the author's macros, labels and citation keys.`;

export function contextBlock(ctx?: EditorContext): string {
  if (!ctx) return "";
  const parts = [`Current file: ${ctx.file}`];
  if (ctx.selection?.text) parts.push(`Selected text:\n${ctx.selection.text}`);
  if (ctx.errors?.length) parts.push(`Compile errors:\n${ctx.errors.join("\n")}`);
  parts.push(`File contents:\n${ctx.document}`);
  return parts.join("\n\n");
}
