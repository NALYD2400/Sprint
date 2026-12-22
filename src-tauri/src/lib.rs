pub mod config_store;
mod env_files;
mod mcp_bridge;
mod port_inspector;
mod process_manager;
mod project_icons;
mod project_lock;
mod project_scanner;
mod pty_manager;
mod server_job;
mod shortcut;
mod system;
mod system_metrics;
mod tray_menu;
mod tunnel;
mod updater;

use config_store::{
    change_projects, load_projects, load_settings, save_projects, save_settings, AppSettings,
    ProjectChange, ProjectConfig,
};
use process_manager::ProcessManager;
use project_scanner::{detect_stack, get_git_branch, DetectedStack};
use pty_manager::{list_available_shells, PtyManager, ShellProfile};
use std::collections::HashMap;
use tauri::{AppHandle, Emitter, Manager, State};

/// Fenêtres Windows lancées sans console (évite un terminal qui clignote).
pub(crate) const CREATE_NO_WINDOW: u32 = 0x08000000;

pub struct AppState {
    pub process_manager: ProcessManager,
    pub pty_manager: PtyManager,
    pub latest_metrics: std::sync::Arc<parking_lot::Mutex<Option<system_metrics::SystemMetricsPayload>>>,
    pub mcp_bridge: mcp_bridge::McpBridgeManager,
}

pub(crate) fn shutdown_all_managed_processes(app: &AppHandle) -> Result<(), String> {
    tunnel::stop_all_tunnels()?;
    let state = app.state::<AppState>();
    state.mcp_bridge.stop();
    state.pty_manager.kill_all();
    state.process_manager.stop_all_servers();
    Ok(())
}

#[tauri::command]
fn hide_window_cmd(window: tauri::Window) {
    let _ = window.hide();
}

#[tauri::command]
async fn exit_app(app: AppHandle) -> Result<(), String> {
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || shutdown_all_managed_processes(&app_handle))
        .await
        .map_err(|e| e.to_string())??;
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn get_projects_cmd(app: AppHandle) -> Result<Vec<ProjectConfig>, String> {
    tauri::async_runtime::spawn_blocking(move || present_projects(&app, load_projects()))
        .await
        .map_err(|e| e.to_string())
}

fn present_projects(app: &AppHandle, mut projects: Vec<ProjectConfig>) -> Vec<ProjectConfig> {
    for project in &mut projects {
        project.branch = get_git_branch(&project.root);
        if project.framework.is_none() {
            project.framework = Some(detect_stack(&project.root).framework);
        }
    }

    let active = app
        .state::<AppState>()
        .process_manager
        .get_active_pids();
    for server in projects.iter_mut().flat_map(|project| &mut project.servers) {
        server.state = if active.contains_key(&server.id) {
            "running"
        } else {
            "stopped"
        }
        .into();
    }
    projects
}

#[tauri::command]
async fn change_projects_cmd(
    app: AppHandle,
    change: ProjectChange,
) -> Result<Vec<ProjectConfig>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let projects = change_projects(change)?;
        tray_menu::invalidate_icons(&app);
        tray_menu::request_refresh(&app);
        Ok(present_projects(&app, projects))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_projects_cmd(app: AppHandle, projects: Vec<ProjectConfig>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_projects(&projects)?;
        tray_menu::invalidate_icons(&app);
        tray_menu::request_refresh(&app);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_settings_cmd() -> AppSettings {
    load_settings()
}

#[tauri::command]
fn save_settings_cmd(app: AppHandle, settings: AppSettings) -> Result<(), String> {
    save_settings(&settings)?;
    if let Some(state) = app.try_state::<AppState>() {
        if settings.mcp_bridge_enabled {
            if let Err(err) = state.mcp_bridge.start(app.clone()) {
                eprintln!("Sprint MCP bridge: {err}");
            }
        } else {
            state.mcp_bridge.stop();
        }
    }
    Ok(())
}

/// Chemin absolu de `mcp/server.mjs`, résolu depuis le dépôt ou le binaire.
pub(crate) fn resolve_mcp_server_path() -> Result<String, String> {
    let relative = std::path::Path::new("mcp").join("server.mjs");
    let mut candidates = Vec::new();

    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join(&relative));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join(&relative));
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(std::path::Path::to_path_buf);
        for _ in 0..8 {
            let Some(current) = dir else { break };
            candidates.push(current.join(&relative));
            dir = current.parent().map(std::path::Path::to_path_buf);
        }
    }

    candidates.push(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join(relative),
    );

    for candidate in candidates {
        if candidate.is_file() {
            return Ok(display_existing_path(&candidate));
        }
    }

    Err("Le fichier mcp/server.mjs est introuvable à côté de Sprint.".into())
}

#[tauri::command]
fn mcp_server_path_cmd() -> Result<String, String> {
    resolve_mcp_server_path()
}

fn display_existing_path(path: &std::path::Path) -> String {
    let absolute = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let text = absolute.to_string_lossy();
    text.strip_prefix(r"\\?\")
        .unwrap_or(text.as_ref())
        .to_string()
}

#[tauri::command]
fn detect_stack_cmd(path: String) -> DetectedStack {
    detect_stack(&path)
}

#[tauri::command]
fn start_server_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    cwd: String,
    command: String,
    env: Option<HashMap<String, String>>,
) -> Result<u32, String> {
    state
        .process_manager
        .start_server(app, server_id, cwd, command, env.unwrap_or_default())
}

