//! First-run TeX setup.
//!  - Windows: download the MiKTeX setup utility, fetch the "basic" package set, install it as a
//!    portable MiKTeX inside the app's data folder (no admin rights), and turn on AutoInstall so
//!    missing packages are fetched during compiles.
//!  - macOS / Linux: use the TeX already on the machine; if none, download Tectonic (one binary,
//!    fetches packages on demand). MiKTeX on those systems needs the platform installer.

use futures_util::StreamExt;
use std::path::{Path, PathBuf};
use tauri::{ipc::Channel, AppHandle, State};

use crate::tex::{detect, exe, managed_dir, miktex_portable_bin, run_streaming, status_of, CompileEvent, Distribution, TexStatus};
use crate::AppState;

const UA: &str = concat!("LaTeX-Studio/", env!("CARGO_PKG_VERSION"));
/// Used only if the download page can't be read. The page is checked first for the newest one.
const MIKTEXSETUP_FALLBACK: &str = "https://miktex.org/download/ctan/systems/win32/miktex/setup/windows-x64/miktexsetup-5.5.0+1763023-x64.zip";

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent(UA).build().map_err(|e| e.to_string())
}

async fn download(url: &str, to: &Path, label: &str, send: &impl Fn(CompileEvent)) -> Result<(), String> {
    let resp = client()?.get(url).send().await.map_err(|e| format!("Download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download failed ({}) for {url}", resp.status()));
    }
    let total = resp.content_length();
    let mut file = tokio::fs::File::create(to).await.map_err(|e| e.to_string())?;
    let mut got: u64 = 0;
    let mut last_pct = 0u64;
    let mut stream = resp.bytes_stream();
    use tokio::io::AsyncWriteExt;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        got += chunk.len() as u64;
        if let Some(t) = total {
            let pct = got * 100 / t.max(1);
            if pct >= last_pct + 5 {
                last_pct = pct;
                send(CompileEvent::msg("setup", format!("Downloading {label}… {pct}% of {:.0} MB", t as f64 / 1e6)).progress(pct as f32 / 100.0 * 0.3));
            }
        }
    }
    file.flush().await.map_err(|e| e.to_string())?;
    Ok(())
}

fn unzip(archive: &Path, dest: &Path) -> Result<(), String> {
    let f = std::fs::File::open(archive).map_err(|e| e.to_string())?;
    let mut z = zip::ZipArchive::new(f).map_err(|e| e.to_string())?;
    z.extract(dest).map_err(|e| e.to_string())
}

fn untar_gz(archive: &Path, dest: &Path) -> Result<(), String> {
    let f = std::fs::File::open(archive).map_err(|e| e.to_string())?;
    tar::Archive::new(flate2::read::GzDecoder::new(f)).unpack(dest).map_err(|e| e.to_string())
}

fn find_file(dir: &Path, name: &str) -> Option<PathBuf> {
    for e in std::fs::read_dir(dir).ok()?.flatten() {
        let p = e.path();
        if p.is_dir() {
            if let Some(f) = find_file(&p, name) {
                return Some(f);
            }
        } else if p.file_name().map(|n| n == name).unwrap_or(false) {
            return Some(p);
        }
    }
    None
}

async fn miktexsetup_url() -> String {
    let page = async {
        let html = client().ok()?.get("https://miktex.org/download").send().await.ok()?.text().await.ok()?;
        let re = regex::Regex::new(r#"href="([^"]*miktexsetup-[0-9][^"]*-x64\.zip)""#).ok()?;
        let href = re.captures(&html)?.get(1)?.as_str().to_string();
        Some(if href.starts_with("http") { href } else { format!("https://miktex.org{href}") })
    };
    page.await.unwrap_or_else(|| MIKTEXSETUP_FALLBACK.to_string())
}

async fn install_miktex(app: &AppHandle, send: &impl Fn(CompileEvent)) -> Result<(), String> {
    let root = managed_dir(app);
    let work = root.join("miktex-setup");
    let repo = root.join("miktex-repository");
    let portable = root.join("miktex");
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;

    send(CompileEvent::msg("setup", "Getting the MiKTeX setup utility…").progress(0.02));
    let url = miktexsetup_url().await;
    let zip_path = work.join("miktexsetup.zip");
    download(&url, &zip_path, "the MiKTeX setup utility", send).await?;
    unzip(&zip_path, &work)?;
    let setup = find_file(&work, &exe("miktexsetup_standalone")).ok_or("miktexsetup_standalone.exe was not in the download")?;

    send(CompileEvent::msg("setup", "Downloading the basic MiKTeX package set. This is the long step (a few minutes)…").progress(0.1));
    let mut n = 0u32;
    let args = vec![
        "--verbose".into(),
        format!("--local-package-repository={}", repo.display()),
        "--package-set=basic".into(),
        "download".into(),
    ];
    let code = run_streaming(&setup, &args, &work, &[], |l| {
        n += 1;
        if n % 25 == 0 {
            send(CompileEvent::msg("setup", format!("Downloading MiKTeX packages… ({n} steps)")).progress((0.1 + n as f32 / 4000.0).min(0.6)));
        }
        send(CompileEvent::detail("setup", l));
    })
    .await?;
    if code != 0 {
        return Err(format!("MiKTeX download step failed (exit code {code}). Check your internet connection and try again."));
    }

    send(CompileEvent::msg("setup", "Installing MiKTeX into LaTeX Studio's folder (no admin rights needed)…").progress(0.65));
    let args = vec![
        "--verbose".into(),
        format!("--local-package-repository={}", repo.display()),
        "--package-set=basic".into(),
        format!("--portable={}", portable.display()),
        "install".into(),
    ];
    let code = run_streaming(&setup, &args, &work, &[], |l| send(CompileEvent::detail("setup", l))).await?;
    if code != 0 {
        return Err(format!("MiKTeX install step failed (exit code {code})."));
    }

    let bin = miktex_portable_bin(&portable);
    let initexmf = bin.join(exe("initexmf"));
    send(CompileEvent::msg("setup", "Turning on automatic package installs…").progress(0.85));
    let _ = run_streaming(&initexmf, &["--set-config-value=[MPM]AutoInstall=1".into()], &work, &[], |l| send(CompileEvent::detail("setup", l))).await;
    let miktex = bin.join(exe("miktex"));
    if miktex.is_file() {
        send(CompileEvent::msg("setup", "Refreshing the package list…").progress(0.9));
        let _ = run_streaming(&miktex, &["packages".into(), "update-package-database".into()], &work, &[], |l| send(CompileEvent::detail("setup", l))).await;
    }
    // The downloaded repository is only needed for the install.
    let _ = std::fs::remove_dir_all(&repo);
    let _ = std::fs::remove_dir_all(&work);
    Ok(())
}

fn tectonic_target() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some("x86_64-pc-windows-msvc"),
        ("macos", "x86_64") => Some("x86_64-apple-darwin"),
        ("macos", "aarch64") => Some("aarch64-apple-darwin"),
        ("linux", "x86_64") => Some("x86_64-unknown-linux-musl"),
        ("linux", "aarch64") => Some("aarch64-unknown-linux-musl"),
        _ => None,
    }
}

