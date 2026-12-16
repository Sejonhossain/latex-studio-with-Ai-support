import { useEffect, useState } from "react";
import { FilePlus2, FolderOpen, Trash2, UploadCloud } from "lucide-react";
import { emptyProject, scanProject } from "@latex-studio/core";
import { deleteProject, listProjects, loadProject, type ProjectMeta } from "../lib/storage";
import { createProject, importProjectZip } from "../lib/compiler";
import { useStore } from "../state/store";
import { askConfirm, askText } from "./Ask";

export function Welcome() {
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [drag, setDrag] = useState(false);
  const refresh = () => listProjects().then(setProjects);
  useEffect(() => void refresh(), []);

  const open = async (id: string) => {
    const p = await loadProject(id);
    if (p) {
      useStore.getState().setProject(p);
      useStore.getState().setScan(scanProject(p));
    }
  };

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6 sm:py-16">
        <div>
          <h1 className="font-serif text-3xl text-bright sm:text-4xl">LaTeX Studio</h1>
          <p className="mt-2 text-soft">Write LaTeX with a live PDF, click-to-code sync, and an AI assistant that uses your own key.</p>
        </div>

        <label
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) void importProjectZip(f); }}
          className={`flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-10 text-center transition ${drag ? "border-teal bg-teal-deep/40" : "border-line-strong hover:border-teal/70"}`}
        >
          <UploadCloud size={34} className="text-teal" />
          <span className="text-bright">Drop a project .zip here, or click to choose one</span>
          <span className="max-w-md text-sm text-dim">Overleaf downloads work as they are. LaTeX Studio finds the main file, checks every package, font and bibliography, and installs what is missing.</span>
          <input type="file" accept=".zip,application/zip" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importProjectZip(f); }} />
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={async () => { const name = await askText("Project name", "My paper"); if (name) await createProject(emptyProject(name)); }}
            className="flex items-center gap-2 rounded-md border border-line-strong px-3 py-2 text-sm text-ink hover:border-teal"
          >
            <FilePlus2 size={15} className="text-teal" /> New blank project
          </button>
        </div>

        {projects.length > 0 && (
          <div>
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-dim">Your projects</h2>
            <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
              {projects.map((p) => (
                <li key={p.id} className="flex items-center gap-3 bg-panel px-3 py-2.5 hover:bg-raised">
                  <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => void open(p.id)}>
                    <FolderOpen size={16} className="flex-none text-teal" />
                    <span className="min-w-0 truncate text-ink">{p.name}</span>
                    <span className="ml-auto flex-none text-xs text-dim">{p.files} files · {new Date(p.updatedAt).toLocaleDateString()}</span>
                  </button>
                  <button title="Delete project" className="grid h-7 w-7 flex-none place-items-center rounded text-dim hover:bg-line hover:text-red" onClick={async () => { if (await askConfirm(`Delete “${p.name}” from this device?`)) { await deleteProject(p.id); void refresh(); } }}>
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