#[tauri::command]
async fn stop_server_cmd(app: AppHandle, server_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        state.process_manager.stop_server(&app, &server_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn list_available_shells_cmd() -> Vec<ShellProfile> {
    list_available_shells()
}

#[tauri::command]
async fn pty_spawn_cmd(
    app: AppHandle,
    session_id: String,
    shell_id: String,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<Option<u32>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        state
            .pty_manager
            .spawn_session(app.clone(), session_id, shell_id, cwd, cols, rows)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn pty_write_cmd(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    state.pty_manager.write(&session_id, &data)
}

#[tauri::command]
fn pty_resize_cmd(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.pty_manager.resize(&session_id, cols, rows)
}

#[tauri::command]
fn pty_kill_cmd(state: State<'_, AppState>, session_id: String) {
    state.pty_manager.kill_session(&session_id);
}

fn app_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

pub fn run() {
    system::install_panic_hook();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::AppleScript,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState {
            process_manager: ProcessManager::new(),
            pty_manager: PtyManager::new(),
            latest_metrics: std::sync::Arc::new(parking_lot::Mutex::new(None)),
            mcp_bridge: mcp_bridge::McpBridgeManager::new(),
        })
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                if cfg!(debug_assertions) {
                    let _ = window.set_title("Sprint (Dev)");
                }
                let _ = window.show();
                let _ = window.set_focus();
            }
            system_metrics::start_metrics_poller(app.handle().clone());

            if config_store::load_settings().mcp_bridge_enabled {
                if let Err(err) = app
                    .state::<AppState>()
                    .mcp_bridge
                    .start(app.handle().clone())
                {
                    eprintln!("Sprint MCP bridge: {err}");
                }
            }

            let initial_shortcut = config_store::load_saved_shortcut();
            if let Err(e) = shortcut::register_shortcut_internal(app.handle(), &initial_shortcut) {
                eprintln!("Sprint: {}", e);
            }

            tray_menu::setup(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label() != "main" || load_settings().minimize_to_tray {
                    let _ = window.hide();
                } else {
                    let app = window.app_handle().clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        match shutdown_all_managed_processes(&app) {
                            Ok(()) => app.exit(0),
                            Err(error) => {
                                let _ = app.emit("shutdown-error", error);
                            }
                        }
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            hide_window_cmd,
            tray_menu::get_tray_state_cmd,
            tray_menu::tray_action_cmd,
            exit_app,
            get_projects_cmd,
            change_projects_cmd,
            save_projects_cmd,
            get_settings_cmd,
            save_settings_cmd,
            mcp_server_path_cmd,
            mcp_bridge::get_mcp_status_cmd,
            mcp_bridge::test_mcp_server_cmd,
            detect_stack_cmd,
            project_icons::get_project_icons_cmd,
            start_server_cmd,
            stop_server_cmd,
            list_available_shells_cmd,
            pty_spawn_cmd,
            pty_write_cmd,
            pty_resize_cmd,
            pty_kill_cmd,
            port_inspector::get_ports_cmd,
            port_inspector::get_process_icons_cmd,
            port_inspector::kill_port_cmd,
            port_inspector::ping_port_cmd,
            system::open_vscode,
            system::open_explorer,
            system::open_config_dir_cmd,
            system::get_local_ip_cmd,
            system::open_browser,
            system::send_windows_notification,
            system::set_autostart_cmd,
            system::is_autostart_cmd,
            system::get_diagnostic_report_cmd,
            env_files::list_env_files_cmd,
            env_files::read_env_file,
            env_files::save_env_file,
            tunnel::list_tunnels_cmd,
            tunnel::start_localtunnel_cmd,
            tunnel::stop_localtunnel_cmd,
            shortcut::register_global_shortcut_cmd,
            updater::download_update_cmd,
            updater::install_update_and_relaunch_cmd,
        ])
        .run(app_context())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod mcp_path_tests {
    #[test]
    fn mcp_server_path_points_at_repo_file() {
        let path = super::mcp_server_path_cmd().expect("mcp/server.mjs");
        assert!(
            std::path::Path::new(&path).is_file(),
            "chemin introuvable : {path}"
        );
        assert!(
            path.replace('\\', "/").ends_with("mcp/server.mjs"),
            "{path}"
        );
        assert!(!path.starts_with(r"\\?\"), "{path}");
    }
}

#[cfg(all(test, feature = "custom-protocol"))]
mod embedded_frontend_tests {
    #[test]
    fn production_frontend_is_embedded() {
        let context = super::app_context();
        let assets = context.assets();
        let keys: Vec<_> = assets.iter().map(|(key, _)| key.into_owned()).collect();
        let index = assets
            .get(&"/index.html".into())
            .unwrap_or_else(|| panic!("index.html absent des ressources intégrées : {keys:?}"));
        let html = std::str::from_utf8(&index).expect("index.html doit être en UTF-8");
        assert!(
            html.contains("id=\"root\""),
            "point de montage React absent"
        );
        for key in &keys {
            assert!(key.starts_with('/'), "chemin de ressource invalide : {key}");
            assert!(
                assets.get(&key.as_str().into()).is_some(),
                "ressource illisible : {key}"
            );
        }
        assert!(
            keys.iter().any(|key| key.ends_with(".js")),
            "JavaScript absent"
        );
        assert!(keys.iter().any(|key| key.ends_with(".css")), "CSS absent");
    }
}
