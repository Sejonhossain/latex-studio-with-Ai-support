import type { AiProvider } from "../types";
import { ProviderNotReadyError } from "../types";

/** Perplexity, for cited web research. Interface only in stage 1. */
export const perplexity: AiProvider = {
  id: "perplexity",
  label: "Perplexity",
  state: "coming-soon",
  models: [{ id: "sonar", label: "Sonar" }],
  defaultModel: "sonar",
  needsKey: true,
  keyUrl: "https://www.perplexity.ai/settings/api",
  keyPlaceholder: "pplx-…",
  async chat() {
    throw new ProviderNotReadyError(this.label);
  },
};
