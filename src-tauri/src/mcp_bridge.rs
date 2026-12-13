//! Pont HTTP local sécurisé (127.0.0.1 uniquement) pour le serveur MCP v2 de Sprint.
//! Aucune dépendance externe supplémentaire : s'appuie sur tokio, serde_json, sha2 et parking_lot.

use crate::config_store::{
    atomic_write_without_backup, change_projects, get_bridge_file, load_projects, load_settings,
    ProjectChange, ProjectConfig, ServerConfig,
};
use crate::env_files::audit_env_files;
use crate::port_inspector::{get_active_ports, is_protected_process, kill_pid, ping_port_cmd};
use crate::project_scanner::{detect_stack, get_git_branch};
use crate::tunnel::{list_tunnels_cmd, start_localtunnel_cmd, stop_localtunnel_cmd};
use crate::{tray_menu, AppState, CREATE_NO_WINDOW};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Semaphore};

const MAX_CONCURRENT_REQUESTS: usize = 16;
const MAX_HEADER_BYTES: usize = 8 * 1024;
const MAX_BODY_BYTES: usize = 64 * 1024;
const MAX_LOGS_RESPONSE_BYTES: usize = 64 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BridgeDescriptor {
    version: u32,
    pid: u32,
    port: u16,
    token: String,
    started_at: u64,
}

struct RunningBridge {
    port: u16,
    shutdown_tx: Option<oneshot::Sender<()>>,
    bridge_file: PathBuf,
}

pub struct McpBridgeManager {
    inner: Arc<Mutex<Option<RunningBridge>>>,
    request_count: Arc<AtomicU64>,
    last_request_ms: Arc<AtomicU64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatusPayload {
    pub bridge_running: bool,
    pub bridge_port: Option<u16>,
    pub allow_control: bool,
    pub server_path: Option<String>,
    pub node_version: Option<String>,
    pub request_count: u64,
    pub last_request_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTestResult {
    pub ok: bool,
    pub tools_count: usize,
    pub mode: Option<String>,
    pub latency_ms: u64,
    pub error: Option<String>,
}

#[derive(Debug)]
struct HttpRequest {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

#[derive(Debug)]
struct HttpResponse {
    status: u16,
    reason: &'static str,
    body: Value,
}

impl HttpResponse {
    fn ok(body: Value) -> Self {
        Self {
            status: 200,
            reason: "OK",
            body,
        }
    }

    fn err(status: u16, reason: &'static str, code: &str, message: impl Into<String>) -> Self {
        Self {
            status,
            reason,
            body: json!({
                "ok": false,
                "code": code,
                "error": message.into(),
            }),
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(windows)]
mod win_rng {
    const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;

    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptGenRandom(
            h_algorithm: *mut std::ffi::c_void,
            pb_buffer: *mut u8,
            cb_buffer: u32,
            dw_flags: u32,
        ) -> i32;
    }

    pub fn fill_random(buf: &mut [u8]) -> Result<(), String> {
        let status = unsafe {
            BCryptGenRandom(
                std::ptr::null_mut(),
                buf.as_mut_ptr(),
                buf.len() as u32,
                BCRYPT_USE_SYSTEM_PREFERRED_RNG,
            )
        };
        if status == 0 {
            Ok(())
        } else {
            Err(format!("BCryptGenRandom failed ({status})"))
        }
    }
}

fn generate_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    #[cfg(windows)]
    win_rng::fill_random(&mut bytes)?;
    #[cfg(not(windows))]
    {
        let seed = format!("{}-{}", std::process::id(), now_ms());
        bytes.copy_from_slice(&Sha256::digest(seed.as_bytes()));
    }
    let mut hex = String::with_capacity(64);
    for byte in bytes {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    Ok(hex)
}

fn constant_time_token_eq(provided: &str, expected: &str) -> bool {
    let a = Sha256::digest(provided.as_bytes());
    let b = Sha256::digest(expected.as_bytes());
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn restrict_bridge_file_permissions(path: &Path) {
    #[cfg(windows)]
    {
        let Ok(username) = std::env::var("USERNAME") else {
            return;
        };
        let trimmed = username.trim();
        if trimmed.is_empty() {
            return;
        }
        let grant = format!("{trimmed}:(R,W)");
        let _ = std::process::Command::new("icacls")
            .arg(path)
            .args(["/inheritance:r", "/grant:r", &grant])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
}

fn remove_bridge_file_if_owned(path: &Path, owner_pid: u32) {
    let Ok(content) = std::fs::read_to_string(path) else {
        return;
    };
    let Ok(desc) = serde_json::from_str::<BridgeDescriptor>(&content) else {
        return;
    };
    if desc.pid == owner_pid {
        let _ = std::fs::remove_file(path);
    }
}

fn cleanup_stale_bridge_file(path: &Path) {
    let Ok(content) = std::fs::read_to_string(path) else {
        return;
    };
    let Ok(desc) = serde_json::from_str::<BridgeDescriptor>(&content) else {
        let _ = std::fs::remove_file(path);
        return;
    };
    if desc.pid == std::process::id() {
        let _ = std::fs::remove_file(path);
        return;
    }
    let sys = sysinfo::System::new_with_specifics(
        sysinfo::RefreshKind::new().with_processes(sysinfo::ProcessRefreshKind::new()),
    );
    if sys.process(sysinfo::Pid::from_u32(desc.pid)).is_none() {
        let _ = std::fs::remove_file(path);
    }
}

fn cached_node_version() -> Option<String> {
    static NODE_VERSION: OnceLock<Option<String>> = OnceLock::new();
    NODE_VERSION
        .get_or_init(|| {
            let output = std::process::Command::new("node")
                .arg("--version")
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .ok()?;
            if !output.status.success() {
                return None;
            }
            let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
            (!text.is_empty()).then_some(text)
        })
        .clone()
}

impl McpBridgeManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(None)),
            request_count: Arc::new(AtomicU64::new(0)),
            last_request_ms: Arc::new(AtomicU64::new(0)),
        }
    }

    pub fn start(&self, app: AppHandle) -> Result<u16, String> {
        let mut guard = self.inner.lock();
        if let Some(running) = guard.as_ref() {
            return Ok(running.port);
        }

        let bridge_file = get_bridge_file();
        cleanup_stale_bridge_file(&bridge_file);

        let std_listener = std::net::TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("Impossible d'ouvrir le pont MCP local : {e}"))?;
        std_listener
            .set_nonblocking(true)
            .map_err(|e| format!("Configuration socket MCP impossible : {e}"))?;
        let port = std_listener
            .local_addr()
            .map_err(|e| format!("Port MCP introuvable : {e}"))?
            .port();

        let token = generate_token()?;
        let started_at_ms = now_ms();
        let descriptor = BridgeDescriptor {
            version: 2,
            pid: std::process::id(),
            port,
            token: token.clone(),
            started_at: started_at_ms,
        };
        let body = serde_json::to_string_pretty(&descriptor).map_err(|e| e.to_string())?;
        atomic_write_without_backup(&bridge_file, &body)?;
        restrict_bridge_file_permissions(&bridge_file);

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel();
        let request_count = Arc::clone(&self.request_count);
        let last_request_ms = Arc::clone(&self.last_request_ms);
        let expected_token = Arc::new(token);

        tauri::async_runtime::spawn(async move {
            let Ok(listener) = TcpListener::from_std(std_listener) else {
                return;
            };
            let semaphore = Arc::new(Semaphore::new(MAX_CONCURRENT_REQUESTS));
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => break,
                    accepted = listener.accept() => {
                        let Ok((stream, addr)) = accepted else { continue };
                        let Ok(permit) = Arc::clone(&semaphore).try_acquire_owned() else {
                            continue;
                        };
                        let app_req = app.clone();
                        let token_req = Arc::clone(&expected_token);
                        let count_req = Arc::clone(&request_count);
                        let last_req = Arc::clone(&last_request_ms);
                        tauri::async_runtime::spawn(async move {
                            let _permit = permit;
                            handle_connection(
                                stream,
                                addr,
                                port,
                                started_at_ms,
                                &token_req,
                                app_req,
                                count_req,
                                last_req,
                            )
                            .await;
                        });
                    }
                }
            }
        });

