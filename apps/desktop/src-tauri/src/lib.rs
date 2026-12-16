//! LaTeX Studio desktop shell. The UI is the same React app as the website; this crate adds what
//! a browser cannot do: run TeX, install it on first run, and keep project files on disk.

mod files;
mod setup;
mod tex;

use std::sync::Mutex;

pub struct AppState {
    /// Serialises compiles per app: TeX writes into the build folder.
    pub compile_lock: tokio::sync::Mutex<()>,
    pub cached_env: Mutex<Option<tex::TexEnv>>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState { compile_lock: tokio::sync::Mutex::new(()), cached_env: Mutex::new(None) })
        .invoke_handler(tauri::generate_handler![
            tex::tex_status,
            tex::tex_compile,
            tex::tex_missing_packages,
            tex::tex_install_packages,
            setup::tex_setup,
            files::project_write_file,
            files::project_prune,
            files::project_read_output,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LaTeX Studio");
}
