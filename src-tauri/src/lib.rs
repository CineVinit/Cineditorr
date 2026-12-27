use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, Window};

const MAX_PROJECT_BYTES: u64 = 50 * 1024 * 1024; // 50 MB safety cap
const MAX_SETTINGS_BYTES: u64 = 2 * 1024 * 1024; // 2 MB safety cap

const ALLOWED_MEDIA_EXTS: &[&str] = &[
    "mp4", "webm", "mov", "mkv", "ogv", "avi", "m4v",
    "png", "jpg", "jpeg", "webp", "gif", "bmp", "svg",
    "mp3", "wav", "ogg", "m4a", "aac", "flac", "opus",
    "srt", "vtt",
];

const ALLOWED_PROJECT_EXTS: &[&str] = &["cineproj", "json"];
const ALLOWED_EXPORT_EXTS: &[&str] = &["mp4", "webm", "png", "jpg", "jpeg", "bmp", "webp", "srt", "vtt", "cinethumb", "json"];
const ALLOWED_IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "bmp", "webp"];
const MAX_BINARY_SAVE_BYTES: usize = 64 * 1024 * 1024; // 64 MB cap for single image/project save

struct ActiveExport {
    file: File,
    temp_path: PathBuf,
    final_path: PathBuf,
}

#[derive(Default)]
struct ExportState {
    sessions: Mutex<HashMap<String, ActiveExport>>,
    next_id: Mutex<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopInfo {
    platform: String,
    arch: String,
    app_version: String,
    app_data_dir: String,
    cache_dir: String,
    proxy_cache_dir: String,
    ffmpeg_available: bool,
    ffmpeg_version: Option<String>,
    ffprobe_available: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MediaProbeResult {
    width: u32,
    height: u32,
    duration: f64,
    codec: Option<String>,
    fps: Option<f64>,
    has_audio: bool,
    file_size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProxyCacheEntry {
    file_name: String,
    path: String,
    size_bytes: u64,
}

fn has_allowed_extension(path: &Path, allowed: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| allowed.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn sanitize_single_filename(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Filename cannot be empty.".into());
    }
    let p = Path::new(trimmed);
    let mut comps = p.components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(c)), None) => {
            let clean = c.to_string_lossy().to_string();
            if clean.contains('/') || clean.contains('\\') || clean.contains("..") {
                return Err("Invalid filename.".into());
            }
            Ok(clean)
        }
        _ => Err("Filename must not contain directory traversal or separators.".into()),
    }
}

fn app_data_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app data directory: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create app data directory: {e}"))?;
    Ok(dir)
}

fn proxy_cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Could not resolve app cache directory: {e}"))?
        .join("proxies");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create proxy cache directory: {e}"))?;
    Ok(dir)
}

fn detect_tool_version(binary: &str) -> Option<String> {
    let out = Command::new(binary).arg("-version").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    text.lines().next().map(|s| s.trim().to_string())
}

fn write_atomic_utf8(target: &Path, contents: &str) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create folder: {e}"))?;
    }
    let tmp_name = format!(
        ".{}.cineeditor.tmp",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
    );
    let tmp_path = target.with_file_name(tmp_name);
    {
        let mut f = File::create(&tmp_path).map_err(|e| format!("Failed to write temp file: {e}"))?;
        f.write_all(contents.as_bytes())
            .map_err(|e| format!("Failed to write file data: {e}"))?;
        f.sync_all().map_err(|e| format!("Failed to flush file: {e}"))?;
    }
    // Windows requires removing existing destination before rename in some std versions
    if target.exists() {
        let _ = fs::remove_file(target);
    }
    fs::rename(&tmp_path, target).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to finalize file: {e}")
    })
}

fn read_utf8_capped(path: &Path, max_bytes: u64) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| format!("File inaccessible: {e}"))?;
    if !meta.is_file() {
        return Err("Selected path is not a regular file.".into());
    }
    if meta.len() > max_bytes {
        return Err(format!("File exceeds safety limit ({} MB).", max_bytes / (1024 * 1024)));
    }
    let mut file = File::open(path).map_err(|e| format!("Failed to open file: {e}"))?;
    let mut buf = String::with_capacity(meta.len().min(65536) as usize);
    file.read_to_string(&mut buf)
        .map_err(|e| format!("Failed to read UTF-8 text: {e}"))?;
    Ok(buf)
}

