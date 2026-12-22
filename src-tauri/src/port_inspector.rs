//! Inspection des ports TCP en écoute et arrêt des processus qui les occupent.

use base64::{engine::general_purpose::STANDARD, Engine};
use crate::CREATE_NO_WINDOW;
use image::{ImageFormat, RgbaImage};
use netstat2::{AddressFamilyFlags, ProtocolFlags, ProtocolSocketInfo, TcpState};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::io::Cursor;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;
use sysinfo::{ProcessRefreshKind, RefreshKind, System, UpdateKind};

#[derive(Debug, Clone, Serialize)]
pub struct PortEntry {
    pub protocol: String,
    pub local_address: String,
    pub port: u16,
    pub pid: u32,
    pub process_name: String,
    pub exe_path: Option<String>,
    pub cwd: Option<String>,
    pub command_line: Option<String>,
    pub protected: bool,
}

struct ProcessMeta {
    name: String,
    exe_path: Option<String>,
    cwd: Option<String>,
    command_line: Option<String>,
}

fn clean_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\")
        .unwrap_or(text.as_ref())
        .to_string()
}

fn summarize_command(cmd: &[String], proc_name: &str) -> Option<String> {
    if cmd.is_empty() {
        return None;
    }
    let tail = if cmd.len() > 1 { &cmd[1..] } else { cmd };
    let joined = tail
        .iter()
        .map(|part| {
            let trimmed = part.trim();
            if trimmed.contains('\\') || trimmed.contains('/') {
                Path::new(trimmed)
                    .file_name()
                    .map(|f| f.to_string_lossy().into_owned())
                    .unwrap_or_else(|| trimmed.to_string())
            } else {
                trimmed.to_string()
            }
        })
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let summary = joined.trim();
    if summary.is_empty() || summary.eq_ignore_ascii_case(proc_name) {
        return None;
    }
    let clipped: String = summary.chars().take(120).collect();
    Some(clipped)
}

/// Processus système qu'un clic « Arrêter » sur un port ne doit jamais interrompre.
const PROTECTED_PROCESSES: &[&str] = &[
    "system", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "svchost",
    "fontdrvhost", "dwm", "explorer", "sihost", "spoolsv", "registry", "memory compression",
    "audiodg", "searchindexer",
];

/// Vrai si le processus est un composant système (ou un nom inconnu, impossible à vérifier).
pub(crate) fn is_protected_process(process_name: &str) -> bool {
    let lower = process_name.trim().to_ascii_lowercase();
    let name = lower.trim_end_matches(".exe");
    name.is_empty() || name == "unknown" || PROTECTED_PROCESSES.contains(&name)
}

fn is_entry_protected(pid: u32, process_name: &str) -> bool {
    pid <= 4 || pid == std::process::id() || is_protected_process(process_name)
}

fn format_local_address(addr: std::net::IpAddr, port: u16) -> String {
    match addr {
        std::net::IpAddr::V4(v4) => format!("{v4}:{port}"),
        std::net::IpAddr::V6(v6) => format!("[{v6}]:{port}"),
    }
}

/// Liste les ports TCP en écoute via l'API native Windows (GetExtendedTcpTable),
/// indépendamment de la langue du système (netstat affiche "ÉCOUTE" en français).
pub fn get_active_ports() -> Result<Vec<PortEntry>, String> {
    let process_map = get_all_process_names();

    let af_flags = AddressFamilyFlags::IPV4 | AddressFamilyFlags::IPV6;
    let proto_flags = ProtocolFlags::TCP;
    let sockets_info = netstat2::get_sockets_info(af_flags, proto_flags)
        .map_err(|e| format!("Erreur scan des ports système: {}", e))?;

    let mut entries: Vec<PortEntry> = Vec::new();

    for socket in sockets_info {
        let tcp = match socket.protocol_socket_info {
            ProtocolSocketInfo::Tcp(tcp) => tcp,
            _ => continue,
        };

        if tcp.state != TcpState::Listen {
            continue;
        }

        let pid = socket.associated_pids.first().copied().unwrap_or(0);
        if pid == 0 {
            continue;
        }

        let meta = process_map.get(&pid);
        let proc_name = meta
            .map(|item| item.name.clone())
            .unwrap_or_else(|| "Unknown".to_string());
        let protected = is_entry_protected(pid, &proc_name);

        entries.push(PortEntry {
            protocol: "TCP".to_string(),
            local_address: format_local_address(tcp.local_addr, tcp.local_port),
            port: tcp.local_port,
            pid,
            process_name: proc_name,
            exe_path: meta.and_then(|item| item.exe_path.clone()),
            cwd: meta.and_then(|item| item.cwd.clone()),
            command_line: meta.and_then(|item| item.command_line.clone()),
            protected,
        });
    }

    // Préfère IPv4 avant IPv6 lors de la déduplication par (port, pid).
    entries.sort_by_key(|e| (e.port, e.pid, e.local_address.starts_with('[')));
    entries.dedup_by_key(|e| (e.port, e.pid));
    Ok(entries)
}

