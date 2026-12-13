//! Lecture, écriture et audit sans secrets des fichiers `.env` d'un projet.

use crate::config_store;
use serde::Serialize;
use std::collections::{BTreeSet, HashSet};
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvFileAudit {
    pub file: String,
    pub keys: Vec<String>,
    pub empty_keys: Vec<String>,
    pub duplicate_keys: Vec<String>,
    pub key_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvAuditReport {
    pub files: Vec<EnvFileAudit>,
    pub example_file: Option<String>,
    pub missing_from_env: Vec<String>,
}

/// Analyse les clés d'un fichier `.env` sans jamais extraire ni retourner aucune valeur.
fn parse_env_keys(content: &str) -> (Vec<String>, Vec<String>, Vec<String>) {
    let mut seen = HashSet::new();
    let mut keys = Vec::new();
    let mut empty_keys = Vec::new();
    let mut duplicate_keys = BTreeSet::new();

    for raw_line in content.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let line = trimmed
            .strip_prefix("export ")
            .map(str::trim_start)
            .unwrap_or(trimmed);
        let Some((left, right)) = line.split_once('=') else {
            continue;
        };
        let key = left.trim();
        if key.is_empty()
            || !key
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '.' || ch == '-')
        {
            continue;
        }
        if !seen.insert(key.to_string()) {
            duplicate_keys.insert(key.to_string());
        } else {
            keys.push(key.to_string());
        }
        let val = right.trim();
        let unquoted = val
            .strip_prefix('"')
            .and_then(|s| s.strip_suffix('"'))
            .or_else(|| val.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
            .unwrap_or(val);
        if unquoted.trim().is_empty() {
            empty_keys.push(key.to_string());
        }
    }

    (keys, empty_keys, duplicate_keys.into_iter().collect())
}

pub(crate) fn audit_env_files(project_root: &Path) -> Result<EnvAuditReport, String> {
    if !project_root.is_dir() {
        return Err("Le dossier du projet est introuvable.".to_string());
    }
    let mut files = Vec::new();
    let mut entries = std::fs::read_dir(project_root)
        .map_err(|e| format!("Impossible de lire le dossier : {e}"))?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            if (name == ".env" || name.starts_with(".env.")) && entry.path().is_file() {
                Some(name)
            } else {
                None
            }
        })
        .collect::<Vec<_>>();
    entries.sort();

    for name in entries {
        if sanitize_env_filename(Some(name.clone())).is_err() {
            continue;
        }
        let path = project_root.join(&name);
        let Ok(content) = std::fs::read_to_string(&path) else {
            continue;
        };
        let (keys, empty_keys, duplicate_keys) = parse_env_keys(&content);
        let key_count = keys.len();
        files.push(EnvFileAudit {
            file: name,
            keys,
            empty_keys,
            duplicate_keys,
            key_count,
        });
    }

    let example = files
        .iter()
        .find(|item| matches!(item.file.as_str(), ".env.example" | ".env.sample" | ".env.template"));
    let env_keys: HashSet<&str> = files
        .iter()
        .filter(|item| !matches!(item.file.as_str(), ".env.example" | ".env.sample" | ".env.template"))
        .flat_map(|item| item.keys.iter().map(String::as_str))
        .collect();

    let (example_file, missing_from_env) = match example {
        Some(tpl) => {
            let missing = tpl
                .keys
                .iter()
                .filter(|key| !env_keys.contains(key.as_str()))
                .cloned()
                .collect();
            (Some(tpl.file.clone()), missing)
        }
        None => (None, Vec::new()),
    };

    Ok(EnvAuditReport {
        files,
        example_file,
        missing_from_env,
    })
}

#[tauri::command]
pub async fn list_env_files_cmd(project_root: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::path::Path::new(&project_root);
        if path.exists() {
            Ok(config_store::list_env_files_in_dir(path))
        } else {
            Ok(vec![".env".to_string()])
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn sanitize_env_filename(file_name: Option<String>) -> Result<String, String> {
    let name = file_name.unwrap_or_else(|| ".env".to_string());
    let trimmed = name.trim();
    // Un seul composant « normal » : pas de séparateur, de préfixe de lecteur (« C: ») ni de « .. ».
    let is_single_component = {
        let mut components = std::path::Path::new(trimmed).components();
        matches!(components.next(), Some(std::path::Component::Normal(_))) && components.next().is_none()
    };
    if !is_single_component
        || trimmed.contains("..")
        || trimmed.contains(':')
        || (!trimmed.starts_with(".env") && !trimmed.ends_with(".env"))
    {
        return Err("Nom de fichier d'environnement non autorisé.".to_string());
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn read_env_file(project_root: String, file_name: Option<String>) -> Result<String, String> {
    let sanitized_name = sanitize_env_filename(file_name)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::path::Path::new(&project_root).join(sanitized_name);
        if path.exists() {
            std::fs::read_to_string(path).map_err(|e| e.to_string())
        } else {
            Ok(String::new())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_env_file(
    project_root: String,
    file_name: Option<String>,
    content: String,
) -> Result<(), String> {
    let sanitized_name = sanitize_env_filename(file_name)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::path::Path::new(&project_root).join(sanitized_name);
        config_store::atomic_write_without_backup(&path, &content)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{audit_env_files, sanitize_env_filename};

    #[test]
    fn accepts_plain_env_file_names() {
        assert_eq!(sanitize_env_filename(None).unwrap(), ".env");
        assert_eq!(sanitize_env_filename(Some(".env.local".into())).unwrap(), ".env.local");
        assert_eq!(sanitize_env_filename(Some("prod.env".into())).unwrap(), "prod.env");
    }

    #[test]
    fn rejects_paths_and_drive_prefixes() {
        for bad in ["../.env", "sub/.env", "sub\\.env", "C:.env", "C:x.env", "/abs.env", "notes.txt", "..env"] {
            assert!(sanitize_env_filename(Some(bad.into())).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn env_audit_reports_keys_and_never_leaks_secret_values() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(".env"),
            "DATABASE_URL=postgres://super-secret-password\nEMPTY_KEY=\nDATABASE_URL=duplicate-secret\n",
        )
        .unwrap();
        std::fs::write(
            dir.path().join(".env.example"),
            "DATABASE_URL=\nMISSING_API_KEY=\n",
        )
        .unwrap();

        let report = audit_env_files(dir.path()).unwrap();
        let serialized = serde_json::to_string(&report).unwrap();
        assert!(!serialized.contains("super-secret-password"));
        assert!(!serialized.contains("duplicate-secret"));
        assert_eq!(report.example_file.as_deref(), Some(".env.example"));
        assert_eq!(report.missing_from_env, vec!["MISSING_API_KEY"]);
        let env_entry = report.files.iter().find(|f| f.file == ".env").unwrap();
        assert_eq!(env_entry.keys, vec!["DATABASE_URL", "EMPTY_KEY"]);
        assert_eq!(env_entry.empty_keys, vec!["EMPTY_KEY"]);
        assert_eq!(env_entry.duplicate_keys, vec!["DATABASE_URL"]);
    }
}
