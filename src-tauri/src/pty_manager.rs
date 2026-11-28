use parking_lot::Mutex;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
pub struct ShellProfile {
    pub id: String,
    pub label: String,
    pub executable: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PtyOutputPayload {
    pub session_id: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PtyExitPayload {
    pub session_id: String,
    pub exit_code: Option<u32>,
}

struct PtySession {
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    killer: Mutex<Option<Box<dyn ChildKiller + Send + Sync>>>,
}

pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, Arc<PtySession>>>>,
}

fn find_in_path(binary: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&paths) {
        let candidate = dir.join(binary);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn resolve_pwsh_executable() -> Option<String> {
    if let Some(found) = find_in_path("pwsh.exe") {
        return Some(found.to_string_lossy().into_owned());
    }
    let standard = Path::new(r"C:\Program Files\PowerShell\7\pwsh.exe");
    if standard.is_file() {
        return Some(standard.to_string_lossy().into_owned());
    }
    None
}

fn resolve_git_bash_executable() -> Option<String> {
    let candidates = [
        r"C:\Program Files\Git\bin\bash.exe",
        r"C:\Program Files (x86)\Git\bin\bash.exe",
    ];
    for path in candidates {
        if Path::new(path).is_file() {
            return Some(path.to_string());
        }
    }
    None
}

pub fn list_available_shells() -> Vec<ShellProfile> {
    let mut shells = Vec::new();
    if let Some(pwsh) = resolve_pwsh_executable() {
        shells.push(ShellProfile {
            id: "pwsh".into(),
            label: "PowerShell 7".into(),
            executable: pwsh,
        });
    }
    shells.push(ShellProfile {
        id: "powershell".into(),
        label: "Windows PowerShell".into(),
        executable: "powershell.exe".into(),
    });
    shells.push(ShellProfile {
        id: "cmd".into(),
        label: "Invite de commandes (CMD)".into(),
        executable: "cmd.exe".into(),
    });
    if let Some(bash) = resolve_git_bash_executable() {
        shells.push(ShellProfile {
            id: "git-bash".into(),
            label: "Git Bash".into(),
            executable: bash,
        });
    }
    shells
}

fn build_shell_command(shell_id: &str, cwd: Option<&str>) -> CommandBuilder {
    let resolved_cwd = cwd
        .map(PathBuf::from)
        .filter(|path| path.is_dir())
        .or_else(dirs_next::home_dir)
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));

    let mut cmd = match shell_id {
        "pwsh" => {
            let exe = resolve_pwsh_executable().unwrap_or_else(|| "powershell.exe".into());
            let mut builder = CommandBuilder::new(exe);
            builder.arg("-NoLogo");
            builder
        }
        "cmd" => CommandBuilder::new("cmd.exe"),
        "git-bash" => {
            let exe = resolve_git_bash_executable().unwrap_or_else(|| "powershell.exe".into());
            let mut builder = CommandBuilder::new(&exe);
            if exe.to_lowercase().ends_with("bash.exe") {
                builder.args(["--login", "-i"]);
            } else {
                builder.arg("-NoLogo");
            }
            builder
        }
        _ => {
            let mut builder = CommandBuilder::new("powershell.exe");
            builder.arg("-NoLogo");
            builder
        }
    };

    cmd.cwd(resolved_cwd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "Sprint");
    cmd
}