#[tauri::command]
fn get_desktop_info(app: AppHandle) -> Result<DesktopInfo, String> {
    let data_dir = app_data_root(&app)?;
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Could not resolve cache directory: {e}"))?;
    let proxy_dir = proxy_cache_root(&app)?;
    let ffmpeg_ver = detect_tool_version("ffmpeg");
    let ffprobe_ok = detect_tool_version("ffprobe").is_some();

    Ok(DesktopInfo {
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        app_version: app.package_info().version.to_string(),
        app_data_dir: data_dir.to_string_lossy().to_string(),
        cache_dir: cache_dir.to_string_lossy().to_string(),
        proxy_cache_dir: proxy_dir.to_string_lossy().to_string(),
        ffmpeg_available: ffmpeg_ver.is_some(),
        ffmpeg_version: ffmpeg_ver,
        ffprobe_available: ffprobe_ok,
    })
}

#[tauri::command]
fn get_launch_project_file() -> Option<String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    for arg in args {
        let p = Path::new(&arg);
        if p.is_file() && has_allowed_extension(p, &["cineproj"]) {
            return Some(p.to_string_lossy().to_string());
        }
    }
    None
}

#[tauri::command]
fn allow_media_files(app: AppHandle, paths: Vec<String>) -> Result<Vec<String>, String> {
    let scope = app.asset_protocol_scope();
    let mut allowed = Vec::with_capacity(paths.len());
    for raw in paths {
        let p = PathBuf::from(&raw);
        if !p.exists() || !p.is_file() {
            continue;
        }
        if !has_allowed_extension(&p, ALLOWED_MEDIA_EXTS) {
            continue;
        }
        let canonical = fs::canonicalize(&p).unwrap_or(p);
        scope
            .allow_file(&canonical)
            .map_err(|e| format!("Failed to grant media read access: {e}"))?;
        allowed.push(canonical.to_string_lossy().to_string());
    }
    Ok(allowed)
}

#[tauri::command]
fn check_file_exists(path: String) -> bool {
    let p = Path::new(&path);
    p.exists() && p.is_file()
}

#[tauri::command]
fn get_file_size(path: String) -> Result<u64, String> {
    let meta = fs::metadata(Path::new(&path)).map_err(|e| format!("Cannot stat file: {e}"))?;
    if !meta.is_file() {
        return Err("Not a regular file.".into());
    }
    Ok(meta.len())
}

#[tauri::command]
fn save_project_file(path: String, json: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !has_allowed_extension(&target, ALLOWED_PROJECT_EXTS) {
        return Err("Project file must use .cineproj or .json extension.".into());
    }
    if json.len() as u64 > MAX_PROJECT_BYTES {
        return Err("Project file exceeds maximum supported size (50 MB).".into());
    }
    write_atomic_utf8(&target, &json)
}

#[tauri::command]
fn read_project_file(path: String) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if !has_allowed_extension(&target, ALLOWED_PROJECT_EXTS) {
        return Err("Only .cineproj and .json project files are supported.".into());
    }
    read_utf8_capped(&target, MAX_PROJECT_BYTES)
}

#[tauri::command]
fn save_autosave(app: AppHandle, json: String) -> Result<(), String> {
    if json.len() as u64 > MAX_PROJECT_BYTES {
        return Err("Autosave exceeds safety size limit.".into());
    }
    let target = app_data_root(&app)?.join("autosave.cineproj");
    write_atomic_utf8(&target, &json)
}

#[tauri::command]
fn load_autosave(app: AppHandle) -> Result<Option<String>, String> {
    let target = app_data_root(&app)?.join("autosave.cineproj");
    if !target.exists() {
        return Ok(None);
    }
    read_utf8_capped(&target, MAX_PROJECT_BYTES).map(Some)
}

