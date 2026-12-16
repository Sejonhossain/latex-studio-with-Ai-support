/** Projects persist in IndexedDB, in both the website and the desktop webview. */
import { createStore, del, get, keys, set } from "idb-keyval";
import type { Project } from "@latex-studio/core";

const store = createStore("latex-studio", "projects");

export interface ProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
  files: number;
}

export async function saveProject(p: Project): Promise<void> {
  await set(p.id, p, store);
}

export async function loadProject(id: string): Promise<Project | undefined> {
  return get<Project>(id, store);
}

export async function deleteProject(id: string): Promise<void> {
  await del(id, store);
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const ids = (await keys(store)) as string[];
  const out: ProjectMeta[] = [];
  for (const id of ids) {
    const p = await get<Project>(id, store);
    if (p) out.push({ id: p.id, name: p.name, updatedAt: p.updatedAt, files: Object.keys(p.files).length });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

const SETTINGS_KEY = "latex-studio.settings";
export function loadSettings<T>(fallback: T): T {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}
export function saveSettings(s: unknown) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}
