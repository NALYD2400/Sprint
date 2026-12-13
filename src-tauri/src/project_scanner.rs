use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
pub struct DetectedStack {
    pub framework: String,
    pub package_manager: String,
    pub default_dev_cmd: String,
    pub default_port: u16,
}

fn dev_command(manager: &str, script: &str) -> String {
    match manager {
        "pnpm" => format!("pnpm {script}"),
        "yarn" => format!("yarn {script}"),
        "bun" => format!("bun {script}"),
        _ => format!("npm run {script}"),
    }
}

fn parse_port_str(digits: &str) -> Option<u16> {
    let port: u16 = digits.parse().ok()?;
    (port >= 1).then_some(port)
}

fn extract_port_from_url(url: &str) -> Option<u16> {
    let after_scheme = url.split_once("://").map(|(_, rest)| rest).unwrap_or(url);
    let authority = after_scheme.split('/').next()?;
    let (_, port_part) = authority.rsplit_once(':')?;
    parse_port_str(port_part.trim())
}

fn extract_port_from_text(text: &str) -> Option<u16> {
    let bytes = text.as_bytes();
    for needle in ["--port", "-p", "port"] {
        let mut search_from = 0;
        while let Some(pos) = text[search_from..].find(needle) {
            let start = search_from + pos + needle.len();
            search_from = start;
            let rest = &text[start..];
            let trimmed = rest.trim_start_matches([' ', '\t', '=', ':']);
            if trimmed.len() == rest.len() && needle == "port" {
                continue;
            }
            let digits: String = trimmed
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if digits.len() >= 2 && digits.len() <= 5 {
                if let Some(port) = parse_port_str(&digits) {
                    return Some(port);
                }
            }
        }
    }
    let _ = bytes;
    None
}

fn detect_vite_config_port(root: &Path) -> Option<u16> {
    for file in ["vite.config.js", "vite.config.ts", "vite.config.mjs"] {
        let path = root.join(file);
        if let Ok(content) = fs::read_to_string(path) {
            if let Some(port) = extract_port_from_text(&content) {
                return Some(port);
            }
        }
    }
    None
}

