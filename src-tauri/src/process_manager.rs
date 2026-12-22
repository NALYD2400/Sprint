use parking_lot::Mutex;
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::os::windows::process::CommandExt;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::io::BufReader;
use tokio::process::Child;

use crate::server_job::ServerJob;
use crate::CREATE_NO_WINDOW;

const MAX_BUFFERED_LINES_PER_SERVER: usize = 1000;
const MAX_LINE_BYTES: usize = 4096;

#[derive(Debug, Clone, Serialize)]
pub struct LogPayload {
    pub server_id: String,
    pub line: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StatusPayload {
    pub server_id: String,
    pub state: String,
    pub pid: Option<u32>,
    pub intentional: bool,
    pub exit_code: Option<i32>,
    pub exit_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BufferedLogLine {
    pub seq: u64,
    pub ts_ms: u64,
    pub stream: String,
    pub text: String,
    #[serde(skip_serializing)]
    pub raw: String,
    pub is_error: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerRuntimeState {
    pub pid: Option<u32>,
    pub started_at_ms: Option<u64>,
    pub last_exit_code: Option<i32>,
    pub last_exit_error: Option<String>,
    pub last_intentional: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogQueryResult {
    pub lines: Vec<BufferedLogLine>,
    pub total_buffered: usize,
    pub next_seq: u64,
    pub truncated: bool,
}

pub struct ProcessManager {
    processes: Arc<Mutex<HashMap<String, u32>>>,
    logs: Arc<Mutex<HashMap<String, VecDeque<BufferedLogLine>>>>,
    runtime: Arc<Mutex<HashMap<String, ServerRuntimeState>>>,
    next_seq: Arc<AtomicU64>,
    /// `None` si Windows a refusé de créer le groupe : les serveurs marchent alors sans ce filet.
    job: Option<ServerJob>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn truncate_utf8(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    let mut out = input[..end].to_string();
    out.push('…');
    out
}

/// Supprime les séquences ANSI (CSI, OSC et échappements courts) sans dépendance externe.
pub(crate) fn strip_ansi(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == 0x1B {
            i += 1;
            if i >= bytes.len() {
                break;
            }
            match bytes[i] {
                b'[' => {
                    i += 1;
                    while i < bytes.len() && !(0x40..=0x7E).contains(&bytes[i]) {
                        i += 1;
                    }
                    if i < bytes.len() {
                        i += 1;
                    }
                }
                b']' => {
                    i += 1;
                    while i < bytes.len() {
                        if bytes[i] == 0x07 {
                            i += 1;
                            break;
                        }
                        if bytes[i] == 0x1B && i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
                            i += 2;
                            break;
                        }
                        i += 1;
                    }
                }
                0x40..=0x5F => {
                    i += 1;
                }
                _ => {}
            }
            continue;
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

const ERROR_KEYWORDS: &[&str] = &[
    "error", "failed", "uncaught", "exception", "panic", "eaddrinuse", "fatal",
];

/// Découpe une ligne en mots sans ponctuation finale ; `:` et `=` sont conservés comme mots séparés.
fn log_words(line: &str) -> Vec<&str> {
    let mut words = Vec::new();
    let mut start = None;
    for (index, ch) in line.char_indices() {
        let is_assignment = matches!(ch, ':' | '=');
        let is_separator = is_assignment
            || ch.is_whitespace()
            || matches!(
                ch,
                '"' | '\'' | '`' | '(' | ')' | '[' | ']' | '{' | '}' | '<' | '>' | ',' | ';' | '|'
            );
        if !is_separator {
            start.get_or_insert(index);
            continue;
        }
        if let Some(from) = start.take() {
            words.push(line[from..index].trim_end_matches(['.', '!', '?']));
        }
        if is_assignment {
            words.push(&line[index..index + 1]);
        }
    }
    if let Some(from) = start {
        words.push(line[from..].trim_end_matches(['.', '!', '?']));
    }
    words
}

/// Ignore les bilans à zéro (« 0 errors », « failed: 0 ») et les mots contenus dans un chemin ou une URL.
/// Même règle que `isErrorLine` (src/lib/logSeverity.js).
fn is_error_text(clean: &str) -> bool {
    let has_keyword = |text: &str| ERROR_KEYWORDS.iter().any(|keyword| text.contains(keyword));
    let lower = clean.to_ascii_lowercase();
    if !has_keyword(&lower) {
        return false;
    }

    let words = log_words(&lower);
    words.iter().enumerate().any(|(index, word)| {
        if word.contains(['/', '\\']) || !has_keyword(word) {
            return false;
        }
        let previous = index.checked_sub(1).map(|at| words[at]);
        let zero_before = matches!(
            *word,
            "error" | "errors" | "failed" | "exception" | "exceptions"
        ) && matches!(previous, Some("0" | "no" | "zero"));
        let zero_after = matches!(*word, "errors" | "failed" | "exceptions")
            && matches!(words.get(index + 1), Some(&(":" | "=")))
            && words.get(index + 2) == Some(&"0");
        !zero_before && !zero_after
    })
}

/// Lance la commande telle que l'utilisateur l'a saisie. `arg` échapperait ses guillemets, que cmd.exe
/// ne sait pas relire ; avec `/S`, cmd retire seulement la paire extérieure ajoutée ici.
fn shell_command(command: &str) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new("cmd.exe");
    cmd.args(["/S", "/C"]).raw_arg(format!("\"{command}\""));
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn push_log_entry(
    logs: &Arc<Mutex<HashMap<String, VecDeque<BufferedLogLine>>>>,
    next_seq: &Arc<AtomicU64>,
    server_id: &str,
    stream: &str,
    raw_line: &str,
) {
    let raw = truncate_utf8(raw_line, MAX_LINE_BYTES);
    let clean = strip_ansi(&raw);
    let is_error = is_error_text(&clean);
    let seq = next_seq.fetch_add(1, Ordering::Relaxed) + 1;
    let entry = BufferedLogLine {
        seq,
        ts_ms: now_ms(),
        stream: stream.to_string(),
        text: clean,
        raw,
        is_error,
    };
    let mut map = logs.lock();
    let queue = map.entry(server_id.to_string()).or_default();
    if queue.len() >= MAX_BUFFERED_LINES_PER_SERVER {
        queue.pop_front();
    }
    queue.push_back(entry);
}

fn remove_owned_process(processes: &mut HashMap<String, u32>, server_id: &str, pid: u32) -> bool {
    if processes.get(server_id) != Some(&pid) {
        return false;
    }
    processes.remove(server_id);
    true
}

/// Lit les lignes d'un flux de sortie en tolérant l'encodage non-UTF-8
/// (cp850/cp1252 courant sur Windows FR). `read_until` + `from_utf8_lossy`
/// remplacent `lines()` qui abandonne silencieusement sur des octets invalides.
async fn stream_output<R: tokio::io::AsyncBufRead + Unpin, F: Fn(String)>(
    mut reader: R,
    emit_line: F,
) {
    use tokio::io::AsyncBufReadExt;

    let mut buf = Vec::with_capacity(512);
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf).await {
            Ok(0) => break,
            Ok(_) => {
                let line = String::from_utf8_lossy(&buf);
                let line = line.trim_end_matches(['\n', '\r']);
                if !line.is_empty() {
                    emit_line(line.to_string());
                }
            }
            Err(_) => break,
        }
    }
}

impl ProcessManager {
    pub fn new() -> Self {
        Self {
            processes: Arc::new(Mutex::new(HashMap::new())),
            logs: Arc::new(Mutex::new(HashMap::new())),
            runtime: Arc::new(Mutex::new(HashMap::new())),
            next_seq: Arc::new(AtomicU64::new(0)),
            job: ServerJob::new()
                .inspect_err(|e| eprintln!("[Sprint] Groupe de serveurs indisponible : {e}"))
                .ok(),
        }
    }

    pub fn start_server(
        &self,
        app: AppHandle,
        server_id: String,
        cwd: String,
        command: String,
        env: HashMap<String, String>,
    ) -> Result<u32, String> {
        let mut processes = self.processes.lock();

        if processes.contains_key(&server_id) {
            return Err("Ce serveur est déjà en cours d'exécution.".to_string());
        }

        let mut cmd = shell_command(&command);
        cmd.current_dir(&cwd);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());

        for (k, v) in env {
            cmd.env(k, v);
        }

        let mut child: Child = cmd
            .spawn()
            .map_err(|e| format!("Impossible de lancer le processus: {}", e))?;

        // Juste après le lancement, avant que cmd.exe ait le temps de créer ses sous-processus.
        if let (Some(job), Some(handle)) = (&self.job, child.raw_handle()) {
            if let Err(e) = job.adopt(handle) {
                eprintln!("[Sprint] Serveur {server_id} hors du groupe : {e}");
            }
        }

        let pid = child.id().ok_or("Impossible d'obtenir le PID")?;
        processes.insert(server_id.clone(), pid);
        self.runtime.lock().insert(
            server_id.clone(),
            ServerRuntimeState {
                pid: Some(pid),
                started_at_ms: Some(now_ms()),
                last_exit_code: None,
                last_exit_error: None,
                last_intentional: false,
            },
        );

        let app_handle = app.clone();
        let s_id = server_id.clone();

        // Emit running status
        let _ = app.emit(
            "server-status-changed",
            StatusPayload {
                server_id: s_id.clone(),
                state: "running".to_string(),
                pid: Some(pid),
                intentional: false,
                exit_code: None,
                exit_error: None,
            },
        );

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        // Stream stdout
        if let Some(stdout) = stdout {
            let app_out = app_handle.clone();
            let s_out = s_id.clone();
            let logs_out = Arc::clone(&self.logs);
            let seq_out = Arc::clone(&self.next_seq);
            tauri::async_runtime::spawn(async move {
                let reader = BufReader::new(stdout);
                stream_output(reader, move |line| {
                    push_log_entry(&logs_out, &seq_out, &s_out, "stdout", &line);
                    let _ = app_out.emit(
                        "server-log-line",
                        LogPayload {
                            server_id: s_out.clone(),
                            line,
                        },
                    );
                })
                .await;
            });
        }

        // Stream stderr
        if let Some(stderr) = stderr {
            let app_err = app_handle.clone();
            let s_err = s_id.clone();
            let logs_err = Arc::clone(&self.logs);
            let seq_err = Arc::clone(&self.next_seq);
            tauri::async_runtime::spawn(async move {
                let reader = BufReader::new(stderr);
                stream_output(reader, move |line| {
                    push_log_entry(&logs_err, &seq_err, &s_err, "stderr", &line);
                    let _ = app_err.emit(
                        "server-log-line",
                        LogPayload {
                            server_id: s_err.clone(),
                            line,
                        },
                    );
                })
                .await;
            });
        }

        // Monitor child exit
        let processes_ref = self.processes.clone();
        let runtime_ref = self.runtime.clone();
        let app_exit = app_handle.clone();
        let s_exit = s_id.clone();
        tauri::async_runtime::spawn(async move {
            let exit = child.wait().await;
            let exit_code = exit.as_ref().ok().and_then(|status| status.code());
            let exit_error = exit.err().map(|error| error.to_string());
            let owns_process = {
                let mut map = processes_ref.lock();
                // A stopped process can exit after a replacement has already started.
                remove_owned_process(&mut map, &s_exit, pid)
            };
            if !owns_process {
                return;
            }
            {
                let mut rt = runtime_ref.lock();
                let entry = rt.entry(s_exit.clone()).or_default();
                entry.pid = None;
                entry.started_at_ms = None;
                entry.last_exit_code = exit_code;
                entry.last_exit_error = exit_error.clone();
                entry.last_intentional = false;
            }
            let _ = app_exit.emit(
                "server-status-changed",
                StatusPayload {
                    server_id: s_exit,
                    state: "stopped".to_string(),
                    pid: None,
                    // Seul stop_server marque un arrêt demandé. Un code 0 reste inattendu.
                    intentional: false,
                    exit_code,
                    exit_error,
                },
            );
        });

        Ok(pid)
    }

    pub fn stop_server(&self, app: &AppHandle, server_id: &str) -> Result<(), String> {
        let pid_opt = self.processes.lock().get(server_id).copied();

        if let Some(pid) = pid_opt {
            let mut kill_cmd = std::process::Command::new("taskkill");
            kill_cmd
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .creation_flags(CREATE_NO_WINDOW);
            let output = kill_cmd
                .output()
                .map_err(|e| format!("Erreur d'exécution de taskkill: {}", e))?;

            let removed = {
                let mut processes = self.processes.lock();
                if output.status.success() {
                    remove_owned_process(&mut processes, server_id, pid)
                } else if processes.get(server_id) != Some(&pid) {
                    // Le processus s'est déjà arrêté juste avant la fin de taskkill.
                    return Ok(());
                } else {
                    return Err(format!(
                        "Échec de l'arrêt du processus {}: {}",
                        pid,
                        String::from_utf8_lossy(&output.stderr).trim()
                    ));
                }
            };

            if removed {
                {
                    let mut rt = self.runtime.lock();
                    let entry = rt.entry(server_id.to_string()).or_default();
                    entry.pid = None;
                    entry.started_at_ms = None;
                    entry.last_exit_code = None;
                    entry.last_exit_error = None;
                    entry.last_intentional = true;
                }
                let _ = app.emit(
                    "server-status-changed",
                    StatusPayload {
                        server_id: server_id.to_string(),
                        state: "stopped".to_string(),
                        pid: None,
                        intentional: true,
                        exit_code: None,
                        exit_error: None,
                    },
                );
            }
            Ok(())
        } else {
            Err("Ce serveur n'est pas en cours d'exécution.".to_string())
        }
    }

    pub fn stop_all_servers(&self) {
        let pids: Vec<u32> = {
            let mut processes = self.processes.lock();
            processes.drain().map(|(_id, pid)| pid).collect()
        };
        {
            let mut rt = self.runtime.lock();
            for state in rt.values_mut() {
                state.pid = None;
                state.started_at_ms = None;
                state.last_intentional = true;
            }
        }
        for pid in pids {
            let mut kill_cmd = std::process::Command::new("taskkill");
            kill_cmd
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .creation_flags(CREATE_NO_WINDOW);
            let _ = kill_cmd.output();
        }
        if let Some(job) = &self.job {
            if let Err(e) = job.release() {
                eprintln!("[Sprint] Groupe de serveurs non libéré : {e}");
            }
        }
    }

    pub fn is_running(&self, server_id: &str) -> bool {
        let processes = self.processes.lock();
        processes.contains_key(server_id)
    }

    pub fn get_active_pids(&self) -> HashMap<String, u32> {
        let processes = self.processes.lock();
        processes.clone()
    }

    pub fn get_runtime_snapshot(&self) -> HashMap<String, ServerRuntimeState> {
        self.runtime.lock().clone()
    }

    #[allow(clippy::too_many_arguments)]
    pub fn get_logs(
        &self,
        server_id: &str,
        limit: usize,
        stream_filter: Option<&str>,
        only_errors: bool,
        search: Option<&str>,
        since_seq: Option<u64>,
        strip_ansi_output: bool,
    ) -> LogQueryResult {
        let capped_limit = limit.clamp(1, 500);
        let query = search
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(str::to_ascii_lowercase);
        let map = self.logs.lock();
        let Some(queue) = map.get(server_id) else {
            return LogQueryResult {
                lines: Vec::new(),
                total_buffered: 0,
                next_seq: self.next_seq.load(Ordering::Relaxed),
                truncated: false,
            };
        };

        let total_buffered = queue.len();
        let mut matched: Vec<BufferedLogLine> = queue
            .iter()
            .filter(|entry| {
                if let Some(min_seq) = since_seq {
                    if entry.seq <= min_seq {
                        return false;
                    }
                }
                if let Some(stream) = stream_filter {
                    if stream != "all" && entry.stream != stream {
                        return false;
                    }
                }
                if only_errors && !entry.is_error {
                    return false;
                }
                if let Some(needle) = &query {
                    if !entry.text.to_ascii_lowercase().contains(needle) {
                        return false;
                    }
                }
                true
            })
            .cloned()
            .collect();

        let truncated = matched.len() > capped_limit;
        if truncated {
            let drain_count = matched.len() - capped_limit;
            matched.drain(0..drain_count);
        }

        if !strip_ansi_output {
            for entry in &mut matched {
                entry.text = entry.raw.clone();
            }
        }

        let next_seq = queue
            .back()
            .map(|e| e.seq)
            .unwrap_or_else(|| self.next_seq.load(Ordering::Relaxed));

        LogQueryResult {
            lines: matched,
            total_buffered,
            next_seq,
            truncated,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn late_exit_does_not_remove_a_replacement_process() {
        let mut running = HashMap::from([("server".to_string(), 222)]);
        assert!(!remove_owned_process(&mut running, "server", 111));
        assert_eq!(running["server"], 222);
        assert!(remove_owned_process(&mut running, "server", 222));
        assert!(running.is_empty());
        assert!(!remove_owned_process(&mut running, "server", 222));
    }

    #[test]
    fn commands_keep_their_quotes_and_operators() {
        let dir = tempfile::Builder::new()
            .prefix("sprint avec espaces ")
            .tempdir()
            .unwrap();
        let script = dir.path().join("mon outil.cmd");
        std::fs::write(&script, "@echo recu %1 %2\r\n").unwrap();
        let script = script.display();

        for (command, expected) in [
            (format!("\"{script}\" --port 3000"), "recu --port 3000"),
            (format!("\"{script}\" \"deux mots\" fin"), "recu \"deux mots\" fin"),
            ("echo un&& echo deux".to_string(), "un\r\ndeux"),
            ("echo simple".to_string(), "simple"),
        ] {
            let output = tauri::async_runtime::block_on(shell_command(&command).output()).unwrap();
            assert!(output.status.success(), "{command}");
            assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), expected, "{command}");
        }
    }

    #[test]
    fn error_detection_matches_the_shared_cases() {
        let cases: HashMap<String, Vec<String>> =
            serde_json::from_str(include_str!("../../scripts/fixtures/log-severity.json")).unwrap();
        for line in &cases["errors"] {
            assert!(is_error_text(line), "{line}");
        }
        for line in &cases["others"] {
            assert!(!is_error_text(line), "{line}");
        }
    }

    #[test]
    fn strips_ansi_csi_and_osc_sequences() {
        assert_eq!(strip_ansi("\x1b[32mVITE\x1b[0m ready in 120 ms"), "VITE ready in 120 ms");
        assert_eq!(strip_ansi("\x1b]0;Window Title\x07Error: boom"), "Error: boom");
    }

    #[test]
    fn log_ring_buffer_filters_and_evicts_oldest_lines() {
        let pm = ProcessManager::new();
        for i in 0..1050 {
            let msg = if i == 1040 {
                format!("\x1b[31mError: crash #{i}\x1b[0m")
            } else {
                format!("info line #{i}")
            };
            let stream = if i == 1040 { "stderr" } else { "stdout" };
            push_log_entry(&pm.logs, &pm.next_seq, "srv1", stream, &msg);
        }

        let all = pm.get_logs("srv1", 500, None, false, None, None, true);
        assert_eq!(all.total_buffered, MAX_BUFFERED_LINES_PER_SERVER);
        assert_eq!(all.lines.len(), 500);
        assert!(all.truncated);

        let errors = pm.get_logs("srv1", 50, None, true, None, None, true);
        assert_eq!(errors.lines.len(), 1);
        assert_eq!(errors.lines[0].text, "Error: crash #1040");
        assert!(errors.lines[0].is_error);

        let raw_errors = pm.get_logs("srv1", 50, Some("stderr"), false, Some("crash"), None, false);
        assert_eq!(raw_errors.lines.len(), 1);
        assert!(raw_errors.lines[0].text.contains("\x1b[31m"));

        let after = pm.get_logs("srv1", 50, None, false, None, Some(errors.lines[0].seq), true);
        assert_eq!(after.lines.len(), 9);
    }
}
