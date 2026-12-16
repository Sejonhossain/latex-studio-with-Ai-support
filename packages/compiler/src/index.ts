export * from "./types";
export { ServerCompiler, DEFAULT_SERVER_URL } from "./server";
export { TauriCompiler, isTauri } from "./tauri";
import { ServerCompiler } from "./server";
import { TauriCompiler, isTauri } from "./tauri";
import type { CompilerBackend } from "./types";

/** Desktop app → run TeX directly. Website → the local compile server. */
export function defaultCompiler(serverUrl?: string): CompilerBackend {
  return isTauri() ? new TauriCompiler() : new ServerCompiler(serverUrl);
}