pub fn detect_stack(project_root: &str) -> DetectedStack {
    let root = Path::new(project_root);
    let mut info = DetectedStack {
        framework: "Node.js".to_string(),
        package_manager: "npm".to_string(),
        default_dev_cmd: "npm run dev".to_string(),
        default_port: 3000,
    };

    if !root.exists() {
        return info;
    }

    if root.join("pnpm-lock.yaml").exists() {
        info.package_manager = "pnpm".to_string();
        info.default_dev_cmd = "pnpm dev".to_string();
    } else if root.join("yarn.lock").exists() {
        info.package_manager = "yarn".to_string();
        info.default_dev_cmd = "yarn dev".to_string();
    } else if root.join("bun.lockb").exists() || root.join("bun.lock").exists() {
        info.package_manager = "bun".to_string();
        info.default_dev_cmd = "bun dev".to_string();
    }

    let pkg_path = root.join("package.json");
    let pkg_json = pkg_path
        .exists()
        .then(|| fs::read_to_string(&pkg_path).ok())
        .flatten()
        .and_then(|content| serde_json::from_str::<serde_json::Value>(&content).ok());

    let tauri_conf = ["src-tauri/tauri.conf.json", "tauri.conf.json"]
        .into_iter()
        .map(|rel| root.join(rel))
        .find(|path| path.is_file());

    let mut explicit_port: Option<u16> = None;

    if let Some(v) = &pkg_json {
        let deps = v.get("dependencies").and_then(|d| d.as_object());
        let dev_deps = v.get("devDependencies").and_then(|d| d.as_object());
        let scripts = v.get("scripts").and_then(|s| s.as_object());

        let has_dep = |name: &str| -> bool {
            deps.is_some_and(|d| d.contains_key(name))
                || dev_deps.is_some_and(|d| d.contains_key(name))
        };

        if tauri_conf.is_some() || has_dep("tauri") || has_dep("@tauri-apps/api") {
            info.framework = "Tauri".to_string();
            info.default_dev_cmd = if scripts.is_some_and(|s| s.contains_key("tauri:dev")) {
                dev_command(&info.package_manager, "tauri:dev")
            } else if scripts.is_some_and(|s| s.contains_key("tauri")) {
                dev_command(&info.package_manager, "tauri dev")
            } else {
                "cargo tauri dev".to_string()
            };
        } else if has_dep("next") {
            info.framework = "Next.js".to_string();
        } else if has_dep("vite") {
            info.framework = "Vite".to_string();
        } else if has_dep("@nestjs/core") {
            info.framework = "NestJS".to_string();
        } else if has_dep("express") {
            info.framework = "Express".to_string();
        } else if has_dep("nuxt") || has_dep("vue") {
            info.framework = if has_dep("nuxt") { "Nuxt" } else { "Vue" }.to_string();
        } else if has_dep("svelte") || has_dep("@sveltejs/kit") {
            info.framework = "Svelte".to_string();
        } else if has_dep("react") {
            info.framework = "React".to_string();
        }

        if let Some(dev_script) = scripts.and_then(|s| s.get("dev")).and_then(|s| s.as_str()) {
            explicit_port = extract_port_from_text(dev_script);
        }
    } else if root.join("Cargo.toml").exists() {
        info.framework = "Rust".to_string();
        info.package_manager = "cargo".to_string();
        info.default_dev_cmd = "cargo run".to_string();
        info.default_port = 8080;
        return info;
    } else if root.join("pyproject.toml").exists() || root.join("requirements.txt").exists() {
        info.framework = "Python".to_string();
        info.package_manager = "pip".to_string();
        info.default_dev_cmd = "python main.py".to_string();
        info.default_port = 8000;
        return info;
    } else if root.join("go.mod").exists() {
        info.framework = "Go".to_string();
        info.package_manager = "go".to_string();
        info.default_dev_cmd = "go run .".to_string();
        info.default_port = 8080;
        return info;
    }

    if let Some(conf_path) = tauri_conf {
        info.framework = "Tauri".to_string();
        if let Ok(content) = fs::read_to_string(conf_path) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(dev_url) = v
                    .get("build")
                    .and_then(|b| b.get("devUrl"))
                    .and_then(|u| u.as_str())
                {
                    if let Some(port) = extract_port_from_url(dev_url) {
                        explicit_port = Some(port);
                    }
                }
            }
        }
    }

    if explicit_port.is_none()
        && matches!(
            info.framework.as_str(),
            "Vite" | "Vue" | "Svelte" | "Tauri"
        )
    {
        explicit_port = detect_vite_config_port(root);
    }

    info.default_port = explicit_port.unwrap_or(match info.framework.as_str() {
        "Vite" | "Vue" | "Svelte" | "Tauri" => 5173,
        "Python" => 8000,
        "Rust" | "Go" => 8080,
        _ => 3000,
    });

    info
}

pub fn get_git_branch(project_root: &str) -> Option<String> {
    let head_path = Path::new(project_root).join(".git").join("HEAD");
    if head_path.exists() {
        if let Ok(content) = fs::read_to_string(head_path) {
            let trimmed = content.trim();
            if trimmed.starts_with("ref: refs/heads/") {
                return Some(trimmed.replace("ref: refs/heads/", ""));
            } else if trimmed.len() >= 7 && trimmed.is_char_boundary(7) {
                return Some(trimmed[..7].to_string());
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_tauri_before_vite_and_reads_dev_url_port() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("package.json"),
            r#"{"scripts":{"dev":"vite","tauri":"tauri"},"dependencies":{"react":"19.0.0","@tauri-apps/api":"2.0.0"},"devDependencies":{"vite":"8.0.0"}}"#,
        )
        .unwrap();
        fs::create_dir_all(dir.path().join("src-tauri")).unwrap();
        fs::write(
            dir.path().join("src-tauri").join("tauri.conf.json"),
            r#"{"build":{"devUrl":"http://localhost:1420"}}"#,
        )
        .unwrap();

        let stack = detect_stack(dir.path().to_str().unwrap());
        assert_eq!(stack.framework, "Tauri");
        assert_eq!(stack.default_dev_cmd, "npm run tauri dev");
        assert_eq!(stack.default_port, 1420);
    }

    #[test]
    fn detects_vite_config_port() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("package.json"),
            r#"{"devDependencies":{"vite":"8.0.0"}}"#,
        )
        .unwrap();
        fs::write(
            dir.path().join("vite.config.js"),
            "export default { server: { port: 4321 } };",
        )
        .unwrap();

        let stack = detect_stack(dir.path().to_str().unwrap());
        assert_eq!(stack.framework, "Vite");
        assert_eq!(stack.default_port, 4321);
    }
}