        *guard = Some(RunningBridge {
            port,
            shutdown_tx: Some(shutdown_tx),
            bridge_file,
        });
        Ok(port)
    }

    pub fn stop(&self) {
        let running = self.inner.lock().take();
        if let Some(mut bridge) = running {
            if let Some(tx) = bridge.shutdown_tx.take() {
                let _ = tx.send(());
            }
            remove_bridge_file_if_owned(&bridge.bridge_file, std::process::id());
        }
    }

    pub fn status(&self) -> McpStatusPayload {
        let guard = self.inner.lock();
        let settings = load_settings();
        let last = self.last_request_ms.load(Ordering::Relaxed);
        McpStatusPayload {
            bridge_running: guard.is_some(),
            bridge_port: guard.as_ref().map(|b| b.port),
            allow_control: settings.mcp_allow_control,
            server_path: crate::resolve_mcp_server_path().ok(),
            node_version: cached_node_version(),
            request_count: self.request_count.load(Ordering::Relaxed),
            last_request_at: (last > 0).then_some(last),
        }
    }
}

impl Drop for McpBridgeManager {
    fn drop(&mut self) {
        self.stop();
    }
}

fn validate_request_security(
    headers: &HashMap<String, String>,
    port: u16,
    expected_token: &str,
) -> Result<(), HttpResponse> {
    if headers.contains_key("origin") {
        return Err(HttpResponse::err(
            403,
            "Forbidden",
            "ORIGIN_FORBIDDEN",
            "Les requêtes navigateur (Origin) sont refusées sur le pont MCP.",
        ));
    }

    let expected_ip = format!("127.0.0.1:{port}");
    let expected_local = format!("localhost:{port}");
    let host = headers.get("host").map(|s| s.trim().to_ascii_lowercase());
    let host_ok = matches!(
        host.as_deref(),
        Some(h) if h == expected_ip || h == expected_local
    );
    if !host_ok {
        return Err(HttpResponse::err(
            403,
            "Forbidden",
            "INVALID_HOST",
            "En-tête Host invalide pour le pont MCP local.",
        ));
    }

    let provided = headers
        .get("authorization")
        .and_then(|value| value.strip_prefix("Bearer ").or_else(|| value.strip_prefix("bearer ")))
        .map(str::trim);

    match provided {
        Some(token) if constant_time_token_eq(token, expected_token) => Ok(()),
        _ => Err(HttpResponse::err(
            401,
            "Unauthorized",
            "UNAUTHORIZED",
            "Jeton d'autorisation MCP absent ou invalide.",
        )),
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn split_path_query(target: &str) -> (String, HashMap<String, String>) {
    let (raw_path, raw_query) = match target.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (target, None),
    };
    let mut query = HashMap::new();
    if let Some(q) = raw_query {
        for pair in q.split('&') {
            if pair.is_empty() {
                continue;
            }
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            query.insert(percent_decode(k), percent_decode(v));
        }
    }
    (raw_path.to_string(), query)
}

async fn read_http_request(stream: &mut TcpStream) -> Result<HttpRequest, HttpResponse> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 2048];
    let header_end = loop {
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos + 4;
        }
        if buf.len() > MAX_HEADER_BYTES {
            return Err(HttpResponse::err(
                431,
                "Request Header Fields Too Large",
                "HEADERS_TOO_LARGE",
                "En-têtes HTTP trop volumineux.",
            ));
        }
        let n = tokio::time::timeout(REQUEST_TIMEOUT, stream.read(&mut chunk))
            .await
            .map_err(|_| {
                HttpResponse::err(408, "Request Timeout", "TIMEOUT", "Délai dépassé.")
            })?
            .map_err(|_| {
                HttpResponse::err(400, "Bad Request", "READ_ERROR", "Lecture HTTP impossible.")
            })?;
        if n == 0 {
            return Err(HttpResponse::err(
                400,
                "Bad Request",
                "EMPTY_REQUEST",
                "Requête vide.",
            ));
        }
        buf.extend_from_slice(&chunk[..n]);
    };

    let header_text = String::from_utf8_lossy(&buf[..header_end]);
    let mut lines = header_text.split("\r\n");
    let request_line = lines.next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_ascii_uppercase();
    let target = parts.next().unwrap_or_default();
    if method.is_empty() || !target.starts_with('/') {
        return Err(HttpResponse::err(
            400,
            "Bad Request",
            "MALFORMED_REQUEST",
            "Ligne de requête HTTP invalide.",
        ));
    }

    let mut headers = HashMap::new();
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let content_length = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if content_length > MAX_BODY_BYTES {
        return Err(HttpResponse::err(
            413,
            "Payload Too Large",
            "BODY_TOO_LARGE",
            "Corps de requête trop volumineux (max 64 Ko).",
        ));
    }

    let mut body = buf[header_end..].to_vec();
    while body.len() < content_length {
        let remaining = content_length - body.len();
        let to_read = remaining.min(chunk.len());
        let n = tokio::time::timeout(REQUEST_TIMEOUT, stream.read(&mut chunk[..to_read]))
            .await
            .map_err(|_| {
                HttpResponse::err(408, "Request Timeout", "TIMEOUT", "Délai dépassé.")
            })?
            .map_err(|_| {
                HttpResponse::err(400, "Bad Request", "READ_ERROR", "Lecture du corps impossible.")
            })?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(content_length);

    let (path, query) = split_path_query(target);
    Ok(HttpRequest {
        method,
        path,
        query,
        headers,
        body,
    })
}

