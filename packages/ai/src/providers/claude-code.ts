import type { AiProvider } from "../types";
import { ProviderNotReadyError } from "../types";

/**
 * Claude Code, the agentic CLI, working on the project folder. Desktop only: the Tauri shell will
 * run the `claude` CLI the user already has installed and signed in. Interface only in stage 1.
 */
export const claudeCode: AiProvider = {
  id: "claude-code",
  label: "Claude Code",
  state: "coming-soon",
  models: [{ id: "default", label: "Your Claude Code default" }],
  defaultModel: "default",
  needsKey: false,
  desktopOnly: true,
  async chat() {
    throw new ProviderNotReadyError(this.label);
  },
};