async fn install_tectonic(app: &AppHandle, send: &impl Fn(CompileEvent)) -> Result<(), String> {
    let target = tectonic_target().ok_or("Tectonic has no build for this computer")?;
    send(CompileEvent::msg("setup", "Looking up the latest Tectonic release…").progress(0.05));
    // Releases are tagged "tectonic@x.y.z"; "continuous" is the rolling build, skipped here.
    let releases: serde_json::Value = client()?
        .get("https://api.github.com/repos/tectonic-typesetting/tectonic/releases?per_page=20")
        .header("accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let asset = releases
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["tag_name"].as_str().map(|t| t.starts_with("tectonic@")).unwrap_or(false) && !r["prerelease"].as_bool().unwrap_or(false))
        .flat_map(|r| r["assets"].as_array().cloned().unwrap_or_default())
        .find(|a| {
            let n = a["name"].as_str().unwrap_or("");
            n.starts_with("tectonic-") && n.contains(target) && (n.ends_with(".zip") || n.ends_with(".tar.gz"))
        })
        .ok_or("Could not find a Tectonic download for this computer")?;
    let url = asset["browser_download_url"].as_str().ok_or("bad release data")?.to_string();
    let name = asset["name"].as_str().unwrap_or("tectonic.tar.gz").to_string();

    let dest = managed_dir(app).join("tectonic");
    std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    let archive = dest.join(&name);
    download(&url, &archive, "Tectonic", send).await?;
    if name.ends_with(".zip") { unzip(&archive, &dest)? } else { untar_gz(&archive, &dest)? }
    let _ = std::fs::remove_file(&archive);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let bin = dest.join("tectonic");
        if let Ok(meta) = std::fs::metadata(&bin) {
            let mut p = meta.permissions();
            p.set_mode(0o755);
            let _ = std::fs::set_permissions(&bin, p);
        }
    }
    send(CompileEvent::msg("setup", "Tectonic is installed. The first compile downloads the packages your document uses.").level("success").progress(1.0));
    Ok(())
}

#[tauri::command]
pub async fn tex_setup(app: AppHandle, state: State<'_, AppState>, prefer: String, on_event: Channel<CompileEvent>) -> Result<TexStatus, String> {
    let send = |e: CompileEvent| {
        let _ = on_event.send(e);
    };
    let current = detect(&app).await;
    let want_tectonic = prefer == "tectonic";
    let have_real_tex = matches!(current.distribution, Distribution::Miktex | Distribution::Texlive);

    if have_real_tex && !want_tectonic {
        send(CompileEvent::msg("setup", format!("TeX is already installed: {}", current.version.clone().unwrap_or_default())).level("success"));
    } else if cfg!(windows) && !want_tectonic {
        if let Err(e) = install_miktex(&app, &send).await {
            send(CompileEvent::msg("setup", format!("{e} Falling back to Tectonic.")).level("warn"));
            install_tectonic(&app, &send).await?;
        } else {
            send(CompileEvent::msg("setup", "MiKTeX is ready. Missing packages will install by themselves when you compile.").level("success").progress(1.0));
        }
    } else if current.distribution != Distribution::Tectonic || want_tectonic {
        if !cfg!(windows) && prefer == "miktex" {
            send(CompileEvent::msg("setup", "On macOS and Linux, install MiKTeX with its own installer from miktex.org, then press “Check / repair TeX”. Using Tectonic for now.").level("info"));
        }
        install_tectonic(&app, &send).await?;
    } else {
        send(CompileEvent::msg("setup", "Tectonic is already set up.").level("success"));
    }

    let env = detect(&app).await;
    *state.cached_env.lock().unwrap() = Some(env.clone());
    Ok(status_of(&env))
}
