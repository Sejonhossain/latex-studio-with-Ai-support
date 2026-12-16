//! Project files on disk: <app data>/projects/<project id>/…  The editor keeps the source of
//! truth (IndexedDB); this folder is what TeX compiles.

use std::path::{Component, Path, PathBuf};
use tauri::{ipc::Request, AppHandle, Manager};

pub fn projects_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("projects");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub fn project_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Bad project id".into());
    }
    let dir = projects_root(app)?.join(id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Joins a project-relative path, refusing anything that would leave the project folder.
pub fn safe_join(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = Path::new(rel);
    if rel.is_absolute() || rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("Path not allowed: {}", rel.display()));
    }
    Ok(root.join(rel))
}

#[tauri::command]
pub fn project_write_file(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let id = header("x-project").ok_or("missing x-project header")?;
    let raw_path = header("x-path").ok_or("missing x-path header")?;
    let path = percent_encoding::percent_decode_str(&raw_path).decode_utf8_lossy().to_string();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let target = safe_join(&project_dir(&app, &id)?, &path)?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&target, bytes).map_err(|e| format!("Could not save {path}: {e}"))
}

/// Removes files the editor no longer has (renamed or deleted). The .build folder is kept.
#[tauri::command]
pub fn project_prune(app: AppHandle, project_id: String, keep: Vec<String>) -> Result<usize, String> {
    let root = project_dir(&app, &project_id)?;
    let keep: std::collections::HashSet<PathBuf> = keep.iter().filter_map(|p| safe_join(&root, p).ok()).collect();
    let mut removed = 0;
    fn walk(dir: &Path, root: &Path, keep: &std::collections::HashSet<PathBuf>, removed: &mut usize) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for e in entries.flatten() {
            let p = e.path();
            if p.file_name().map(|n| n == ".build").unwrap_or(false) && dir == root {
                continue;
            }
            if p.is_dir() {
                walk(&p, root, keep, removed);
                let _ = std::fs::remove_dir(&p); // only succeeds when empty
            } else if !keep.contains(&p) && std::fs::remove_file(&p).is_ok() {
                *removed += 1;
            }
        }
    }
    walk(&root, &root, &keep, &mut removed);
    Ok(removed)
}

#[tauri::command]
pub fn project_read_output(app: AppHandle, project_id: String, main_file: String, kind: String) -> Result<tauri::ipc::Response, String> {
    let root = project_dir(&app, &project_id)?;
    let stem = main_file.trim_end_matches(".tex");
    let ext = if kind == "synctex" { "synctex.gz" } else { "pdf" };
    let path = safe_join(&root.join(".build"), &format!("{stem}.{ext}"))?;
    let bytes = std::fs::read(&path).map_err(|e| format!("No {kind} output yet: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}