#[tauri::command]
fn clear_autosave(app: AppHandle) -> Result<(), String> {
    let target = app_data_root(&app)?.join("autosave.cineproj");
    if target.exists() {
        fs::remove_file(&target).map_err(|e| format!("Failed to clear autosave: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn save_app_settings(app: AppHandle, json: String) -> Result<(), String> {
    if json.len() as u64 > MAX_SETTINGS_BYTES {
        return Err("Settings file exceeds safety size limit.".into());
    }
    let target = app_data_root(&app)?.join("settings.json");
    write_atomic_utf8(&target, &json)
}

#[tauri::command]
fn load_app_settings(app: AppHandle) -> Result<Option<String>, String> {
    let target = app_data_root(&app)?.join("settings.json");
    if !target.exists() {
        return Ok(None);
    }
    read_utf8_capped(&target, MAX_SETTINGS_BYTES).map(Some)
}

#[tauri::command]
fn begin_export_write(state: State<'_, ExportState>, path: String) -> Result<String, String> {
    let final_path = PathBuf::from(&path);
    if !has_allowed_extension(&final_path, ALLOWED_EXPORT_EXTS) {
        return Err("Unsupported export file extension.".into());
    }
    if let Some(parent) = final_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Cannot create export folder: {e}"))?;
    }
    let mut id_guard = state
        .next_id
        .lock()
        .map_err(|_| "Export state lock poisoned.".to_string())?;
    *id_guard += 1;
    let session_id = format!("exp-{}", *id_guard);
    drop(id_guard);

    let tmp_name = format!(
        ".{}.{}.tmp",
        final_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("export"),
        session_id
    );
    let temp_path = final_path.with_file_name(tmp_name);
    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&temp_path)
        .map_err(|e| format!("Cannot open export destination: {e}"))?;

    let mut sessions = state
        .sessions
        .lock()
        .map_err(|_| "Export state lock poisoned.".to_string())?;
    sessions.insert(
        session_id.clone(),
        ActiveExport {
            file,
            temp_path,
            final_path,
        },
    );
    Ok(session_id)
}

#[tauri::command]
fn append_export_chunk(
    state: State<'_, ExportState>,
    session_id: String,
    chunk: Vec<u8>,
) -> Result<(), String> {
    let mut sessions = state
        .sessions
        .lock()
        .map_err(|_| "Export state lock poisoned.".to_string())?;
    let active = sessions
        .get_mut(&session_id)
        .ok_or_else(|| "Export session not found.".to_string())?;
    active
        .file
        .write_all(&chunk)
        .map_err(|e| format!("Failed writing export chunk: {e}"))
}

#[tauri::command]
fn finish_export_write(state: State<'_, ExportState>, session_id: String) -> Result<String, String> {
    let active = {
        let mut sessions = state
            .sessions
            .lock()
            .map_err(|_| "Export state lock poisoned.".to_string())?;
        sessions
            .remove(&session_id)
            .ok_or_else(|| "Export session not found.".to_string())?
    };
    let mut file = active.file;
    file.flush()
        .and_then(|_| file.sync_all())
        .map_err(|e| format!("Failed to flush export file: {e}"))?;
    drop(file);

    if active.final_path.exists() {
        let _ = fs::remove_file(&active.final_path);
    }
    fs::rename(&active.temp_path, &active.final_path).map_err(|e| {
        let _ = fs::remove_file(&active.temp_path);
        format!("Failed to finalize export file: {e}")
    })?;
    Ok(active.final_path.to_string_lossy().to_string())
}

#[tauri::command]
fn abort_export_write(state: State<'_, ExportState>, session_id: String) -> Result<(), String> {
    let active = {
        let mut sessions = state
            .sessions
            .lock()
            .map_err(|_| "Export state lock poisoned.".to_string())?;
        sessions.remove(&session_id)
    };
    if let Some(a) = active {
        drop(a.file);
        let _ = fs::remove_file(&a.temp_path);
    }
    Ok(())
}

#[tauri::command]
fn list_proxy_cache(app: AppHandle) -> Result<Vec<ProxyCacheEntry>, String> {
    let dir = proxy_cache_root(&app)?;
    let mut entries = Vec::new();
    for item in fs::read_dir(&dir).map_err(|e| format!("Cannot read proxy cache: {e}"))? {
        if let Ok(entry) = item {
            let p = entry.path();
            if p.is_file() {
                let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
                entries.push(ProxyCacheEntry {
                    file_name: entry.file_name().to_string_lossy().to_string(),
                    path: p.to_string_lossy().to_string(),
                    size_bytes,
                });
            }
        }
    }
    Ok(entries)
}

#[tauri::command]
fn delete_proxy_file(app: AppHandle, file_name: String) -> Result<(), String> {
    let safe_name = sanitize_single_filename(&file_name)?;
    let target = proxy_cache_root(&app)?.join(safe_name);
    if target.exists() && target.is_file() {
        fs::remove_file(&target).map_err(|e| format!("Failed to delete proxy: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn probe_media_ffprobe(path: String) -> Result<MediaProbeResult, String> {
    let target = PathBuf::from(&path);
    if !target.exists() || !target.is_file() {
        return Err("Media file not found.".into());
    }
    if !has_allowed_extension(&target, ALLOWED_MEDIA_EXTS) {
        return Err("Unsupported media extension.".into());
    }
    let file_size = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);

    let output = Command::new("ffprobe")
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(&target)
        .output()
        .map_err(|e| format!("ffprobe not available: {e}"))?;

    if !output.status.success() {
        return Err("ffprobe failed to inspect media file.".into());
    }

    let parsed: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|e| format!("Invalid ffprobe JSON: {e}"))?;

    let mut width = 0u32;
    let mut height = 0u32;
    let mut codec: Option<String> = None;
    let mut fps: Option<f64> = None;
    let mut has_audio = false;

    if let Some(streams) = parsed.get("streams").and_then(|s| s.as_array()) {
        for s in streams {
            let stype = s.get("codec_type").and_then(|v| v.as_str()).unwrap_or("");
            if stype == "video" && width == 0 {
                width = s.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                height = s.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                codec = s
                    .get("codec_name")
                    .and_then(|v| v.as_str())
                    .map(|v| v.to_string());
                if let Some(rate) = s.get("r_frame_rate").and_then(|v| v.as_str()) {
                    let mut parts = rate.split('/');
                    if let (Some(n), Some(d)) = (parts.next(), parts.next()) {
                        if let (Ok(nv), Ok(dv)) = (n.parse::<f64>(), d.parse::<f64>()) {
                            if dv > 0.0 {
                                fps = Some(((nv / dv) * 100.0).round() / 100.0);
                            }
                        }
                    }
                }
            } else if stype == "audio" {
                has_audio = true;
            }
        }
    }

    let duration = parsed
        .get("format")
        .and_then(|f| f.get("duration"))
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);

    Ok(MediaProbeResult {
        width,
        height,
        duration,
        codec,
        fps,
        has_audio,
        file_size,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HwAccelReport {
    ffmpeg_available: bool,
    hwaccels: Vec<String>,
    hw_decoders: Vec<String>,
    hw_encoders: Vec<String>,
}

fn run_ffmpeg_list(args: &[&str]) -> Option<String> {
    let out = Command::new("ffmpeg").args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).to_string())
}

#[tauri::command]
fn detect_hw_accel() -> HwAccelReport {
    let Some(hw_out) = run_ffmpeg_list(&["-hide_banner", "-hwaccels"]) else {
        return HwAccelReport {
            ffmpeg_available: false,
            hwaccels: vec![],
            hw_decoders: vec![],
            hw_encoders: vec![],
        };
    };

    let hwaccels: Vec<String> = hw_out
        .lines()
        .skip(1)
        .map(|l| l.trim().to_ascii_lowercase())
        .filter(|l| !l.is_empty() && !l.starts_with("hardware"))
        .collect();

    let mut hw_decoders = Vec::new();
    if let Some(dec_out) = run_ffmpeg_list(&["-hide_banner", "-decoders"]) {
        for line in dec_out.lines() {
            let trimmed = line.trim();
            if trimmed.contains("_qsv") || trimmed.contains("_cuvid") || trimmed.contains("_d3d11") {
                if let Some(name) = trimmed.split_whitespace().nth(1) {
                    hw_decoders.push(name.to_string());
                }
            }
        }
    }

    let mut hw_encoders = Vec::new();
    if let Some(enc_out) = run_ffmpeg_list(&["-hide_banner", "-encoders"]) {
        for line in enc_out.lines() {
            let trimmed = line.trim();
            if trimmed.contains("_qsv")
                || trimmed.contains("_mf")
                || trimmed.contains("_nvenc")
                || trimmed.contains("_amf")
            {
                if let Some(name) = trimmed.split_whitespace().nth(1) {
                    hw_encoders.push(name.to_string());
                }
            }
        }
    }

    HwAccelReport {
        ffmpeg_available: true,
        hwaccels,
        hw_decoders,
        hw_encoders,
    }
}

#[tauri::command]
fn clear_render_cache_dir(app: AppHandle) -> Result<u64, String> {
    let dir = app_data_root(&app)?.join("render_cache");
    if !dir.exists() {
        return Ok(0);
    }
    let mut freed = 0u64;
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Ok(meta) = fs::metadata(&path) {
                    freed = freed.saturating_add(meta.len());
                }
                let _ = fs::remove_file(&path);
            }
        }
    }
    Ok(freed)
}

