# LaTeX Studio

A LaTeX editor with a live PDF preview, click-to-code SyncTeX in both directions, automatic TeX
and package setup, and an AI side panel that uses your own API key. One React codebase runs as a
**desktop app** (Tauri 2: Windows, macOS, Linux) and as a **website** (Cloudflare Pages).

This is **stage 1**: project import, editor, compile, PDF preview, click-to-code sync, the
setup/compile status panel, a fluid layout for any screen, and the AI provider interface
(Claude works; GPT, Perplexity and Claude Code are plug-in slots). AI diffs, the table editor
and Style DNA come in stage 2.

## Run it

You need Node 22+ and pnpm 10 (`corepack enable`).

```bash
pnpm install

# Website + local compile server (TeX runs on your computer)
pnpm dev                 # http://localhost:5173  and the compile server on 127.0.0.1:7878

# Desktop app (needs Rust; on Linux also the WebKitGTK libraries, see tauri.app/start/prerequisites)
pnpm dev:desktop
```

The website cannot run TeX inside the browser, so it talks to a small server on your own
machine (`pnpm dev:server`). That server needs a TeX distribution: [MiKTeX](https://miktex.org/download)
is easiest because it installs missing packages by itself; TeX Live works too. The desktop app
needs nothing: on first run open **TeX setup → Set up TeX for me**.

Try a project from the command line with the same pipeline the app uses:

```bash
pnpm --filter @latex-studio/compile-server compile-zip path/to/project.zip
```

## Using it

- **Import**: drop an Overleaf-style `.zip` on the start screen. The app strips the outer folder,
  leaves out old build files, finds the main file, scans every `\usepackage`, font and
  bibliography, checks what TeX is missing, installs it, and compiles. Progress shows in plain
  words in the status panel.
- **Compile**: `Ctrl/Cmd+Enter` (or `Ctrl/Cmd+S`). Optional auto-compile in Settings.
- **PDF → code**: double-click anywhere in the PDF to jump to that line.
- **Code → PDF**: `Ctrl/Cmd+Shift+Enter`, or the crosshair button above the PDF, highlights the
  cursor's line in the PDF.
- **Problems**: click an error or warning to jump to it.
- **AI**: add your key in Settings. Keys stay on your device and go only to that provider.

## How compiling works

| Where | Backend | TeX |
| --- | --- | --- |
| Desktop app | `apps/desktop/src-tauri/src/tex.rs` (Rust) | Your MiKTeX / TeX Live, or one the app installs: portable **MiKTeX** on Windows (no admin, AutoInstall on), **Tectonic** on macOS/Linux or as a fallback |
| Website | `services/compile-server` (Node, 127.0.0.1 only) | Whatever TeX is on that computer |

Both run the same steps: engine with `-synctex=1 -file-line-error -no-shell-escape` into a
`.build` folder → BibTeX or Biber → makeindex/nomenclature → more passes until cross-references
settle (at most 5). latexmk is not needed, so Windows needs no Perl.

## Layout

```
apps/web               React + TypeScript + Vite + Tailwind UI (CodeMirror 6, PDF.js)
apps/desktop           Tauri 2 shell (Rust): TeX setup, compiles, project files on disk
packages/core          Project model, zip import, package scanner, SyncTeX, TeX log parser
packages/compiler      Compiler plug-in interface + desktop and compile-server backends
packages/ai            AI provider interface, one file per provider in src/providers
services/compile-server  Local compile server used by the website
```

Add an AI provider: write `packages/ai/src/providers/<name>.ts` implementing `AiProvider`, list
it in `packages/ai/src/registry.ts`. Add a compiler: implement `CompilerBackend` in
`packages/compiler/src`.

## Tests

```bash
pnpm typecheck
pnpm test        # core unit tests; the compile-server build tests run when TeX is installed
```

## Free hosting and releases

- **Website**: `.github/workflows/deploy-web.yml` deploys `apps/web/dist` to Cloudflare Pages on
  every push to `main`. Create a Pages project, then add repository secrets
  `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` and a repository variable
  `CLOUDFLARE_PAGES_PROJECT` with the project's name. Add the site's address to the compile
  server's `ALLOWED_ORIGINS` (the default already includes `https://latex-studio.pages.dev`).
- **Desktop installers**: push a tag like `v0.1.0`; `.github/workflows/release-desktop.yml` builds
  Windows, macOS (Apple Silicon and Intel) and Linux installers and attaches them to a draft
  GitHub Release. Installers are unsigned for now, so Windows SmartScreen and macOS Gatekeeper
  will ask before opening them.

## Compile server settings

| Variable | Default |
| --- | --- |
| `PORT` | `7878` |
| `HOST` | `127.0.0.1` |
| `LATEX_STUDIO_WORKSPACE` | `~/.latex-studio-workspace` |
| `ALLOWED_ORIGINS` | localhost dev ports, `https://latex-studio.pages.dev`, the Tauri origins |
