//! Finding TeX and running builds. Mirrors services/compile-server/src/tex.ts so the website and
//! the desktop app compile the same way: engine → BibTeX/Biber → makeindex → engine until
//! cross-references settle. latexmk is not required, so Windows needs no Perl.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Instant;
use tauri::{ipc::Channel, AppHandle, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

use crate::files::project_dir;
use crate::AppState;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Distribution {
    Miktex,
    Texlive,
    Tectonic,
    None,
}

#[derive(Clone, Debug)]
pub struct TexEnv {
    pub distribution: Distribution,
    /// Folder holding pdflatex/bibtex/… (or the tectonic binary).
    pub bin_dir: Option<PathBuf>,
    pub version: Option<String>,
    pub managed_root: Option<PathBuf>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TexStatus {
    distribution: Distribution,
    version: Option<String>,
    latexmk: bool,
    engines: Vec<String>,
    biber: bool,
    bibtex: bool,
    auto_install: bool,
    managed_root: Option<String>,
    notes: Vec<String>,
}

#[derive(Serialize, Clone, Default)]
pub struct CompileEvent {
    pub stage: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<&'static str>,
}

impl CompileEvent {
    pub fn msg(stage: &'static str, message: impl Into<String>) -> Self {
        Self { stage, message: message.into(), ..Default::default() }
    }
    pub fn level(mut self, l: &'static str) -> Self {
        self.level = Some(l);
        self
    }
    pub fn progress(mut self, p: f32) -> Self {
        self.progress = Some(p);
        self
    }
    pub fn detail(stage: &'static str, line: String) -> Self {
        Self { stage, detail: Some(line), ..Default::default() }
    }
}

pub fn exe(name: &str) -> String {
    if cfg!(windows) { format!("{name}.exe") } else { name.to_string() }
}

/// Where the app keeps a TeX it installed itself.
pub fn managed_dir(app: &AppHandle) -> PathBuf {
    app.path().app_local_data_dir().unwrap_or_else(|_| std::env::temp_dir()).join("tex")
}

pub fn miktex_portable_bin(root: &Path) -> PathBuf {
    root.join("texmfs").join("install").join("miktex").join("bin").join("x64")
}

/// Common install folders that GUI apps don't always have on PATH (macOS in particular).
fn well_known_bins() -> Vec<PathBuf> {
    let mut v = vec![];
    if cfg!(windows) {
        if let Ok(l) = std::env::var("LOCALAPPDATA") {
            v.push(PathBuf::from(&l).join("Programs").join("MiKTeX").join("miktex").join("bin").join("x64"));
        }
        if let Ok(p) = std::env::var("ProgramFiles") {
            v.push(PathBuf::from(&p).join("MiKTeX").join("miktex").join("bin").join("x64"));
        }
        for year in (2020..=2030).rev() {
            v.push(PathBuf::from(format!("C:\\texlive\\{year}\\bin\\windows")));
            v.push(PathBuf::from(format!("C:\\texlive\\{year}\\bin\\win64")));
        }
    } else if cfg!(target_os = "macos") {
        v.push("/Library/TeX/texbin".into());
        v.push("/opt/homebrew/bin".into());
        v.push("/usr/local/bin".into());
        v.push("/Applications/MiKTeX Console.app/Contents/bin".into());
    } else {
        v.push("/usr/bin".into());
        v.push("/usr/local/bin".into());
        for year in (2020..=2030).rev() {
            v.push(PathBuf::from(format!("/usr/local/texlive/{year}/bin/x86_64-linux")));
            v.push(PathBuf::from(format!("/usr/local/texlive/{year}/bin/aarch64-linux")));
        }
    }
    if let Some(h) = std::env::var_os("HOME") {
        v.push(PathBuf::from(h).join("bin"));
    }
    v
}

fn find_in(dirs: &[PathBuf], name: &str) -> Option<PathBuf> {
    dirs.iter().map(|d| d.join(exe(name))).find(|p| p.is_file())
}

async fn first_line(cmd: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new(cmd).args(args).stdin(Stdio::null()).output().await.ok()?;
    let s = String::from_utf8_lossy(if out.stdout.is_empty() { &out.stderr } else { &out.stdout }).to_string();
    s.lines().next().map(|l| l.trim().to_string())
}

pub async fn detect(app: &AppHandle) -> TexEnv {
    let managed = managed_dir(app);
    // 1) TeX we installed ourselves.
    let miktex_bin = miktex_portable_bin(&managed.join("miktex"));
    if miktex_bin.join(exe("pdflatex")).is_file() {
        let version = first_line(&miktex_bin.join(exe("pdflatex")), &["--version"]).await;
        return TexEnv { distribution: Distribution::Miktex, bin_dir: Some(miktex_bin), version, managed_root: Some(managed.join("miktex")) };
    }
    // 2) A system install.
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    dirs.extend(well_known_bins());
    if let Some(pdflatex) = find_in(&dirs, "pdflatex") {
        let version = first_line(&pdflatex, &["--version"]).await;
        let dist = if version.as_deref().unwrap_or("").contains("MiKTeX") { Distribution::Miktex } else { Distribution::Texlive };
        return TexEnv { distribution: dist, bin_dir: pdflatex.parent().map(Path::to_path_buf), version, managed_root: None };
    }
    // 3) Tectonic: ours, then the system's.
    let ours = managed.join("tectonic");
    let tect = if ours.join(exe("tectonic")).is_file() { Some(ours.join(exe("tectonic"))) } else { find_in(&dirs, "tectonic") };
    if let Some(t) = tect {
        let version = first_line(&t, &["--version"]).await;
        let managed_root = t.starts_with(&managed).then(|| ours.clone());
        return TexEnv { distribution: Distribution::Tectonic, bin_dir: t.parent().map(Path::to_path_buf), version, managed_root };
    }
    TexEnv { distribution: Distribution::None, bin_dir: None, version: None, managed_root: None }
}

pub async fn env_cached(app: &AppHandle, state: &State<'_, AppState>, refresh: bool) -> TexEnv {
    if !refresh {
        if let Some(e) = state.cached_env.lock().unwrap().clone() {
            return e;
        }
    }
    let e = detect(app).await;
    *state.cached_env.lock().unwrap() = Some(e.clone());
    e
}

fn tool(env: &TexEnv, name: &str) -> Option<PathBuf> {
    env.bin_dir.as_ref().map(|d| d.join(exe(name))).filter(|p| p.is_file()).or_else(|| which::which(name).ok())
}

pub fn status_of(env: &TexEnv) -> TexStatus {
    let mut notes = vec![];
    match env.distribution {
        Distribution::Miktex => notes.push(format!("MiKTeX ready{}", env.managed_root.as_ref().map(|_| " (installed by LaTeX Studio)").unwrap_or(""))),
        Distribution::Texlive => notes.push("TeX Live found on this computer".into()),
        Distribution::Tectonic => notes.push("Tectonic ready. It downloads packages the first time a document needs them.".into()),
        Distribution::None => notes.push("No TeX yet. Press “Set up TeX for me”.".into()),
    }
    let engines: Vec<String> = if env.distribution == Distribution::Tectonic {
        vec!["pdflatex".into(), "xelatex".into()]
    } else {
        ["pdflatex", "xelatex", "lualatex"].iter().filter(|e| tool(env, e).is_some()).map(|e| e.to_string()).collect()
    };
    TexStatus {
        distribution: env.distribution.clone(),
        version: env.version.clone(),
        latexmk: tool(env, "latexmk").is_some() && which::which("perl").is_ok(),
        engines,
        biber: tool(env, "biber").is_some(),
        bibtex: tool(env, "bibtex").is_some() || env.distribution == Distribution::Tectonic,
        auto_install: matches!(env.distribution, Distribution::Miktex | Distribution::Tectonic),
        managed_root: env.managed_root.as_ref().map(|p| p.display().to_string()),
        notes,
    }
}

#[tauri::command]
pub async fn tex_status(app: AppHandle, state: State<'_, AppState>) -> Result<TexStatus, String> {
    Ok(status_of(&env_cached(&app, &state, true).await))
}

/// Runs a command, streaming each output line to `on_line`. Returns the exit code.
pub async fn run_streaming(cmd: &Path, args: &[String], cwd: &Path, envs: &[(String, String)], mut on_line: impl FnMut(String)) -> Result<i32, String> {
    let mut c = Command::new(cmd);
    c.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, v) in envs {
        c.env(k, v);
    }
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW: no console flashes while compiling.
        c.creation_flags(0x0800_0000);
    }
    let mut child = c.spawn().map_err(|e| format!("Could not start {}: {e}", cmd.display()))?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let tx2 = tx.clone();
    tokio::spawn(async move {
        let mut r = BufReader::new(stdout).lines();
        while let Ok(Some(l)) = r.next_line().await {
            let _ = tx.send(l);
        }
    });
    tokio::spawn(async move {
        let mut r = BufReader::new(stderr).lines();
        while let Ok(Some(l)) = r.next_line().await {
            let _ = tx2.send(l);
        }
    });
    while let Some(l) = rx.recv().await {
        on_line(l);
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    Ok(status.code().unwrap_or(1))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileRequest {
    project_id: String,
    main_file: String,
    engine: String,
    bib_tool: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileMeta {
    ok: bool,
    log: String,
    build_root: String,
    duration_ms: u128,
    passes: u32,
    has_pdf: bool,
    has_synctex: bool,
}

fn mirror_dirs(src: &Path, dst: &Path) {
    let _ = std::fs::create_dir_all(dst);
    if let Ok(rd) = std::fs::read_dir(src) {
        for e in rd.flatten() {
            let name = e.file_name();
            if e.path().is_dir() && !name.to_string_lossy().starts_with('.') {
                mirror_dirs(&e.path(), &dst.join(&name));
            }
        }
    }
}

fn read_latin1(p: &Path) -> String {
    std::fs::read(p).map(|b| b.iter().map(|&c| c as char).collect()).unwrap_or_default()
}

fn friendly(line: &str) -> Option<CompileEvent> {
    if let Some(i) = line.find("(./") {
        let rest = &line[i + 3..];
        let end = rest.find(|c: char| c == ')' || c == '(' || c.is_whitespace()).unwrap_or(rest.len());
        let f = &rest[..end];
        if f.ends_with(".tex") {
            return Some(CompileEvent::msg("latex", format!("Typesetting {f}")));
        }
    }
    let lower = line.to_lowercase();
    if lower.contains("installing package") || lower.contains("downloading") && lower.contains("package") {
        return Some(CompileEvent::msg("packages", format!("Installing a missing package… {}", line.trim())));
    }
    if line.starts_with('!') || regex_line_error(line) {
        return Some(CompileEvent::msg("latex", line.trim_start_matches('!').trim().to_string()).level("error"));
    }
    None
}

fn regex_line_error(line: &str) -> bool {
    // ./chapters/intro.tex:12: Undefined control sequence.
    let mut parts = line.splitn(3, ':');
    matches!((parts.next(), parts.next(), parts.next()), (Some(f), Some(n), Some(_)) if f.ends_with(".tex") && n.chars().all(|c| c.is_ascii_digit()) && !n.is_empty())
}

#[tauri::command]
pub async fn tex_compile(app: AppHandle, state: State<'_, AppState>, req: CompileRequest, on_event: Channel<CompileEvent>) -> Result<CompileMeta, String> {
    let _guard = state.compile_lock.lock().await;
    let t0 = Instant::now();
    let env = env_cached(&app, &state, false).await;
    let dir = project_dir(&app, &req.project_id)?;
    let build = dir.join(".build");
    mirror_dirs(&dir, &build);
    let main_path = crate::files::safe_join(&dir, &req.main_file)?;
    let rel_parent = Path::new(&req.main_file).parent().map(Path::to_path_buf).unwrap_or_default();
    let job_dir = build.join(&rel_parent);
    let stem = main_path.file_stem().and_then(|s| s.to_str()).unwrap_or("main").to_string();
    let send = |e: CompileEvent| {
        let _ = on_event.send(e);
    };

    let sep = if cfg!(windows) { ";" } else { ":" };
    let dir_s = dir.display().to_string();
    let envs = vec![
        ("BIBINPUTS".to_string(), format!("{dir_s}{sep}")),
        ("BSTINPUTS".to_string(), format!("{dir_s}{sep}")),
        ("max_print_line".to_string(), "10000".to_string()),
    ];
    let mut passes = 0u32;
    let on_tex = |l: String| {
        let ev = friendly(&l).unwrap_or_default();
        let _ = on_event.send(CompileEvent { stage: if ev.message.is_empty() { "latex" } else { ev.stage }, detail: Some(l), ..ev });
    };

    match env.distribution {
        Distribution::None => {
            send(CompileEvent::msg("error", "No TeX is installed yet. Open TeX setup and press “Set up TeX for me”.").level("error"));
            return Ok(CompileMeta { ok: false, log: String::new(), build_root: dir_s, duration_ms: t0.elapsed().as_millis(), passes: 0, has_pdf: false, has_synctex: false });
        }
        Distribution::Tectonic => {
            send(CompileEvent::msg("latex", "Compiling with Tectonic (it downloads packages as needed)…"));
            let t = tool(&env, "tectonic").ok_or("tectonic binary missing")?;
            let args = vec!["--synctex".into(), "--keep-logs".into(), "--keep-intermediates".into(), "--outdir".into(), job_dir.display().to_string(), req.main_file.clone()];
            run_streaming(&t, &args, &dir, &envs, on_tex).await?;
            passes = 1;
        }
        _ => {
            let engine_name = if ["pdflatex", "xelatex", "lualatex"].contains(&req.engine.as_str()) { req.engine.as_str() } else { "pdflatex" };
            let engine = tool(&env, engine_name).or_else(|| tool(&env, "pdflatex")).ok_or("pdflatex not found")?;
            let label = match engine_name { "xelatex" => "XeLaTeX", "lualatex" => "LuaLaTeX", _ => "pdfLaTeX" };
            let mut args: Vec<String> = vec!["-synctex=1".into(), "-interaction=nonstopmode".into(), "-file-line-error".into(), "-no-shell-escape".into(), "-output-directory=.build".into()];
            if env.distribution == Distribution::Miktex {
                args.push("-enable-installer".into());
            }
            args.push(req.main_file.clone());
            let log_path = job_dir.join(format!("{stem}.log"));
            let pdf_path = job_dir.join(format!("{stem}.pdf"));

            macro_rules! pass {
                ($why:expr) => {{
                    passes += 1;
                    let why: &str = $why;
                    send(CompileEvent::msg("latex", format!("Running {label} — pass {passes}{}", if why.is_empty() { String::new() } else { format!(" ({why})") })).progress((0.15 + passes as f32 * 0.2).min(0.9)));
                    run_streaming(&engine, &args, &dir, &envs, on_tex).await?
                }};
            }

            pass!("");
            let log = read_latin1(&log_path);
            if (log.contains("Fatal error occurred") || log.contains("Emergency stop")) && !pdf_path.exists() {
                send(CompileEvent::msg("error", "The compile stopped on an error. See the problems list.").level("error"));
            } else {
                let mut extra = false;
                let aux = read_latin1(&job_dir.join(format!("{stem}.aux")));
                let bcf = job_dir.join(format!("{stem}.bcf"));
                if bcf.exists() {
                    if let Some(biber) = tool(&env, "biber") {
                        send(CompileEvent::msg("bibliography", "Building the bibliography with Biber…"));
                        let a = vec!["--input-directory".into(), dir_s.clone(), "--output-directory".into(), job_dir.display().to_string(), stem.clone()];
                        run_streaming(&biber, &a, &dir, &envs, |l| send(CompileEvent::detail("bibliography", l))).await?;
                        extra = true;
                    } else {
                        send(CompileEvent::msg("bibliography", "This project uses biblatex, but Biber is not installed.").level("warn"));
                    }
                } else if aux.contains("\\bibdata{") || req.bib_tool.as_deref() == Some("bibtex") && aux.contains("\\citation") {
                    if let Some(bibtex) = tool(&env, "bibtex") {
                        send(CompileEvent::msg("bibliography", "Building the bibliography with BibTeX…"));
                        run_streaming(&bibtex, &[stem.clone()], &job_dir, &envs, |l| send(CompileEvent::detail("bibliography", l))).await?;
                        extra = true;
                    }
                }
                if let Some(mi) = tool(&env, "makeindex") {
                    let nlo = job_dir.join(format!("{stem}.nlo"));
                    if std::fs::metadata(&nlo).map(|m| m.len() > 0).unwrap_or(false) {
                        send(CompileEvent::msg("index", "Building the nomenclature…"));
                        let a = vec![format!("{stem}.nlo"), "-s".into(), "nomencl.ist".into(), "-o".into(), format!("{stem}.nls")];
                        run_streaming(&mi, &a, &job_dir, &envs, |l| send(CompileEvent::detail("index", l))).await?;
                        extra = true;
                    }
                    let idx = job_dir.join(format!("{stem}.idx"));
                    if std::fs::metadata(&idx).map(|m| m.len() > 0).unwrap_or(false) {
                        send(CompileEvent::msg("index", "Building the index…"));
                        run_streaming(&mi, &[format!("{stem}.idx")], &job_dir, &envs, |l| send(CompileEvent::detail("index", l))).await?;
                        extra = true;
                    }
                }
                if extra {
                    pass!("adding references");
                }
                let rerun = |log: &str| log.contains("Rerun to get") || log.contains("Label(s) may have changed") || log.contains("rerunfilecheck Warning");
                while passes < 5 && rerun(&read_latin1(&log_path)) {
                    pass!("fixing cross-references");
                }
                if passes == 1 && !extra && (aux.contains("\\@writefile{toc}") || aux.contains("\\newlabel")) {
                    pass!("fixing cross-references");
                }
            }
        }
    }

    let pdf = job_dir.join(format!("{stem}.pdf"));
    let sync = job_dir.join(format!("{stem}.synctex.gz"));
    let log = read_latin1(&job_dir.join(format!("{stem}.log")));
    Ok(CompileMeta {
        ok: pdf.exists() && !(log.contains("Fatal error occurred") && passes <= 1),
        log,
        build_root: dir_s,
        duration_ms: t0.elapsed().as_millis(),
        passes,
        has_pdf: pdf.exists(),
        has_synctex: sync.exists(),
    })
}

#[tauri::command]
pub async fn tex_missing_packages(app: AppHandle, state: State<'_, AppState>, names: Vec<String>) -> Result<Vec<String>, String> {
    let env = env_cached(&app, &state, false).await;
    if env.distribution == Distribution::Tectonic || names.is_empty() {
        return Ok(vec![]);
    }
    let Some(kpse) = tool(&env, "kpsewhich") else { return Ok(vec![]) };
    let files: Vec<String> = names.iter().map(|n| if n.contains('.') { n.clone() } else { format!("{n}.sty") }).collect();
    let mut cmd = Command::new(kpse);
    cmd.args(&files).stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    let out = cmd.output().await.map_err(|e| e.to_string())?;
    let found: std::collections::HashSet<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| Path::new(l.trim()).file_name().map(|f| f.to_string_lossy().to_string()))
        .collect();
    Ok(names.into_iter().zip(files).filter(|(_, f)| !found.contains(f)).map(|(n, _)| n).collect())
}

#[tauri::command]
pub async fn tex_install_packages(app: AppHandle, state: State<'_, AppState>, packages: Vec<String>, on_event: Channel<CompileEvent>) -> Result<bool, String> {
    let env = env_cached(&app, &state, false).await;
    let pkgs: Vec<String> = packages.into_iter().filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))).collect();
    if pkgs.is_empty() {
        return Ok(true);
    }
    let send = |e: CompileEvent| {
        let _ = on_event.send(e);
    };
    let total = pkgs.len();
    match env.distribution {
        Distribution::Miktex => {
            let miktex = tool(&env, "miktex");
            let mpm = tool(&env, "mpm");
            let mut ok = true;
            for (i, p) in pkgs.iter().enumerate() {
                send(CompileEvent::msg("packages", format!("Installing {p} ({} of {total})…", i + 1)).progress(0.4 + 0.3 * (i as f32 / total as f32)));
                let code = if let Some(m) = &miktex {
                    run_streaming(m, &["packages".into(), "install".into(), p.clone()], &std::env::temp_dir(), &[], |l| send(CompileEvent::detail("packages", l))).await?
                } else if let Some(m) = &mpm {
                    run_streaming(m, &[format!("--install={p}")], &std::env::temp_dir(), &[], |l| send(CompileEvent::detail("packages", l))).await?
                } else {
                    1
                };
                if code != 0 {
                    ok = false;
                    send(CompileEvent::msg("packages", format!("Could not install {p}. MiKTeX will try again during the compile.")).level("warn"));
                }
            }
            Ok(ok)
        }
        Distribution::Texlive => {
            let Some(tlmgr) = tool(&env, "tlmgr") else {
                send(CompileEvent::msg("packages", "tlmgr is not available, so packages can't be installed automatically.").level("warn"));
                return Ok(false);
            };
            send(CompileEvent::msg("packages", format!("Installing {} with tlmgr…", pkgs.join(", "))));
            let mut args = vec!["install".to_string()];
            args.extend(pkgs);
            let code = run_streaming(&tlmgr, &args, &std::env::temp_dir(), &[], |l| send(CompileEvent::detail("packages", l))).await?;
            Ok(code == 0)
        }
        _ => Ok(true),
    }
}
