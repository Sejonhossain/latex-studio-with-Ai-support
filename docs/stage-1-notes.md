# Stage 1 notes

## Verified
- The CSE 400 report (142 files, report class, BibTeX ieeetr, 31 packages) imports and compiles
  to 117 pages in the website (compile server, TeX Live 2023) and in the desktop app (Tauri on
  Linux, driven through WebDriver).
- Missing packages are detected before compiling (`kpsewhich`) and named in the status panel
  (tested with `ulem` and `lmodern` removed).
- SyncTeX: double-clicking a paragraph in the PDF opens the right file and line, including
  paragraphs whose typeset lines are tagged with the line where the paragraph ended; the cursor's
  line highlights the whole paragraph in the PDF.
- No horizontal scrolling at 390, 800, 1024, 1440 and 1920 px wide.

## Not verified yet
- The Windows MiKTeX first-run download and the Tectonic download (written against the MiKTeX
  setup utility's documented `download` / `install --portable` commands and Tectonic's GitHub
  release assets; needs a run on a real Windows and macOS machine).
- macOS and Windows builds (CI builds them on each tagged release).
- The Claude provider against the live API (needs a key).

## Next (stage 2)
AI panel with suggested edits as diffs, table editing in plain words, Style DNA, GPT /
Perplexity / Claude Code providers, version history.