#[tauri::command]
fn generate_proxy_ffmpeg(
    app: AppHandle,
    input_path: String,
    output_name: String,
    target_height: u32,
    hw_accel_mode: Option<String>,
) -> Result<String, String> {
    let input = PathBuf::from(&input_path);
    if !input.exists() || !input.is_file() {
        return Err("Source media file not found.".into());
    }
    if !has_allowed_extension(&input, ALLOWED_MEDIA_EXTS) {
        return Err("Unsupported source media extension.".into());
    }
    let safe_name = sanitize_single_filename(&output_name)?;
    let out_path = proxy_cache_root(&app)?.join(&safe_name);
    let tmp_path = proxy_cache_root(&app)?.join(format!(".{safe_name}.tmp.webm"));
    let clamped_h = target_height.clamp(144, 720);
    let scale_filter = format!("scale=-2:{clamped_h}");

    let mode = hw_accel_mode.unwrap_or_else(|| "auto".into()).to_ascii_lowercase();

    // Attempt Intel Quick Sync / Media Foundation ONLY when requested and actually detected
    if mode == "auto" || mode == "hardware" {
        let caps = detect_hw_accel();
        if caps.ffmpeg_available && caps.hw_encoders.iter().any(|e| e == "h264_qsv" || e == "h264_mf") {
            let hw_encoder = if caps.hw_encoders.iter().any(|e| e == "h264_qsv") {
                "h264_qsv"
            } else {
                "h264_mf"
            };
            let hw_out_path = out_path.with_extension("mp4");
            let hw_tmp = proxy_cache_root(&app)?.join(format!(".{safe_name}.hw.tmp.mp4"));
            if let Ok(st) = Command::new("ffmpeg")
                .args(["-y", "-nostdin", "-loglevel", "error", "-i"])
                .arg(&input)
                .args([
                    "-threads",
                    "2",
                    "-vf",
                    &scale_filter,
                    "-c:v",
                    hw_encoder,
                    "-b:v",
                    "650k",
                    "-max_muxing_queue_size",
                    "256",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "64k",
                ])
                .arg(&hw_tmp)
                .status()
            {
                if st.success() {
                    if hw_out_path.exists() {
                        let _ = fs::remove_file(&hw_out_path);
                    }
                    if fs::rename(&hw_tmp, &hw_out_path).is_ok() {
                        let scope = app.asset_protocol_scope();
                        let _ = scope.allow_file(&hw_out_path);
                        return Ok(hw_out_path.to_string_lossy().into_owned());
                    }
                } else {
                    let _ = fs::remove_file(&hw_tmp);
                }
            }
        }
    }

    // Reliable low-end software fallback (max 2 threads, bounded mux queue, atomic rename)
    let status = Command::new("ffmpeg")
        .args(["-y", "-nostdin", "-loglevel", "error", "-i"])
        .arg(&input)
        .args([
            "-threads",
            "2",
            "-vf",
            &scale_filter,
            "-c:v",
            "libvpx",
            "-b:v",
            "600k",
            "-deadline",
            "realtime",
            "-cpu-used",
            "8",
            "-max_muxing_queue_size",
            "256",
            "-c:a",
            "libvorbis",
            "-b:a",
            "64k",
        ])
        .arg(&tmp_path)
        .status()
        .map_err(|e| format!("ffmpeg not available: {e}"))?;

    if !status.success() {
        let _ = fs::remove_file(&tmp_path);
        return Err("ffmpeg proxy generation failed.".into());
    }
    if out_path.exists() {
        let _ = fs::remove_file(&out_path);
    }
    fs::rename(&tmp_path, &out_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to finalize proxy file: {e}")
    })?;

    let scope = app.asset_protocol_scope();
    let _ = scope.allow_file(&out_path);
    Ok(out_path.to_string_lossy().to_string())
}