async fn write_http_response(stream: &mut TcpStream, response: HttpResponse) {
    let payload = serde_json::to_vec(&response.body).unwrap_or_else(|_| b"{}".to_vec());
    let header = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        response.status,
        response.reason,
        payload.len()
    );
    let _ = stream.write_all(header.as_bytes()).await;
    let _ = stream.write_all(&payload).await;
    let _ = stream.shutdown().await;
}

#[allow(clippy::too_many_arguments)]
async fn handle_connection(
    mut stream: TcpStream,
    addr: SocketAddr,
    port: u16,
    started_at_ms: u64,
    expected_token: &str,
    app: AppHandle,
    request_count: Arc<AtomicU64>,
    last_request_ms: Arc<AtomicU64>,
) {
    if !addr.ip().is_loopback() {
        return;
    }

    let request = match read_http_request(&mut stream).await {
        Ok(req) => req,
        Err(resp) => {
            write_http_response(&mut stream, resp).await;
            return;
        }
    };

    if let Err(resp) = validate_request_security(&request.headers, port, expected_token) {
        write_http_response(&mut stream, resp).await;
        return;
    }

    request_count.fetch_add(1, Ordering::Relaxed);
    last_request_ms.store(now_ms(), Ordering::Relaxed);

    let response = dispatch_request(&app, started_at_ms, request).await;
    write_http_response(&mut stream, response).await;
}

fn require_control() -> Result<(), HttpResponse> {
    if !load_settings().mcp_allow_control {
        return Err(HttpResponse::err(
            403,
            "Forbidden",
            "CONTROL_DISABLED",
            "Le contrôle par l'IA est désactivé dans les paramètres Sprint (mode lecture seule).",
        ));
    }
    Ok(())
}

fn parse_json_body<T: for<'de> Deserialize<'de>>(body: &[u8]) -> Result<T, HttpResponse> {
    if body.is_empty() {
        return serde_json::from_slice(b"{}").map_err(|e| {
            HttpResponse::err(400, "Bad Request", "INVALID_JSON", format!("JSON invalide : {e}"))
        });
    }
    serde_json::from_slice(body).map_err(|e| {
        HttpResponse::err(400, "Bad Request", "INVALID_JSON", format!("JSON invalide : {e}"))
    })
}

fn same_root(left: &str, right: &str) -> bool {
    let normalize = |value: &str| {
        Path::new(value)
            .canonicalize()
            .unwrap_or_else(|_| PathBuf::from(value))
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .trim_end_matches(['\\', '/'])
            .to_ascii_lowercase()
    };
    normalize(left) == normalize(right)
}

fn generate_id(prefix: &str) -> String {
    let mut bytes = [0u8; 8];
    #[cfg(windows)]
    let _ = win_rng::fill_random(&mut bytes);
    let mut suffix = String::with_capacity(16);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut suffix, "{b:02x}");
    }
    format!("{prefix}_{suffix}")
}

fn find_server_in_projects(
    projects: &[ProjectConfig],
    server_id: &str,
) -> Option<(ProjectConfig, ServerConfig)> {
    for project in projects {
        for server in &project.servers {
            if server.id == server_id {
                return Some((project.clone(), server.clone()));
            }
        }
    }
    None
}

fn serialize_projects_live(app: &AppHandle, projects: Vec<ProjectConfig>) -> Value {
    let state = app.state::<AppState>();
    let active_pids = state.process_manager.get_active_pids();
    let runtime = state.process_manager.get_runtime_snapshot();
    let metrics = state.latest_metrics.lock().clone();
    let tunnels = list_tunnels_cmd();
    let now = now_ms();

    let items: Vec<Value> = projects
        .into_iter()
        .map(|project| {
            let branch = get_git_branch(&project.root).or(project.branch);
            let framework = project
                .framework
                .or_else(|| Some(detect_stack(&project.root).framework));
            let servers: Vec<Value> = project
                .servers
                .into_iter()
                .map(|server| {
                    let pid = active_pids.get(&server.id).copied();
                    let rt = runtime.get(&server.id);
                    let metric = metrics
                        .as_ref()
                        .and_then(|m| m.server_metrics.get(&server.id));
                    let tunnel_url = tunnels
                        .iter()
                        .find(|t| t.port == server.port && server.port > 0)
                        .and_then(|t| t.url.clone());
                    let mut env_keys: Vec<String> = server.env.keys().cloned().collect();
                    env_keys.sort();
                    let started_at = rt.and_then(|r| r.started_at_ms);
                    let uptime_ms = started_at.map(|s| now.saturating_sub(s));
                    json!({
                        "id": server.id,
                        "name": server.name,
                        "command": server.command,
                        "port": server.port,
                        "state": if pid.is_some() { "running" } else { "stopped" },
                        "pid": pid,
                        "startedAt": started_at,
                        "uptimeMs": uptime_ms,
                        "ramLimit": server.ram_limit,
                        "cpuUsage": metric.map(|m| m.cpu_usage),
                        "ramMb": metric.map(|m| m.ram_mb),
                        "lastExitCode": rt.and_then(|r| r.last_exit_code),
                        "lastExitError": rt.and_then(|r| r.last_exit_error.clone()),
                        "tunnelUrl": tunnel_url,
                        "envKeys": env_keys,
                    })
                })
                .collect();

            json!({
                "id": project.id,
                "name": project.name,
                "root": project.root,
                "color": project.color,
                "framework": framework,
                "branch": branch,
                "servers": servers,
            })
        })
        .collect();

    Value::Array(items)
}