/// Associe les PID aux noms de processus, exécutables, dossiers et commandes via sysinfo.
fn get_all_process_names() -> HashMap<u32, ProcessMeta> {
    let sys = System::new_with_specifics(
        RefreshKind::new().with_processes(
            ProcessRefreshKind::new()
                .with_exe(UpdateKind::OnlyIfNotSet)
                .with_cwd(UpdateKind::OnlyIfNotSet)
                .with_cmd(UpdateKind::OnlyIfNotSet),
        ),
    );

    sys.processes()
        .iter()
        .map(|(pid, process)| {
            let exe_path = process.exe().map(clean_path);
            let name = process
                .exe()
                .and_then(|p| p.file_stem())
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| process.name().to_string());
            let cwd = process.cwd().map(clean_path);
            let command_line = summarize_command(process.cmd(), &name);
            (
                pid.as_u32(),
                ProcessMeta {
                    name,
                    exe_path,
                    cwd,
                    command_line,
                },
            )
        })
        .collect()
}

/// Tue un process et tout son arbre (/T), en propageant l'erreur.
pub fn kill_pid(pid: u32) -> Result<(), String> {
    let output = Command::new("taskkill")
        .args(["/F", "/T", "/PID", &pid.to_string()])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    match output {
        Ok(out) if out.status.success() => Ok(()),
        Ok(out) => {
            let details = String::from_utf8_lossy(&out.stderr);
            let details = details.trim();
            Err(if details.is_empty() {
                format!("taskkill a échoué ({})", out.status)
            } else {
                details.to_string()
            })
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn get_ports_cmd() -> Result<Vec<PortEntry>, String> {
    tauri::async_runtime::spawn_blocking(get_active_ports)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn kill_port_cmd(pid: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        // PID 0/4 (système) et Sprint lui-même ne doivent jamais être tués depuis l'UI.
        if pid <= 4 || pid == std::process::id() {
            return Err("Ce processus ne peut pas être arrêté depuis Sprint.".to_string());
        }
        // Seul un PID qui écoute actuellement un port peut être tué.
        let entries = get_active_ports()?;
        let Some(entry) = entries.iter().find(|entry| entry.pid == pid) else {
            return Err("Ce processus n'écoute plus de port.".to_string());
        };
        // Les services Windows (svchost, lsass…) hébergent souvent des ports : on ne les arrête jamais.
        if is_protected_process(&entry.process_name) {
            return Err(format!(
                "« {} » est un processus protégé : Sprint ne peut pas l'arrêter.",
                entry.process_name
            ));
        }
        kill_pid(pid)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ping_port_cmd(port: u16) -> Result<bool, String> {
    let addr_v4 = format!("127.0.0.1:{}", port);
    if let Ok(Ok(_)) = tokio::time::timeout(
        std::time::Duration::from_millis(400),
        tokio::net::TcpStream::connect(&addr_v4),
    )
    .await
    {
        return Ok(true);
    }

    let addr_v6 = format!("[::1]:{}", port);
    if let Ok(Ok(_)) = tokio::time::timeout(
        std::time::Duration::from_millis(400),
        tokio::net::TcpStream::connect(&addr_v6),
    )
    .await
    {
        return Ok(true);
    }

    Ok(false)
}

static EXE_ICON_CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();

#[cfg(windows)]
mod win_icon {
    use super::*;
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};

    const SHGFI_ICON: u32 = 0x000000100;
    const SHGFI_LARGEICON: u32 = 0x000000000;
    const DIB_RGB_COLORS: u32 = 0;
    const BI_RGB: u32 = 0;

    #[repr(C)]
    struct ShFileInfoW {
        h_icon: *mut c_void,
        i_icon: i32,
        dw_attributes: u32,
        sz_display_name: [u16; 260],
        sz_type_name: [u16; 80],
    }

    #[repr(C)]
    struct IconInfo {
        f_icon: i32,
        x_hotspot: u32,
        y_hotspot: u32,
        hbm_mask: *mut c_void,
        hbm_color: *mut c_void,
    }

    #[repr(C)]
    struct Bitmap {
        bm_type: i32,
        bm_width: i32,
        bm_height: i32,
        bm_width_bytes: i32,
        bm_planes: u16,
        bm_bits_pixel: u16,
        bm_bits: *mut c_void,
    }

    #[repr(C)]
    struct BitmapInfoHeader {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    struct RgbQuad {
        rgb_blue: u8,
        rgb_green: u8,
        rgb_red: u8,
        rgb_reserved: u8,
    }

    #[repr(C)]
    struct BitmapInfo {
        bmi_header: BitmapInfoHeader,
        bmi_colors: [RgbQuad; 1],
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHGetFileInfoW(
            psz_path: *const u16,
            dw_file_attributes: u32,
            psfi: *mut ShFileInfoW,
            cb_file_info: u32,
            u_flags: u32,
        ) -> usize;
    }

    #[link(name = "user32")]
    extern "system" {
        fn DestroyIcon(h_icon: *mut c_void) -> i32;
        fn GetIconInfo(h_icon: *mut c_void, piconinfo: *mut IconInfo) -> i32;
        fn GetDC(hwnd: *mut c_void) -> *mut c_void;
        fn ReleaseDC(hwnd: *mut c_void, hdc: *mut c_void) -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn GetObjectW(h: *mut c_void, c: i32, pv: *mut c_void) -> i32;
        fn GetDIBits(
            hdc: *mut c_void,
            hbm: *mut c_void,
            start: u32,
            c_lines: u32,
            lpv_bits: *mut c_void,
            lpbmi: *mut BitmapInfo,
            usage: u32,
        ) -> i32;
        fn DeleteObject(ho: *mut c_void) -> i32;
    }

    fn read_bitmap_bgra(hdc: *mut c_void, hbm: *mut c_void, width: i32, height: i32) -> Option<Vec<u8>> {
        let mut bmi: BitmapInfo = unsafe { zeroed() };
        bmi.bmi_header.bi_size = size_of::<BitmapInfoHeader>() as u32;
        bmi.bmi_header.bi_width = width;
        bmi.bmi_header.bi_height = -height;
        bmi.bmi_header.bi_planes = 1;
        bmi.bmi_header.bi_bit_count = 32;
        bmi.bmi_header.bi_compression = BI_RGB;

        let mut pixels = vec![0u8; (width as usize) * (height as usize) * 4];
        let lines = unsafe {
            GetDIBits(
                hdc,
                hbm,
                0,
                height as u32,
                pixels.as_mut_ptr() as *mut c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            )
        };
        if lines == 0 {
            return None;
        }
        Some(pixels)
    }

    pub fn extract_icon_png(path: &str) -> Option<String> {
        let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
        let mut shfi: ShFileInfoW = unsafe { zeroed() };
        let res = unsafe {
            SHGetFileInfoW(
                wide.as_ptr(),
                0,
                &mut shfi,
                size_of::<ShFileInfoW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON,
            )
        };
        if res == 0 || shfi.h_icon.is_null() {
            return None;
        }

        let mut icon_info: IconInfo = unsafe { zeroed() };
        let got_info = unsafe { GetIconInfo(shfi.h_icon, &mut icon_info) } != 0;
        let out = if got_info && !icon_info.hbm_color.is_null() {
            let mut bmp: Bitmap = unsafe { zeroed() };
            let got_bmp = unsafe {
                GetObjectW(
                    icon_info.hbm_color,
                    size_of::<Bitmap>() as i32,
                    &mut bmp as *mut Bitmap as *mut c_void,
                )
            } != 0;
            if got_bmp && bmp.bm_width > 0 && bmp.bm_height > 0 && bmp.bm_width <= 256 && bmp.bm_height <= 256 {
                let hdc = unsafe { GetDC(std::ptr::null_mut()) };
                let result = if !hdc.is_null() {
                    let color_bytes = read_bitmap_bgra(hdc, icon_info.hbm_color, bmp.bm_width, bmp.bm_height);
                    let encoded = color_bytes.and_then(|mut bgra| {
                        let mut has_alpha = false;
                        for px in bgra.as_chunks_mut::<4>().0 {
                            px.swap(0, 2);
                            if px[3] != 0 {
                                has_alpha = true;
                            }
                        }
                        if !has_alpha && !icon_info.hbm_mask.is_null() {
                            if let Some(mask) = read_bitmap_bgra(hdc, icon_info.hbm_mask, bmp.bm_width, bmp.bm_height) {
                                for (px, m) in bgra.as_chunks_mut::<4>().0.iter_mut().zip(mask.as_chunks::<4>().0) {
                                    px[3] = if m[0] > 127 && m[1] > 127 && m[2] > 127 { 0 } else { 255 };
                                }
                            }
                        }
                        let image = RgbaImage::from_raw(bmp.bm_width as u32, bmp.bm_height as u32, bgra)?;
                        let mut png = Cursor::new(Vec::new());
                        image.write_to(&mut png, ImageFormat::Png).ok()?;
                        Some(format!("data:image/png;base64,{}", STANDARD.encode(png.into_inner())))
                    });
                    unsafe { ReleaseDC(std::ptr::null_mut(), hdc) };
                    encoded
                } else {
                    None
                };
                result
            } else {
                None
            }
        } else {
            None
        };

        unsafe {
            if !icon_info.hbm_color.is_null() {
                DeleteObject(icon_info.hbm_color);
            }
            if !icon_info.hbm_mask.is_null() {
                DeleteObject(icon_info.hbm_mask);
            }
            DestroyIcon(shfi.h_icon);
        }

        out
    }
}

pub fn extract_exe_icon_data_url(path: &str) -> Option<String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let key = trimmed.to_ascii_lowercase();
    let cache = EXE_ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(cached) = cache.lock().get(&key) {
        return cached.clone();
    }

    #[cfg(windows)]
    let extracted = if Path::new(trimmed).is_file() {
        win_icon::extract_icon_png(trimmed)
    } else {
        None
    };
    #[cfg(not(windows))]
    let extracted: Option<String> = None;

    cache.lock().insert(key, extracted.clone());
    extracted
}

#[tauri::command]
pub async fn get_process_icons_cmd(paths: Vec<String>) -> Result<HashMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut icons = HashMap::new();
        for path in paths.into_iter().take(64) {
            if icons.contains_key(&path) {
                continue;
            }
            if let Some(data_url) = extract_exe_icon_data_url(&path) {
                icons.insert(path, data_url);
            }
        }
        Ok(icons)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{extract_exe_icon_data_url, format_local_address, is_entry_protected, is_protected_process};
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

    #[test]
    fn system_processes_cannot_be_stopped_from_the_port_view() {
        assert!(is_protected_process("svchost"));
        assert!(is_protected_process("svchost.exe"));
        assert!(is_protected_process("LSASS.EXE"));
        assert!(is_protected_process("Unknown"));
        assert!(!is_protected_process("node"));
        assert!(!is_protected_process("python"));
        assert!(is_entry_protected(4, "node"));
        assert!(is_entry_protected(std::process::id(), "sprint"));
    }

    #[test]
    fn formats_ipv4_without_brackets_and_ipv6_with_brackets() {
        assert_eq!(
            format_local_address(IpAddr::V4(Ipv4Addr::LOCALHOST), 3000),
            "127.0.0.1:3000"
        );
        assert_eq!(
            format_local_address(IpAddr::V6(Ipv6Addr::LOCALHOST), 3000),
            "[::1]:3000"
        );
    }

    #[cfg(windows)]
    #[test]
    fn extracts_native_icon_from_windows_executable() {
        let icon = extract_exe_icon_data_url(r"C:\Windows\System32\cmd.exe")
            .expect("cmd.exe doit fournir une icône PNG");
        assert!(icon.starts_with("data:image/png;base64,"), "{icon}");
    }
}
