//! Intégrations avec Windows et les outils de l'utilisateur : éditeur, explorateur, navigateur,
//! notifications et démarrage automatique.

use crate::config_store;
use crate::pty_manager;
use crate::tunnel;
use crate::{AppState, CREATE_NO_WINDOW};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

const MAX_CRASH_LOG_BYTES: usize = 64 * 1024;

fn append_crash_entry(path: &Path, entry: &str) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() as usize > MAX_CRASH_LOG_BYTES {
            if let Ok(existing) = std::fs::read_to_string(path) {
                let keep_from = existing.len().saturating_sub(MAX_CRASH_LOG_BYTES / 2);
                let boundary = existing.ceil_char_boundary(keep_from);
                let _ = std::fs::write(path, &existing[boundary..]);
            }
        }
    }
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(file, "{entry}");
    }
}

/// Enregistre toute panique Rust dans `%APPDATA%\sprint\crash.log` sans bloquer la sortie.
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let location = info
            .location()
            .map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()))
            .unwrap_or_else(|| "unknown".into());
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| info.payload().downcast_ref::<String>().map(String::as_str))
            .unwrap_or("panic");
        let entry = format!(
            "[ts={secs}] [v{}] panic at {location}: {payload}",
            env!("CARGO_PKG_VERSION")
        );
        append_crash_entry(&config_store::get_crash_log_file(), &entry);
        previous(info);
    }));
}

fn format_diagnostic_report(
    projects_count: usize,
    servers_count: usize,
    running_servers: usize,
    tunnels_count: usize,
    shells: &[String],
    crash_tail: Option<&str>,
) -> String {
    let shells_label = if shells.is_empty() {
        "aucun".to_string()
    } else {
        shells.join(", ")
    };
    let mut lines = vec![
        format!("Sprint v{}", env!("CARGO_PKG_VERSION")),
        format!(
            "Plateforme : {} ({})",
            std::env::consts::OS,
            std::env::consts::ARCH
        ),
        format!(
            "Catalogue : {projects_count} projet(s), {servers_count} serveur(s) configuré(s), {running_servers} actif(s)"
        ),
        format!("Tunnels actifs : {tunnels_count}"),
        format!("Shells détectés : {shells_label}"),
    ];
    match crash_tail.map(str::trim).filter(|s| !s.is_empty()) {
        Some(tail) => {
            lines.push(String::new());
            lines.push("Derniers incidents (crash.log) :".to_string());
            lines.push(tail.to_string());
        }
        None => {
            lines.push("Incidents récents : aucun".to_string());
        }
    }
    lines.join("\n")
}

#[tauri::command]
pub async fn get_diagnostic_report_cmd(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let projects = config_store::load_projects();
        let projects_count = projects.len();
        let servers_count: usize = projects.iter().map(|p| p.servers.len()).sum();
        let running_servers = app
            .try_state::<AppState>()
            .map(|state| state.process_manager.get_active_pids().len())
            .unwrap_or(0);
        let tunnels_count = tunnel::list_tunnels_cmd().len();
        let shells: Vec<String> = pty_manager::list_available_shells()
            .into_iter()
            .map(|s| s.id)
            .collect();
        let crash_tail = std::fs::read_to_string(config_store::get_crash_log_file())
            .ok()
            .map(|content| {
                let tail: Vec<&str> = content
                    .lines()
                    .rev()
                    .take(20)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                    .collect();
                tail.join("\n")
            });
        Ok(format_diagnostic_report(
            projects_count,
            servers_count,
            running_servers,
            tunnels_count,
            &shells,
            crash_tail.as_deref(),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Le chemin est transmis à `cmd /C` : on refuse les dossiers inexistants et les caractères
/// que cmd interprète, pour qu'aucune commande ne puisse être injectée dans l'argument.
fn is_safe_cmd_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['"', '&', '|', '<', '>', '^', '%', '!'])
        && std::path::Path::new(path).is_dir()
}

#[tauri::command]
pub async fn open_vscode(path: String) -> Result<(), String> {
    if !is_safe_cmd_path(&path) {
        return Err("Dossier de projet introuvable ou chemin non pris en charge.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        // `code` est un script `code.cmd` : il n'est trouvé que via cmd.exe, pas par CreateProcess.
        let output = std::process::Command::new("cmd")
            .args(["/C", "code"])
            .arg(&path)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Impossible de lancer cmd.exe: {}", e))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(format!(
                "Impossible de lancer VS Code ('code' dans le PATH ?): {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn open_explorer(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).is_dir() {
        return Err("Dossier introuvable.".into());
    }
    std::process::Command::new("explorer")
        .arg(&path)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_local_ip_cmd() -> String {
    if let Ok(socket) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                return addr.ip().to_string();
            }
        }
    }
    "127.0.0.1".to_string()
}

#[tauri::command]
pub fn open_config_dir_cmd() -> Result<String, String> {
    let dir = config_store::get_config_dir();
    let dir_str = dir.to_string_lossy().to_string();
    std::process::Command::new("explorer")
        .arg(&dir)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(dir_str)
}

#[tauri::command]
pub fn open_browser(url: String) -> Result<(), String> {
    let lower = url.to_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("Seules les URLs http(s) peuvent être ouvertes.".into());
    }
    open::that(url).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn send_windows_notification(app: AppHandle, title: String, body: String) {
    let _ = app.notification().builder().title(title).body(body).show();
}

#[tauri::command]
pub fn set_autostart_cmd(app: AppHandle, enable: bool) -> Result<(), String> {
    if enable {
        app.autolaunch().enable().map_err(|e| e.to_string())
    } else {
        app.autolaunch().disable().map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn is_autostart_cmd(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::{append_crash_entry, format_diagnostic_report, is_safe_cmd_path, MAX_CRASH_LOG_BYTES};

    #[test]
    fn cmd_paths_must_be_existing_directories_without_shell_metacharacters() {
        let dir = std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap());
        assert!(is_safe_cmd_path(&dir.to_string_lossy()));
        assert!(!is_safe_cmd_path(&dir.join("missing-folder").to_string_lossy()));
        assert!(!is_safe_cmd_path(&format!("{}\\x&calc", dir.display())));
        assert!(!is_safe_cmd_path("\"C:\\a\" & calc"));
        assert!(!is_safe_cmd_path(""));
    }

    #[test]
    fn crash_log_truncates_when_exceeding_cap() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("crash.log");
        std::fs::write(&log, "x".repeat(MAX_CRASH_LOG_BYTES + 1024)).unwrap();
        append_crash_entry(&log, "latest-panic");
        let content = std::fs::read_to_string(&log).unwrap();
        assert!(content.len() < MAX_CRASH_LOG_BYTES);
        assert!(content.contains("latest-panic"));
    }

    #[test]
    fn diagnostic_report_includes_version_and_counts() {
        let report = format_diagnostic_report(2, 4, 1, 0, &["pwsh".into(), "cmd".into()], None);
        assert!(report.contains(env!("CARGO_PKG_VERSION")));
        assert!(report.contains("2 projet(s), 4 serveur(s) configuré(s), 1 actif(s)"));
        assert!(report.contains("pwsh, cmd"));
        assert!(report.contains("aucun"));
    }
}