fn notify_catalog_changed(app: &AppHandle) {
    tray_menu::invalidate_icons(app);
    tray_menu::request_refresh(app);
    let _ = app.emit("projects-changed", json!({ "source": "mcp" }));
}

async fn wait_for_port_ready(port: u16, timeout_ms: u64) -> Option<bool> {
    if port == 0 || timeout_ms == 0 {
        return None;
    }
    let deadline = Instant::now() + Duration::from_millis(timeout_ms.min(15_000));
    while Instant::now() < deadline {
        if ping_port_cmd(port).await.unwrap_or(false) {
            return Some(true);
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Some(false)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddServerBody {
    name: String,
    command: String,
    #[serde(default)]
    port: u16,
    #[serde(default)]
    ram_limit: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartBody {
    #[serde(default)]
    wait_for_port_ms: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectBody {
    root: String,
    name: Option<String>,
    command: Option<String>,
    port: Option<u16>,
    server_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateServerBody {
    name: Option<String>,
    command: Option<String>,
    port: Option<u16>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    ram_limit: Option<Option<u32>>,
}

fn deserialize_double_option<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<u32>>, D::Error> {
    Option::<u32>::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
struct KillPortBody {
    port: u16,
    pid: u32,
}

#[derive(Deserialize)]
struct TunnelPortBody {
    port: u16,
}

async fn dispatch_request(
    app: &AppHandle,
    started_at_ms: u64,
    req: HttpRequest,
) -> HttpResponse {
    let segments: Vec<&str> = req
        .path
        .trim_matches('/')
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();

    match (req.method.as_str(), segments.as_slice()) {
        ("GET", ["v1", "health"]) => HttpResponse::ok(json!({
            "ok": true,
            "version": env!("CARGO_PKG_VERSION"),
            "pid": std::process::id(),
            "uptimeMs": now_ms().saturating_sub(started_at_ms),
            "allowControl": load_settings().mcp_allow_control,
        })),

        ("GET", ["v1", "status"]) => {
            let app_clone = app.clone();
            let projects = tauri::async_runtime::spawn_blocking(load_projects)
                .await
                .unwrap_or_default();
            let state = app_clone.state::<AppState>();
            let active = state.process_manager.get_active_pids();
            let metrics = state.latest_metrics.lock().clone();
            let tunnels = list_tunnels_cmd();
            let settings = load_settings();
            HttpResponse::ok(json!({
                "ok": true,
                "mode": "live",
                "version": env!("CARGO_PKG_VERSION"),
                "pid": std::process::id(),
                "uptimeMs": now_ms().saturating_sub(started_at_ms),
                "allowControl": settings.mcp_allow_control,
                "projectsCount": projects.len(),
                "serversCount": projects.iter().map(|p| p.servers.len()).sum::<usize>(),
                "activeServersCount": active.len(),
                "activeServerIds": active.keys().cloned().collect::<Vec<_>>(),
                "metrics": metrics,
                "tunnels": tunnels,
            }))
        }

        ("GET", ["v1", "projects"]) => {
            let app_clone = app.clone();
            match tauri::async_runtime::spawn_blocking(move || {
                let projects = load_projects();
                serialize_projects_live(&app_clone, projects)
            })
            .await
            {
                Ok(projects) => HttpResponse::ok(json!({ "ok": true, "mode": "live", "projects": projects })),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("POST", ["v1", "projects", "connect"]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let body: ConnectBody = match parse_json_body(&req.body) {
                Ok(b) => b,
                Err(resp) => return resp,
            };
            let app_clone = app.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let root_path = Path::new(body.root.trim());
                if !root_path.is_dir() {
                    return Err(format!("Dossier introuvable : {}", body.root));
                }
                let canonical = root_path
                    .canonicalize()
                    .unwrap_or_else(|_| root_path.to_path_buf())
                    .to_string_lossy()
                    .trim_start_matches(r"\\?\")
                    .to_string();
                let stack = detect_stack(&canonical);
                let default_port = stack.default_port;
                let branch = get_git_branch(&canonical);
                let existing_list = load_projects();
                let existing = existing_list
                    .iter()
                    .find(|p| same_root(&p.root, &canonical))
                    .cloned();

                let (created, project_id) = if let Some(project) = existing {
                    let has_edits = body.name.is_some()
                        || body.command.is_some()
                        || body.port.is_some()
                        || body.server_name.is_some();
                    if has_edits {
                        if let Some(name) = body.name.clone().filter(|s| !s.trim().is_empty()) {
                            let _ = change_projects(ProjectChange::EditProject {
                                project_id: project.id.clone(),
                                name: Some(name.trim().to_string()),
                                color: None,
                            })?;
                        }
                        if let Some(first) = project.servers.first() {
                            if body.command.is_some()
                                || body.port.is_some()
                                || body.server_name.is_some()
                            {
                                let _ = change_projects(ProjectChange::EditServer {
                                    project_id: project.id.clone(),
                                    server_id: first.id.clone(),
                                    name: body.server_name.map(|s| s.trim().to_string()),
                                    command: body.command.map(|s| s.trim().to_string()),
                                    port: body.port,
                                    ram_limit: None,
                                })?;
                            }
                        } else {
                            let srv = ServerConfig {
                                id: generate_id("srv"),
                                name: body
                                    .server_name
                                    .as_deref()
                                    .unwrap_or("dev")
                                    .trim()
                                    .to_string(),
                                command: body
                                    .command
                                    .as_deref()
                                    .unwrap_or(&stack.default_dev_cmd)
                                    .trim()
                                    .to_string(),
                                port: body.port.unwrap_or(default_port),
                                state: "stopped".into(),
                                env: HashMap::new(),
                                ram_limit: Some(500),
                            };
                            let _ = change_projects(ProjectChange::AddServer {
                                project_id: project.id.clone(),
                                server: srv,
                            })?;
                        }
                    }
                    (false, project.id)
                } else {
                    let project_id = generate_id("prj");
                    let folder_name = Path::new(&canonical)
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_else(|| "Projet".to_string());
                    let project = ProjectConfig {
                        id: project_id.clone(),
                        name: body
                            .name
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or(&folder_name)
                            .trim()
                            .to_string(),
                        root: canonical,
                        color: "#a855f7".into(),
                        framework: Some(stack.framework.clone()),
                        branch,
                        servers: vec![ServerConfig {
                            id: generate_id("srv"),
                            name: body
                                .server_name
                                .as_deref()
                                .unwrap_or("dev")
                                .trim()
                                .to_string(),
                            command: body
                                .command
                                .as_deref()
                                .filter(|s| !s.trim().is_empty())
                                .unwrap_or(&stack.default_dev_cmd)
                                .trim()
                                .to_string(),
                            port: body.port.unwrap_or(default_port),
                            state: "stopped".into(),
                            env: HashMap::new(),
                            ram_limit: Some(500),
                        }],
                    };
                    let _ = change_projects(ProjectChange::AddProject { project })?;
                    (true, project_id)
                };

                notify_catalog_changed(&app_clone);
                let live = serialize_projects_live(&app_clone, load_projects());
                let matched = live
                    .as_array()
                    .and_then(|arr| arr.iter().find(|p| p["id"] == project_id))
                    .cloned();
                Ok(json!({
                    "ok": true,
                    "mode": "live",
                    "created": created,
                    "detected": {
                        "framework": stack.framework,
                        "command": stack.default_dev_cmd,
                        "port": default_port,
                    },
                    "project": matched,
                }))
            })
            .await;

            match result {
                Ok(Ok(val)) => HttpResponse::ok(val),
                Ok(Err(err)) => HttpResponse::err(400, "Bad Request", "CONNECT_FAILED", err),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("POST", ["v1", "projects", raw_id, "servers"]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let project_id = percent_decode(raw_id);
            let body: AddServerBody = match parse_json_body(&req.body) {
                Ok(b) => b,
                Err(resp) => return resp,
            };
            let app_clone = app.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let server = ServerConfig {
                    id: generate_id("srv"),
                    name: body.name.trim().to_string(),
                    command: body.command.trim().to_string(),
                    port: body.port,
                    state: "stopped".into(),
                    env: HashMap::new(),
                    ram_limit: body.ram_limit.or(Some(500)),
                };
                let server_id = server.id.clone();
                let updated = change_projects(ProjectChange::AddServer {
                    project_id: project_id.clone(),
                    server,
                })
                .map_err(|e| (400u16, "ADD_SERVER_FAILED", e))?;
                notify_catalog_changed(&app_clone);
                let live = serialize_projects_live(&app_clone, updated);
                let created_server = live
                    .as_array()
                    .and_then(|arr| {
                        arr.iter().find_map(|p| {
                            p["servers"]
                                .as_array()
                                .and_then(|srvs| srvs.iter().find(|s| s["id"] == server_id))
                        })
                    })
                    .cloned();
                Ok(json!({ "ok": true, "mode": "live", "projectId": project_id, "server": created_server }))
            })
            .await;

            match result {
                Ok(Ok(val)) => HttpResponse::ok(val),
                Ok(Err((_, code, msg))) => HttpResponse::err(400, "Bad Request", code, msg),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("PATCH", ["v1", "servers", raw_id]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let server_id = percent_decode(raw_id);
            let body: UpdateServerBody = match parse_json_body(&req.body) {
                Ok(b) => b,
                Err(resp) => return resp,
            };
            let app_clone = app.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let projects = load_projects();
                let Some((project, _)) = find_server_in_projects(&projects, &server_id) else {
                    return Err((404u16, "NOT_FOUND", "Serveur introuvable dans Sprint.".to_string()));
                };
                let updated = change_projects(ProjectChange::EditServer {
                    project_id: project.id,
                    server_id: server_id.clone(),
                    name: body.name.map(|s| s.trim().to_string()),
                    command: body.command.map(|s| s.trim().to_string()),
                    port: body.port,
                    ram_limit: body.ram_limit,
                })
                .map_err(|e| (400u16, "UPDATE_FAILED", e))?;
                notify_catalog_changed(&app_clone);
                let live = serialize_projects_live(&app_clone, updated);
                let server = live
                    .as_array()
                    .and_then(|arr| {
                        arr.iter().find_map(|p| {
                            p["servers"]
                                .as_array()
                                .and_then(|srvs| srvs.iter().find(|s| s["id"] == server_id))
                        })
                    })
                    .cloned();
                Ok(json!({ "ok": true, "mode": "live", "server": server }))
            })
            .await;

            match result {
                Ok(Ok(val)) => HttpResponse::ok(val),
                Ok(Err((404, code, msg))) => HttpResponse::err(404, "Not Found", code, msg),
                Ok(Err((_, code, msg))) => HttpResponse::err(400, "Bad Request", code, msg),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("DELETE", ["v1", "projects", raw_id]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let project_id = percent_decode(raw_id);
            let app_clone = app.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let projects = load_projects();
                let Some(project) = projects.into_iter().find(|p| p.id == project_id) else {
                    return Err((404u16, "NOT_FOUND", "Projet introuvable.".to_string()));
                };
                let state = app_clone.state::<AppState>();
                for srv in &project.servers {
                    if state.process_manager.is_running(&srv.id) {
                        let _ = state.process_manager.stop_server(&app_clone, &srv.id);
                    }
                }
                change_projects(ProjectChange::RemoveProject {
                    project_id: project_id.clone(),
                })
                .map_err(|e| (400u16, "DELETE_FAILED", e))?;
                notify_catalog_changed(&app_clone);
                Ok(json!({ "ok": true, "mode": "live", "removedProjectId": project_id }))
            })
            .await;

            match result {
                Ok(Ok(val)) => HttpResponse::ok(val),
                Ok(Err((404, code, msg))) => HttpResponse::err(404, "Not Found", code, msg),
                Ok(Err((_, code, msg))) => HttpResponse::err(400, "Bad Request", code, msg),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("DELETE", ["v1", "servers", raw_id]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let server_id = percent_decode(raw_id);
            let app_clone = app.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let projects = load_projects();
                let Some((project, _)) = find_server_in_projects(&projects, &server_id) else {
                    return Err((404u16, "NOT_FOUND", "Serveur introuvable.".to_string()));
                };
                let state = app_clone.state::<AppState>();
                if state.process_manager.is_running(&server_id) {
                    let _ = state.process_manager.stop_server(&app_clone, &server_id);
                }
                change_projects(ProjectChange::RemoveServer {
                    project_id: project.id,
                    server_id: server_id.clone(),
                })
                .map_err(|e| (400u16, "DELETE_FAILED", e))?;
                notify_catalog_changed(&app_clone);
                Ok(json!({ "ok": true, "mode": "live", "removedServerId": server_id }))
            })
            .await;

            match result {
                Ok(Ok(val)) => HttpResponse::ok(val),
                Ok(Err((404, code, msg))) => HttpResponse::err(404, "Not Found", code, msg),
                Ok(Err((_, code, msg))) => HttpResponse::err(400, "Bad Request", code, msg),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("POST", ["v1", "servers", raw_id, "start"]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let server_id = percent_decode(raw_id);
            let body: StartBody = match parse_json_body(&req.body) {
                Ok(b) => b,
                Err(resp) => return resp,
            };
            let projects = tauri::async_runtime::spawn_blocking(load_projects)
                .await
                .unwrap_or_default();
            let Some((project, server)) = find_server_in_projects(&projects, &server_id) else {
                return HttpResponse::err(404, "Not Found", "NOT_FOUND", "Serveur introuvable.");
            };
            let state = app.state::<AppState>();
            let pid = match state.process_manager.start_server(
                app.clone(),
                server.id.clone(),
                project.root.clone(),
                server.command.clone(),
                server.env.clone(),
            ) {
                Ok(pid) => pid,
                Err(err) => return HttpResponse::err(409, "Conflict", "START_FAILED", err),
            };
            let port_ready = wait_for_port_ready(server.port, body.wait_for_port_ms.unwrap_or(0)).await;
            HttpResponse::ok(json!({
                "ok": true,
                "mode": "live",
                "serverId": server.id,
                "name": server.name,
                "pid": pid,
                "port": server.port,
                "portReady": port_ready,
            }))
        }

        ("POST", ["v1", "servers", raw_id, "stop"]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let server_id = percent_decode(raw_id);
            let app_clone = app.clone();
            let sid_clone = server_id.clone();
            let res = tauri::async_runtime::spawn_blocking(move || {
                let state = app_clone.state::<AppState>();
                state.process_manager.stop_server(&app_clone, &sid_clone)
            })
            .await;
            match res {
                Ok(Ok(())) => HttpResponse::ok(json!({
                    "ok": true,
                    "mode": "live",
                    "serverId": server_id,
                    "state": "stopped",
                })),
                Ok(Err(err)) => HttpResponse::err(409, "Conflict", "STOP_FAILED", err),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("POST", ["v1", "servers", raw_id, "restart"]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let server_id = percent_decode(raw_id);
            let body: StartBody = match parse_json_body(&req.body) {
                Ok(b) => b,
                Err(resp) => return resp,
            };
            let projects = tauri::async_runtime::spawn_blocking(load_projects)
                .await
                .unwrap_or_default();
            let Some((project, server)) = find_server_in_projects(&projects, &server_id) else {
                return HttpResponse::err(404, "Not Found", "NOT_FOUND", "Serveur introuvable.");
            };
            let was_running = app.state::<AppState>().process_manager.is_running(&server.id);
            if was_running {
                let app_clone = app.clone();
                let sid_clone = server.id.clone();
                let stop_res = tauri::async_runtime::spawn_blocking(move || {
                    app_clone
                        .state::<AppState>()
                        .process_manager
                        .stop_server(&app_clone, &sid_clone)
                })
                .await;
                if let Ok(Err(err)) = stop_res {
                    return HttpResponse::err(409, "Conflict", "STOP_FAILED", err);
                }
                tokio::time::sleep(Duration::from_millis(700)).await;
            }
            let pid = match app.state::<AppState>().process_manager.start_server(
                app.clone(),
                server.id.clone(),
                project.root.clone(),
                server.command.clone(),
                server.env.clone(),
            ) {
                Ok(pid) => pid,
                Err(err) => return HttpResponse::err(409, "Conflict", "START_FAILED", err),
            };
            let port_ready = wait_for_port_ready(server.port, body.wait_for_port_ms.unwrap_or(0)).await;
            HttpResponse::ok(json!({
                "ok": true,
                "mode": "live",
                "serverId": server.id,
                "pid": pid,
                "port": server.port,
                "portReady": port_ready,
            }))
        }

        ("GET", ["v1", "servers", raw_id, "logs"]) => {
            let server_id = percent_decode(raw_id);
            let limit = req
                .query
                .get("lines")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(100)
                .clamp(1, 500);
            let stream_filter = req.query.get("stream").map(String::as_str);
            let only_errors = req
                .query
                .get("onlyErrors")
                .is_some_and(|v| v == "true" || v == "1");
            let search = req.query.get("search").map(String::as_str);
            let since_seq = req.query.get("sinceSeq").and_then(|v| v.parse::<u64>().ok());
            let strip_ansi_output = req
                .query
                .get("stripAnsi")
                .is_none_or(|v| v != "false" && v != "0");

            let state = app.state::<AppState>();
            let mut result = state.process_manager.get_logs(
                &server_id,
                limit,
                stream_filter,
                only_errors,
                search,
                since_seq,
                strip_ansi_output,
            );
            // Plafond strict de 64 Ko pour ne jamais saturer le contexte d'un LLM.
            let mut byte_budget = MAX_LOGS_RESPONSE_BYTES;
            let mut kept = Vec::with_capacity(result.lines.len());
            for entry in result.lines.into_iter().rev() {
                let approx = entry.text.len() + 96;
                if approx > byte_budget && !kept.is_empty() {
                    result.truncated = true;
                    break;
                }
                byte_budget = byte_budget.saturating_sub(approx);
                kept.push(entry);
            }
            kept.reverse();

            HttpResponse::ok(json!({
                "ok": true,
                "mode": "live",
                "serverId": server_id,
                "running": state.process_manager.is_running(&server_id),
                "lines": kept,
                "totalBuffered": result.total_buffered,
                "nextSeq": result.next_seq,
                "truncated": result.truncated,
            }))
        }

        ("GET", ["v1", "ports"]) => {
            let result = tauri::async_runtime::spawn_blocking(move || {
                let ports = get_active_ports()?;
                let projects = load_projects();
                let enriched: Vec<Value> = ports
                    .into_iter()
                    .map(|entry| {
                        let matched = projects.iter().find_map(|prj| {
                            prj.servers
                                .iter()
                                .find(|srv| srv.port > 0 && srv.port == entry.port)
                                .map(|srv| {
                                    json!({
                                        "projectId": prj.id,
                                        "projectName": prj.name,
                                        "serverId": srv.id,
                                        "serverName": srv.name,
                                    })
                                })
                        });
                        json!({
                            "protocol": entry.protocol,
                            "localAddress": entry.local_address,
                            "port": entry.port,
                            "pid": entry.pid,
                            "processName": entry.process_name,
                            "cwd": entry.cwd,
                            "commandLine": entry.command_line,
                            "protected": entry.protected,
                            "sprintMatch": matched,
                        })
                    })
                    .collect();
                Ok::<_, String>(enriched)
            })
            .await;

            match result {
                Ok(Ok(ports)) => HttpResponse::ok(json!({ "ok": true, "mode": "live", "ports": ports })),
                Ok(Err(err)) => HttpResponse::err(500, "Internal Server Error", "PORTS_ERROR", err),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("POST", ["v1", "ports", "kill"]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let body: KillPortBody = match parse_json_body(&req.body) {
                Ok(b) => b,
                Err(resp) => return resp,
            };
            let result = tauri::async_runtime::spawn_blocking(move || {
                if body.pid <= 4 || body.pid == std::process::id() {
                    return Err((403u16, "PROTECTED", "Ce processus système ne peut pas être arrêté.".to_string()));
                }
                let entries = get_active_ports().map_err(|e| (500u16, "PORTS_ERROR", e))?;
                let Some(entry) = entries
                    .iter()
                    .find(|e| e.port == body.port && e.pid == body.pid)
                else {
                    return Err((
                        404u16,
                        "NOT_LISTENING",
                        format!("Aucun processus PID {} n'écoute actuellement sur le port {}.", body.pid, body.port),
                    ));
                };
                if entry.protected || is_protected_process(&entry.process_name) {
                    return Err((
                        403u16,
                        "PROTECTED",
                        format!("« {} » est un processus protégé.", entry.process_name),
                    ));
                }
                kill_pid(body.pid).map_err(|e| (500u16, "KILL_FAILED", e))?;
                Ok(json!({
                    "ok": true,
                    "mode": "live",
                    "port": body.port,
                    "pid": body.pid,
                    "processName": entry.process_name,
                }))
            })
            .await;

            match result {
                Ok(Ok(val)) => HttpResponse::ok(val),
                Ok(Err((403, code, msg))) => HttpResponse::err(403, "Forbidden", code, msg),
                Ok(Err((404, code, msg))) => HttpResponse::err(404, "Not Found", code, msg),
                Ok(Err((_, code, msg))) => HttpResponse::err(500, "Internal Server Error", code, msg),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("GET", ["v1", "projects", raw_id, "env-audit"]) => {
            let project_id = percent_decode(raw_id);
            let result = tauri::async_runtime::spawn_blocking(move || {
                let projects = load_projects();
                let Some(project) = projects.into_iter().find(|p| p.id == project_id) else {
                    return Err((404u16, "NOT_FOUND", "Projet introuvable.".to_string()));
                };
                let report = audit_env_files(Path::new(&project.root))
                    .map_err(|e| (400u16, "AUDIT_FAILED", e))?;
                Ok(json!({
                    "ok": true,
                    "mode": "live",
                    "projectId": project.id,
                    "projectName": project.name,
                    "audit": report,
                }))
            })
            .await;

            match result {
                Ok(Ok(val)) => HttpResponse::ok(val),
                Ok(Err((404, code, msg))) => HttpResponse::err(404, "Not Found", code, msg),
                Ok(Err((_, code, msg))) => HttpResponse::err(400, "Bad Request", code, msg),
                Err(e) => HttpResponse::err(500, "Internal Server Error", "INTERNAL", e.to_string()),
            }
        }

        ("GET", ["v1", "tunnels"]) => {
            HttpResponse::ok(json!({ "ok": true, "mode": "live", "tunnels": list_tunnels_cmd() }))
        }

        ("POST", ["v1", "tunnels", "start"]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let body: TunnelPortBody = match parse_json_body(&req.body) {
                Ok(b) => b,
                Err(resp) => return resp,
            };
            match start_localtunnel_cmd(body.port).await {
                Ok(url) => HttpResponse::ok(json!({ "ok": true, "mode": "live", "port": body.port, "url": url })),
                Err(err) => HttpResponse::err(400, "Bad Request", "TUNNEL_FAILED", err),
            }
        }

        ("POST", ["v1", "tunnels", "stop"]) => {
            if let Err(resp) = require_control() {
                return resp;
            }
            let body: TunnelPortBody = match parse_json_body(&req.body) {
                Ok(b) => b,
                Err(resp) => return resp,
            };
            match stop_localtunnel_cmd(body.port).await {
                Ok(()) => HttpResponse::ok(json!({ "ok": true, "mode": "live", "port": body.port, "stopped": true })),
                Err(err) => HttpResponse::err(400, "Bad Request", "TUNNEL_STOP_FAILED", err),
            }
        }

        _ => HttpResponse::err(404, "Not Found", "UNKNOWN_ROUTE", "Route MCP inconnue."),
    }
}

#[tauri::command]
pub fn get_mcp_status_cmd(state: State<'_, AppState>) -> McpStatusPayload {
    state.mcp_bridge.status()
}

#[tauri::command]
pub async fn test_mcp_server_cmd() -> Result<McpTestResult, String> {
    let server_path = crate::resolve_mcp_server_path()?;
    let started = Instant::now();

    let mut cmd = tokio::process::Command::new("node");
    cmd.arg(&server_path)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => {
            return Ok(McpTestResult {
                ok: false,
                tools_count: 0,
                mode: None,
                latency_ms: started.elapsed().as_millis() as u64,
                error: Some(format!("Impossible de lancer Node.js : {err}")),
            });
        }
    };

    let test_future = async {
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Entrée standard indisponible.".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Sortie standard indisponible.".to_string())?;

        let init = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"sprint-self-test","version":"1.0"}}}"#;
        let list = r#"{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}"#;
        let status = r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"sprint_status","arguments":{}}}"#;
        stdin
            .write_all(format!("{init}\n{list}\n{status}\n").as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        stdin.flush().await.map_err(|e| e.to_string())?;
        drop(stdin);

        let mut lines = BufReader::new(stdout).lines();
        let mut init_ok = false;
        let mut tools_count = 0usize;
        let mut mode: Option<String> = None;

        while let Some(line) = lines.next_line().await.map_err(|e| e.to_string())? {
            let Ok(msg) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if msg.get("id") == Some(&json!(1)) && msg.get("result").is_some() {
                init_ok = true;
            }
            if msg.get("id") == Some(&json!(2)) {
                tools_count = msg["result"]["tools"]
                    .as_array()
                    .map(|arr| arr.len())
                    .unwrap_or(0);
            }
            if msg.get("id") == Some(&json!(3)) {
                if let Some(text) = msg["result"]["content"][0]["text"].as_str() {
                    if let Ok(parsed) = serde_json::from_str::<Value>(text) {
                        mode = parsed["mode"].as_str().map(String::from);
                    }
                }
                break;
            }
        }

        if !init_ok || tools_count == 0 {
            return Err("Réponse MCP invalide ou liste d'outils vide.".to_string());
        }
        Ok((tools_count, mode))
    };

    let outcome = tokio::time::timeout(Duration::from_secs(5), test_future).await;
    let _ = child.kill().await;
    let latency_ms = started.elapsed().as_millis() as u64;

    match outcome {
        Ok(Ok((tools_count, mode))) => Ok(McpTestResult {
            ok: true,
            tools_count,
            mode,
            latency_ms,
            error: None,
        }),
        Ok(Err(error)) => Ok(McpTestResult {
            ok: false,
            tools_count: 0,
            mode: None,
            latency_ms,
            error: Some(error),
        }),
        Err(_) => Ok(McpTestResult {
            ok: false,
            tools_count: 0,
            mode: None,
            latency_ms,
            error: Some("Le serveur MCP n'a pas répondu dans les 5 secondes.".to_string()),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_64_char_unique_hex_tokens() {
        let a = generate_token().unwrap();
        let b = generate_token().unwrap();
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn security_gate_rejects_origin_bad_host_and_bad_token() {
        let token = "secret-token-123";
        let mut headers = HashMap::from([
            ("host".to_string(), "127.0.0.1:4242".to_string()),
            ("authorization".to_string(), format!("Bearer {token}")),
        ]);
        assert!(validate_request_security(&headers, 4242, token).is_ok());

        headers.insert("origin".to_string(), "https://evil.example".to_string());
        assert_eq!(
            validate_request_security(&headers, 4242, token)
                .unwrap_err()
                .status,
            403
        );
        headers.remove("origin");

        headers.insert("host".to_string(), "evil.example:4242".to_string());
        assert_eq!(
            validate_request_security(&headers, 4242, token)
                .unwrap_err()
                .status,
            403
        );

        headers.insert("host".to_string(), "localhost:4242".to_string());
        headers.insert("authorization".to_string(), "Bearer wrong".to_string());
        assert_eq!(
            validate_request_security(&headers, 4242, token)
                .unwrap_err()
                .status,
            401
        );
    }

    #[test]
    fn bridge_file_removal_respects_owner_pid() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("bridge.json");
        let desc = BridgeDescriptor {
            version: 2,
            pid: 999_999,
            port: 12345,
            token: "abc".into(),
            started_at: 1,
        };
        std::fs::write(&file, serde_json::to_string(&desc).unwrap()).unwrap();
        remove_bridge_file_if_owned(&file, 111_111);
        assert!(file.exists(), "ne doit pas supprimer un bridge d'un autre PID");
        remove_bridge_file_if_owned(&file, 999_999);
        assert!(!file.exists(), "doit supprimer le bridge du même PID");
    }

    #[test]
    fn parses_query_parameters_and_percent_encoding() {
        let (path, query) = split_path_query("/v1/servers/srv_1/logs?lines=50&search=hello%20world&onlyErrors=true");
        assert_eq!(path, "/v1/servers/srv_1/logs");
        assert_eq!(query.get("lines").map(String::as_str), Some("50"));
        assert_eq!(query.get("search").map(String::as_str), Some("hello world"));
        assert_eq!(query.get("onlyErrors").map(String::as_str), Some("true"));
    }
}