/// Décode un flux d'octets UTF-8 en conservant un éventuel caractère multi-octets coupé entre deux lectures.
fn decode_utf8_streaming(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut out = String::new();

    loop {
        match std::str::from_utf8(pending) {
            Ok(valid) => {
                out.push_str(valid);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if valid_up_to > 0 {
                    out.push_str(&String::from_utf8_lossy(&pending[..valid_up_to]));
                    pending.drain(..valid_up_to);
                }
                match err.error_len() {
                    Some(invalid_len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..invalid_len);
                    }
                    None => {
                        // Séquence UTF-8 incomplète en fin de bloc : on la garde pour la prochaine lecture.
                        break;
                    }
                }
            }
        }
    }

    out
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn spawn_session(
        &self,
        app: AppHandle,
        session_id: String,
        shell_id: String,
        cwd: Option<String>,
        cols: u16,
        rows: u16,
    ) -> Result<Option<u32>, String> {
        self.kill_session(&session_id);

        let pty_system = native_pty_system();
        let size = PtySize {
            rows: rows.max(4),
            cols: cols.max(10),
            pixel_width: 0,
            pixel_height: 0,
        };
        let pair = pty_system
            .openpty(size)
            .map_err(|e| format!("Impossible d'ouvrir le pseudo-terminal Windows : {e}"))?;

        let cmd = build_shell_command(&shell_id, cwd.as_deref());
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Impossible de lancer le shell ({shell_id}) : {e}"))?;
        drop(pair.slave);

        let pid = child.process_id();
        let killer = child.clone_killer();
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Lecture du terminal impossible : {e}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Écriture dans le terminal impossible : {e}"))?;

        let session = Arc::new(PtySession {
            writer: Mutex::new(writer),
            master: Mutex::new(pair.master),
            killer: Mutex::new(Some(killer)),
        });

        self.sessions.lock().insert(session_id.clone(), session.clone());

        let sessions_ref = self.sessions.clone();
        let sid_reader = session_id.clone();
        let app_reader = app.clone();

        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut pending = Vec::with_capacity(8);

            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let text = decode_utf8_streaming(&mut pending, &buf[..n]);
                        if !text.is_empty() {
                            let _ = app_reader.emit(
                                "pty-output",
                                PtyOutputPayload {
                                    session_id: sid_reader.clone(),
                                    data: text,
                                },
                            );
                        }
                    }
                    Err(_) => break,
                }
            }

            if !pending.is_empty() {
                let tail = String::from_utf8_lossy(&pending).into_owned();
                if !tail.is_empty() {
                    let _ = app_reader.emit(
                        "pty-output",
                        PtyOutputPayload {
                            session_id: sid_reader.clone(),
                            data: tail,
                        },
                    );
                }
            }

            let exit_code = child.wait().ok().map(|status| status.exit_code());
            let mut guard = sessions_ref.lock();
            if let Some(current) = guard.get(&sid_reader) {
                if Arc::ptr_eq(current, &session) {
                    guard.remove(&sid_reader);
                }
            }
            drop(guard);

            let _ = app_reader.emit(
                "pty-exit",
                PtyExitPayload {
                    session_id: sid_reader,
                    exit_code,
                },
            );
        });

        Ok(pid)
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), String> {
        let session = {
            let guard = self.sessions.lock();
            guard.get(session_id).cloned()
        }
        .ok_or_else(|| "Session terminal introuvable ou arrêtée.".to_string())?;

        let mut writer = session.writer.lock();
        writer
            .write_all(data.as_bytes())
            .and_then(|_| writer.flush())
            .map_err(|e| format!("Erreur d'écriture dans le terminal : {e}"))
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let session = {
            let guard = self.sessions.lock();
            guard.get(session_id).cloned()
        };
        let Some(session) = session else {
            return Ok(());
        };
        let master = session.master.lock();
        master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Redimensionnement terminal impossible : {e}"))
    }

    pub fn kill_session(&self, session_id: &str) {
        let session = {
            let mut guard = self.sessions.lock();
            guard.remove(session_id)
        };
        if let Some(session) = session {
            if let Some(mut killer) = session.killer.lock().take() {
                let _ = killer.kill();
            }
        }
    }

    pub fn kill_all(&self) {
        let all: Vec<Arc<PtySession>> = {
            let mut guard = self.sessions.lock();
            guard.drain().map(|(_, session)| session).collect()
        };
        for session in all {
            if let Some(mut killer) = session.killer.lock().take() {
                let _ = killer.kill();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn windows_conpty_executes_command_and_resizes() {
        let shells = list_available_shells();
        assert!(
            shells.iter().any(|shell| shell.id == "cmd"),
            "cmd.exe doit être détecté sur Windows"
        );

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("openpty");

        let mut cmd = build_shell_command("cmd", None);
        cmd.arg("/Q");
        let mut child = pair.slave.spawn_command(cmd).expect("spawn cmd");
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().expect("reader");
        let mut writer = pair.master.take_writer().expect("writer");
        let mut killer = child.clone_killer();

        writer
            .write_all(b"echo SPRINT_CONPTY_OK\r\nexit\r\n")
            .expect("write");
        writer.flush().expect("flush");
        pair.master
            .resize(PtySize {
                rows: 32,
                cols: 120,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("resize");

        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let mut pending = Vec::new();
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let text = decode_utf8_streaming(&mut pending, &buf[..n]);
                if !text.is_empty() {
                    let _ = tx.send(text);
                }
            }
        });

        let deadline = Instant::now() + Duration::from_secs(10);
        let mut collected = String::new();
        let mut answered_dsr = false;
        while Instant::now() < deadline {
            match rx.recv_timeout(Duration::from_millis(250)) {
                Ok(chunk) => {
                    collected.push_str(&chunk);
                    if !answered_dsr && collected.contains("\x1b[6n") {
                        answered_dsr = true;
                        let _ = writer.write_all(b"\x1b[1;1R");
                        let _ = writer.flush();
                    }
                    if collected.contains("SPRINT_CONPTY_OK") {
                        break;
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        assert!(collected.contains("SPRINT_CONPTY_OK"), "sortie ConPTY: {collected:?}");

        let _ = killer.kill();
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline {
            if child.try_wait().ok().flatten().is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}
