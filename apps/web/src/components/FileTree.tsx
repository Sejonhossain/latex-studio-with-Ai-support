import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileText, FileImage, File as FileIcon, BookOpen, FilePlus, FolderPlus, Upload, Star, Trash2, Pencil } from "lucide-react";
import { useStore } from "../state/store";
import { askConfirm, askText, tell } from "./Ask";

interface Node { name: string; path: string; children?: Node[] }

function buildTree(paths: string[]): Node[] {
  const root: Node = { name: "", path: "", children: [] };
  for (const p of paths.sort((a, b) => a.localeCompare(b))) {
    const parts = p.split("/");
    let cur = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      if (i === parts.length - 1) cur.children!.push({ name: part, path });
      else {
        let next = cur.children!.find((c) => c.children && c.name === part);
        if (!next) cur.children!.push((next = { name: part, path, children: [] }));
        cur = next;
      }
    });
  }
  const sort = (n: Node[]) => {
    n.sort((a, b) => (a.children ? 0 : 1) - (b.children ? 0 : 1) || a.name.localeCompare(b.name));
    n.forEach((c) => c.children && sort(c.children));
  };
  sort(root.children!);
  return root.children!;
}

function iconFor(path: string) {
  if (/\.(tex|sty|cls)$/.test(path)) return <FileText size={14} className="text-teal" />;
  if (/\.bib$/.test(path)) return <BookOpen size={14} className="text-amber" />;
  if (/\.(png|jpe?g|gif|svg|pdf|eps|webp)$/i.test(path)) return <FileImage size={14} className="text-violet" />;
  return <FileIcon size={14} className="text-dim" />;
}

export function FileTree() {
  const project = useStore((s) => s.project);
  const activeFile = useStore((s) => s.activeFile);
  const dirty = useStore((s) => s.dirty);
  const [closed, setClosed] = useState<Set<string>>(() => new Set(["images", "results", "prism-uploads"]));
  const paths = useMemo(() => Object.keys(project?.files ?? {}), [project?.files]);
  const tree = useMemo(() => buildTree(paths), [paths]);
  if (!project) return null;

  const toggle = (p: string) => setClosed((s) => {
    const n = new Set(s);
    n.has(p) ? n.delete(p) : n.add(p);
    return n;
  });

  const newFile = async () => {
    const name = await askText("New file path (folders are created for you), e.g. chapters/results.tex");
    if (!name) return;
    const path = name.replace(/^\/+/, "");
    if (project.files[path]) return tell("That file already exists.");
    useStore.getState().addFile(path, path.endsWith(".tex") ? "% " + path + "\n" : "");
    useStore.getState().openFile(path);
  };
  const upload = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = async () => {
      const folder = (await askText("Upload into which folder? Leave empty for the top level.", "images")) ?? "";
      for (const f of Array.from(input.files ?? [])) {
        const path = (folder ? folder.replace(/\/$/, "") + "/" : "") + f.name;
        const text = /\.(tex|bib|sty|cls|txt|md|csv)$/i.test(f.name);
        useStore.getState().addFile(path, text ? await f.text() : new Uint8Array(await f.arrayBuffer()));
      }
    };
    input.click();
  };

  const render = (nodes: Node[], depth: number): React.ReactNode =>
    nodes.map((n) =>
      n.children ? (
        <div key={n.path}>
          <button className="flex w-full items-center gap-1 truncate rounded px-1 py-[3px] text-left text-[13px] text-soft hover:bg-raised" style={{ paddingLeft: 4 + depth * 12 }} onClick={() => toggle(n.path)}>
            {closed.has(n.path) ? <ChevronRight size={13} className="flex-none text-dim" /> : <ChevronDown size={13} className="flex-none text-dim" />}
            <span className="truncate">{n.name}</span>
          </button>
          {!closed.has(n.path) && render(n.children, depth + 1)}
        </div>
      ) : (
        <FileRow key={n.path} node={n} depth={depth} active={n.path === activeFile} main={n.path === project.mainFile} dirty={dirty.has(n.path)} />
      ),
    );

  return (
    <div className="flex h-full min-w-0 flex-col bg-panel">
      <div className="flex h-9 flex-none items-center gap-0.5 border-b border-line px-2">
        <span className="mr-auto truncate text-[11px] font-semibold uppercase tracking-wider text-dim">Files</span>
        <button title="New file" onClick={newFile} className="grid h-7 w-7 place-items-center rounded text-dim hover:bg-raised hover:text-bright"><FilePlus size={14} /></button>
        <button title="Upload files" onClick={upload} className="grid h-7 w-7 place-items-center rounded text-dim hover:bg-raised hover:text-bright"><Upload size={14} /></button>
        <button title="New folder: create a file inside it" onClick={newFile} className="grid h-7 w-7 place-items-center rounded text-dim hover:bg-raised hover:text-bright"><FolderPlus size={14} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-1">{render(tree, 0)}</div>
    </div>
  );
}

function FileRow({ node, depth, active, main, dirty }: { node: Node; depth: number; active: boolean; main: boolean; dirty: boolean }) {
  const [menu, setMenu] = useState(false);
  const s = useStore.getState;
  return (
    <div className="group relative">
      <button
        className={`flex w-full items-center gap-1.5 truncate rounded px-1 py-[3px] text-left text-[13px] ${active ? "bg-teal-deep text-bright" : "text-soft hover:bg-raised"}`}
        style={{ paddingLeft: 17 + depth * 12 }}
        onClick={() => s().openFile(node.path)}
        onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}
      >
        <span className="flex-none">{iconFor(node.path)}</span>
        <span className="truncate">{node.name}</span>
        {main && <Star size={11} className="flex-none fill-teal text-teal" aria-label="Main file" />}
        {dirty && <span className="ml-auto h-1.5 w-1.5 flex-none rounded-full bg-amber" title="Changed since the last compile" />}
      </button>
      {menu && (
        <div className="absolute right-1 top-6 z-30 w-44 rounded-md border border-line-strong bg-raised p-1 text-[13px] shadow-xl" onMouseLeave={() => setMenu(false)}>
          {node.path.endsWith(".tex") && <MenuItem icon={<Star size={13} />} onClick={() => { s().setMainFile(node.path); setMenu(false); }}>Set as main file</MenuItem>}
          <MenuItem icon={<Pencil size={13} />} onClick={async () => { setMenu(false); const to = await askText("Rename to", node.path); if (to && to !== node.path) s().renameFile(node.path, to); }}>Rename</MenuItem>
          <MenuItem icon={<Trash2 size={13} />} danger onClick={async () => { setMenu(false); if (await askConfirm(`Delete ${node.path}?`)) s().deleteFile(node.path); }}>Delete</MenuItem>
        </div>
      )}
    </div>
  );
}

function MenuItem({ icon, children, onClick, danger }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-line ${danger ? "text-red" : "text-ink"}`}>
      {icon}
      {children}
    </button>
  );
}
