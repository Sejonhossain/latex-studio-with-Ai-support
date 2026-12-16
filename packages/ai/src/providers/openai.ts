import type { AiProvider } from "../types";
import { ProviderNotReadyError } from "../types";

/** OpenAI GPT models. Interface only in stage 1. */
export const openai: AiProvider = {
  id: "openai",
  label: "OpenAI (GPT)",
  state: "coming-soon",
  models: [{ id: "gpt-latest", label: "Latest GPT model" }],
  defaultModel: "gpt-latest",
  needsKey: true,
  keyUrl: "https://platform.openai.com/api-keys",
  keyPlaceholder: "sk-…",
  async chat() {
    throw new ProviderNotReadyError(this.label);
  },
};
