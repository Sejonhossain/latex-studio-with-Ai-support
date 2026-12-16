import type { AiProvider } from "./types";
import { claude } from "./providers/claude";
import { openai } from "./providers/openai";
import { perplexity } from "./providers/perplexity";
import { claudeCode } from "./providers/claude-code";
import { offline } from "./providers/offline";

/** Add a provider: write providers/<name>.ts implementing AiProvider, then list it here. */
export const providers: AiProvider[] = [claude, openai, perplexity, claudeCode, offline];

export function getProvider(id: string): AiProvider | undefined {
  return providers.find((p) => p.id === id);
}