#[tauri::command]
fn extract_frame_ffmpeg(
    input_path: String,
    output_path: String,
    timestamp_sec: f64,
    format: String,
    quality: Option<u8>,
    target_width: Option<u32>,
    target_height: Option<u32>,
) -> Result<String, String> {
    let input = PathBuf::from(&input_path);
    if !input.exists() || !input.is_file() {
        return Err("Source video file not found.".into());
    }
    if !has_allowed_extension(&input, ALLOWED_MEDIA_EXTS) {
        return Err("Unsupported source media extension.".into());
    }
    let output = PathBuf::from(&output_path);
    if !has_allowed_extension(&output, ALLOWED_IMAGE_EXTS) {
        return Err("Output format must be PNG, JPEG, BMP, or WebP.".into());
    }
    if let Some(parent) = output.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Cannot create output folder: {e}"))?;
    }

    let safe_ts = if timestamp_sec.is_finite() && timestamp_sec >= 0.0 {
        format!("{:.4}", timestamp_sec)
    } else {
        "0.0000".to_string()
    };

    let tmp_name = format!(
        ".{}.frame.tmp.{}",
        output
            .file_stem()
            .and_then(|n| n.to_str())
            .unwrap_or("frame"),
        output
            .extension()
            .and_then(|n| n.to_str())
            .unwrap_or("png")
    );
    let tmp_path = output.with_file_name(tmp_name);

    let mut cmd = Command::new("ffmpeg");
    // Input-side -ss performs fast keyframe-accelerated seek without decoding the whole file
    cmd.args(["-y", "-nostdin", "-loglevel", "error", "-ss", &safe_ts, "-i"])
        .arg(&input)
        .args(["-threads", "2", "-frames:v", "1"]);

    if let (Some(w), Some(h)) = (target_width, target_height) {
        if w >= 2 && h >= 2 && w <= 7680 && h <= 4320 {
            let scale = format!("scale={}:{}", w, h);
            cmd.args(["-vf", &scale]);
        }
    }

    let fmt = format.to_ascii_lowercase();
    let q = quality.unwrap_or(92).clamp(1, 100);
    if fmt == "jpg" || fmt == "jpeg" {
        // FFmpeg mjpeg -q:v ranges 2 (best) to 31 (lowest)
        let qv = ((100 - q as u32) * 29 / 99 + 2).clamp(2, 31);
        cmd.args(["-q:v", &qv.to_string()]);
    } else if fmt == "webp" {
        cmd.args(["-quality", &q.to_string()]);
    }

    let status = cmd
        .arg(&tmp_path)
        .status()
        .map_err(|e| format!("ffmpeg not available: {e}"))?;

    if !status.success() {
        let _ = fs::remove_file(&tmp_path);
        return Err("ffmpeg failed to extract frame at this timestamp.".into());
    }

    if output.exists() {
        let _ = fs::remove_file(&output);
    }
    fs::rename(&tmp_path, &output).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to finalize extracted frame: {e}")
    })?;
    Ok(output.to_string_lossy().to_string())
}

#[tauri::command]
fn save_binary_file(path: String, bytes: Vec<u8>) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if !has_allowed_extension(&target, ALLOWED_EXPORT_EXTS) {
        return Err("Unsupported output file extension.".into());
    }
    if bytes.len() > MAX_BINARY_SAVE_BYTES {
        return Err("File exceeds 64 MB safety limit.".into());
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Cannot create folder: {e}"))?;
    }
    let tmp_name = format!(
        ".{}.cineeditor.tmp",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
    );
    let tmp_path = target.with_file_name(tmp_name);
    {
        let mut f = File::create(&tmp_path).map_err(|e| format!("Cannot write temp file: {e}"))?;
        f.write_all(&bytes)
            .map_err(|e| format!("Failed to write file bytes: {e}"))?;
        f.sync_all().map_err(|e| format!("Failed to flush file: {e}"))?;
    }
    if target.exists() {
        let _ = fs::remove_file(&target);
    }
    fs::rename(&tmp_path, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to finalize file: {e}")
    })?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn set_window_title(window: Window, title: String) -> Result<(), String> {
    let safe = title.chars().take(180).collect::<String>();
    window
        .set_title(&safe)
        .map_err(|e| format!("Failed to update window title: {e}"))
}

#[tauri::command]
fn toggle_fullscreen(window: Window) -> Result<bool, String> {
    let is_full = window
        .is_fullscreen()
        .map_err(|e| format!("Cannot read fullscreen state: {e}"))?;
    let next = !is_full;
    window
        .set_fullscreen(next)
        .map_err(|e| format!("Cannot toggle fullscreen: {e}"))?;
    Ok(next)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(ExportState::default())
        .invoke_handler(tauri::generate_handler![
            get_desktop_info,
            get_launch_project_file,
            allow_media_files,
            check_file_exists,
            get_file_size,
            save_project_file,
            read_project_file,
            save_autosave,
            load_autosave,
            clear_autosave,
            save_app_settings,
            load_app_settings,
            begin_export_write,
            append_export_chunk,
            finish_export_write,
            abort_export_write,
            list_proxy_cache,
            delete_proxy_file,
            probe_media_ffprobe,
            detect_hw_accel,
            clear_render_cache_dir,
            generate_proxy_ffmpeg,
            extract_frame_ffmpeg,
            save_binary_file,
            set_window_title,
            toggle_fullscreen,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CineEditor desktop application");
}
