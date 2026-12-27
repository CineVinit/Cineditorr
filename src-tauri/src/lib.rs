use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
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
const ALLOWED_EXPORT_EXTS: &[&str] = &["mp4", "webm", "mp3", "wav", "png", "jpg", "jpeg", "bmp", "webp", "srt", "vtt", "cinethumb", "json"];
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

struct ActiveFfmpegExport {
    child: Child,
    stdin: Option<ChildStdin>,
    stderr_tail: Arc<Mutex<Vec<u8>>>,
    stderr_thread: Option<std::thread::JoinHandle<()>>,
    temp_path: PathBuf,
    final_path: PathBuf,
    audio_temp_path: Option<PathBuf>,
    expected_frame_bytes: usize,
    frames_written: u64,
    encoder_used: String,
    codec_used: String,
}

#[derive(Default)]
struct FfmpegExportState {
    sessions: Mutex<HashMap<String, ActiveFfmpegExport>>,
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
    ffmpeg_path: Option<String>,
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

const CACHE_CATEGORIES: &[&str] = &[
    "thumbnails",
    "waveforms",
    "decoded_frames",
    "proxies",
    "preview_cache",
    "render_cache",
    "metadata",
];
const CACHE_MANIFEST_FILE: &str = "cineeditor-cache-manifest.json";
const CACHE_CONFIG_FILE: &str = "cache_config.json";
const CACHE_ERROR_LOG_FILE: &str = "cache-errors.log";
const KNOWN_CACHE_PREFIXES: &[&str] = &["ce_", "px_", "thumb_", "wf_", "df_", "pv_", "rc_", "meta_"];

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
struct CacheConfig {
    custom_cache_dir: Option<String>,
    last_cleanup_at_sec: Option<u64>,
    custom_ffmpeg_path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CacheManifestEntry {
    category: String,
    file_name: String,
    size_bytes: u64,
    source_fingerprint: Option<String>,
    created_at_sec: u64,
    last_accessed_sec: u64,
    is_temp: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CacheManifest {
    version: u32,
    app: String,
    entries: HashMap<String, CacheManifestEntry>,
}

impl Default for CacheManifest {
    fn default() -> Self {
        Self {
            version: 1,
            app: "CineEditor".into(),
            entries: HashMap::new(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CacheCategoryStatus {
    id: String,
    label: String,
    size_bytes: u64,
    file_count: u64,
    temp_file_count: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MediaCacheStatus {
    cache_dir: String,
    default_cache_dir: String,
    is_custom_dir: bool,
    free_disk_bytes: Option<u64>,
    total_disk_bytes: Option<u64>,
    total_bytes: u64,
    recoverable_bytes: u64,
    file_count: u64,
    temp_file_count: u64,
    unknown_file_count: u64,
    manifest_healthy: bool,
    error_count: u64,
    last_cleanup_at_sec: Option<u64>,
    categories: Vec<CacheCategoryStatus>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteCacheRequest {
    action: String,
    max_age_days: Option<u64>,
    max_size_bytes: Option<u64>,
    cleanup_threshold_percent: Option<u64>,
    min_free_disk_bytes: Option<u64>,
    #[serde(default)]
    active_paths: Vec<String>,
    #[serde(default)]
    protected_media_paths: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeleteCachePreview {
    file_count: u64,
    recoverable_bytes: u64,
    skipped_in_use_count: u64,
    skipped_unknown_count: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeleteCacheResult {
    deleted_count: u64,
    deleted_bytes: u64,
    skipped_in_use_count: u64,
    skipped_unknown_count: u64,
    errors: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChangeCacheDirResult {
    cache_dir: String,
    moved_count: u64,
    moved_bytes: u64,
    skipped_count: u64,
    recreated: bool,
}

fn now_epoch_sec() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn normalize_path_key(p: &Path) -> String {
    let raw = p.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        raw.to_ascii_lowercase()
    } else {
        raw
    }
}

fn category_label(id: &str) -> &'static str {
    match id {
        "thumbnails" => "Video Thumbnail Cache",
        "waveforms" => "Audio Waveform Cache",
        "decoded_frames" => "Decoded Frame Cache",
        "proxies" => "Proxy Media Cache",
        "preview_cache" => "Timeline Preview Cache",
        "render_cache" => "Background Render Cache",
        "metadata" => "Media Metadata Cache",
        _ => "Cache",
    }
}

fn log_cache_error(app: &AppHandle, msg: &str) {
    if let Ok(root) = app_data_root(app) {
        let log_path = root.join(CACHE_ERROR_LOG_FILE);
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_path) {
            let _ = writeln!(f, "[{}] {}", now_epoch_sec(), msg);
        }
    }
}

fn load_cache_config(app: &AppHandle) -> CacheConfig {
    let Ok(root) = app_data_root(app) else {
        return CacheConfig::default();
    };
    let path = root.join(CACHE_CONFIG_FILE);
    read_utf8_capped(&path, 65_536)
        .ok()
        .and_then(|s| serde_json::from_str::<CacheConfig>(&s).ok())
        .unwrap_or_default()
}

fn save_cache_config(app: &AppHandle, cfg: &CacheConfig) -> Result<(), String> {
    let path = app_data_root(app)?.join(CACHE_CONFIG_FILE);
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Failed to serialize cache config: {e}"))?;
    write_atomic_utf8(&path, &json)
}

fn default_cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Could not resolve app cache directory: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create app cache directory: {e}"))?;
    Ok(dir)
}

fn ensure_cache_subdirs(root: &Path) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|e| format!("Could not create cache root: {e}"))?;
    for cat in CACHE_CATEGORIES {
        let sub = root.join(cat);
        fs::create_dir_all(&sub)
            .map_err(|e| format!("Could not create cache folder '{cat}': {e}"))?;
    }
    Ok(())
}

fn validate_custom_cache_dir(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Cache directory path cannot be empty.".into());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("Cache directory must be an absolute path.".into());
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Cache directory cannot contain '..' segments.".into());
    }
    // Reject drive roots or filesystem root
    if path.parent().is_none() {
        return Err("Please choose a dedicated subfolder, not a drive root.".into());
    }
    let lower = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    let blocked_prefixes = [
        "c:/windows",
        "c:/program files",
        "c:/program files (x86)",
        "c:/system volume information",
        "/etc",
        "/usr",
        "/bin",
        "/sbin",
        "/var",
        "/sys",
        "/proc",
        "/system",
        "/library",
    ];
    for prefix in blocked_prefixes {
        if lower == prefix || lower.starts_with(&format!("{prefix}/")) {
            return Err("System directories cannot be used for CineEditor cache.".into());
        }
    }
    fs::create_dir_all(&path)
        .map_err(|e| format!("Cannot create or access selected cache directory: {e}"))?;
    // Verify write permission with a tiny self-cleaning probe file
    let probe = path.join(".cineeditor_write_probe.tmp");
    {
        let mut f = File::create(&probe)
            .map_err(|e| format!("Selected cache directory is not writable: {e}"))?;
        f.write_all(b"ok")
            .map_err(|e| format!("Cannot write to selected cache directory: {e}"))?;
    }
    let _ = fs::remove_file(&probe);
    fs::canonicalize(&path).or(Ok(path))
}

fn active_cache_root(app: &AppHandle) -> Result<(PathBuf, bool), String> {
    let default_dir = default_cache_root(app)?;
    let cfg = load_cache_config(app);
    if let Some(custom) = cfg.custom_cache_dir {
        let p = PathBuf::from(&custom);
        if p.is_absolute() && p.exists() && p.is_dir() {
            let _ = ensure_cache_subdirs(&p);
            return Ok((p, true));
        }
        log_cache_error(
            app,
            &format!("Configured cache dir unavailable ({custom}); using default cache dir."),
        );
    }
    ensure_cache_subdirs(&default_dir)?;
    Ok((default_dir, false))
}

fn load_cache_manifest(app: &AppHandle, root: &Path) -> (CacheManifest, bool) {
    let path = root.join(CACHE_MANIFEST_FILE);
    if !path.exists() {
        return (CacheManifest::default(), true);
    }
    match read_utf8_capped(&path, 8 * 1024 * 1024)
        .and_then(|s| serde_json::from_str::<CacheManifest>(&s).map_err(|e| e.to_string()))
    {
        Ok(m) if m.app == "CineEditor" && m.version == 1 => (m, true),
        Ok(_) => {
            log_cache_error(app, "Cache manifest version/owner mismatch; rebuilding empty manifest.");
            (CacheManifest::default(), false)
        }
        Err(err) => {
            log_cache_error(app, &format!("Corrupted cache manifest detected: {err}"));
            let quarantine = root.join(format!("cineeditor-manifest-corrupt-{}.bak", now_epoch_sec()));
            let _ = fs::rename(&path, &quarantine);
            (CacheManifest::default(), false)
        }
    }
}

fn save_cache_manifest(root: &Path, manifest: &CacheManifest) -> Result<(), String> {
    let path = root.join(CACHE_MANIFEST_FILE);
    let json = serde_json::to_string_pretty(manifest)
        .map_err(|e| format!("Failed to serialize cache manifest: {e}"))?;
    write_atomic_utf8(&path, &json)
}

fn is_temp_cache_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".cineeditor.tmp") || (lower.starts_with('.') && lower.ends_with(".tmp.webm"))
        || (lower.starts_with('.') && lower.ends_with(".tmp.mp4"))
}

fn is_positively_identified_cache_file(
    manifest: &CacheManifest,
    category: &str,
    file_name: &str,
) -> bool {
    let key = format!("{category}/{file_name}");
    if manifest.entries.contains_key(&key) {
        return true;
    }
    if is_temp_cache_name(file_name) {
        return true;
    }
    let lower = file_name.to_ascii_lowercase();
    KNOWN_CACHE_PREFIXES.iter().any(|p| lower.starts_with(p))
}

#[cfg(target_os = "windows")]
fn read_disk_space(path: &Path) -> (Option<u64>, Option<u64>) {
    use std::os::windows::ffi::OsStrExt;
    extern "system" {
        fn GetDiskFreeSpaceExW(
            lp_directory_name: *const u16,
            lp_free_bytes_available_to_caller: *mut u64,
            lp_total_number_of_bytes: *mut u64,
            lp_total_number_of_free_bytes: *mut u64,
        ) -> i32;
    }
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut free_avail: u64 = 0;
    let mut total: u64 = 0;
    let mut total_free: u64 = 0;
    let ok = unsafe {
        GetDiskFreeSpaceExW(wide.as_ptr(), &mut free_avail, &mut total, &mut total_free) != 0
    };
    if ok {
        (Some(free_avail), Some(total))
    } else {
        (None, None)
    }
}

#[cfg(not(target_os = "windows"))]
fn read_disk_space(path: &Path) -> (Option<u64>, Option<u64>) {
    let Ok(out) = Command::new("df").arg("-k").arg("-P").arg(path).output() else {
        return (None, None);
    };
    if !out.status.success() {
        return (None, None);
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let Some(line) = text.lines().nth(1) else {
        return (None, None);
    };
    let cols: Vec<&str> = line.split_whitespace().collect();
    if cols.len() < 4 {
        return (None, None);
    }
    let total = cols[1].parse::<u64>().ok().map(|kb| kb.saturating_mul(1024));
    let avail = cols[3].parse::<u64>().ok().map(|kb| kb.saturating_mul(1024));
    (avail, total)
}

fn proxy_cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    let (root, _) = active_cache_root(app)?;
    let dir = root.join("proxies");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create proxy cache directory: {e}"))?;
    Ok(dir)
}

fn count_error_log_lines(app: &AppHandle) -> u64 {
    let Ok(root) = app_data_root(app) else {
        return 0;
    };
    let path = root.join(CACHE_ERROR_LOG_FILE);
    read_utf8_capped(&path, 512 * 1024)
        .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count() as u64)
        .unwrap_or(0)
}

struct ScannedCacheFile {
    category: String,
    file_name: String,
    path: PathBuf,
    size_bytes: u64,
    modified_sec: u64,
    is_temp: bool,
    identified: bool,
    in_use: bool,
}

fn scan_cache_files(
    root: &Path,
    manifest: &CacheManifest,
    active_paths: &[String],
    protected_media_paths: &[String],
) -> Vec<ScannedCacheFile> {
    let mut protected = std::collections::HashSet::new();
    for p in active_paths {
        protected.insert(normalize_path_key(Path::new(p)));
    }
    for p in protected_media_paths {
        protected.insert(normalize_path_key(Path::new(p)));
    }
    let mut results = Vec::new();
    for cat in CACHE_CATEGORIES {
        let dir = root.join(cat);
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(sym_meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            // Never traverse or delete symlinks
            if sym_meta.file_type().is_symlink() || !sym_meta.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().to_string();
            let modified_sec = sym_meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let identified = is_positively_identified_cache_file(manifest, cat, &file_name);
            let norm = normalize_path_key(&path);
            let in_use = protected.contains(&norm)
                || protected.iter().any(|p| !p.is_empty() && p.ends_with(&format!("/{file_name}")));
            results.push(ScannedCacheFile {
                category: (*cat).to_string(),
                file_name: file_name.clone(),
                path,
                size_bytes: sym_meta.len(),
                modified_sec,
                is_temp: is_temp_cache_name(&file_name),
                identified,
                in_use,
            });
        }
    }
    results
}

fn select_files_for_cleanup(
    files: &[ScannedCacheFile],
    req: &DeleteCacheRequest,
    free_disk_bytes: Option<u64>,
) -> (Vec<usize>, u64, u64) {
    let now = now_epoch_sec();
    let max_age_sec = req.max_age_days.unwrap_or(30).max(1).saturating_mul(86_400);
    let mut selected = Vec::new();
    let mut skipped_in_use = 0u64;
    let mut skipped_unknown = 0u64;

    match req.action.as_str() {
        "thumbnails" => {
            for (i, f) in files.iter().enumerate() {
                if f.category != "thumbnails" {
                    continue;
                }
                if !f.identified {
                    skipped_unknown += 1;
                } else if f.in_use {
                    skipped_in_use += 1;
                } else {
                    selected.push(i);
                }
            }
        }
        "waveforms" => {
            for (i, f) in files.iter().enumerate() {
                if f.category != "waveforms" {
                    continue;
                }
                if !f.identified {
                    skipped_unknown += 1;
                } else if f.in_use {
                    skipped_in_use += 1;
                } else {
                    selected.push(i);
                }
            }
        }
        "preview" => {
            for (i, f) in files.iter().enumerate() {
                if f.category != "preview_cache"
                    && f.category != "render_cache"
                    && f.category != "decoded_frames"
                {
                    continue;
                }
                if !f.identified {
                    skipped_unknown += 1;
                } else if f.in_use {
                    skipped_in_use += 1;
                } else {
                    selected.push(i);
                }
            }
        }
        "expired" => {
            for (i, f) in files.iter().enumerate() {
                let temp_expired = f.is_temp && now.saturating_sub(f.modified_sec) > 3600;
                let age_expired = now.saturating_sub(f.modified_sec) > max_age_sec;
                if !temp_expired && !age_expired {
                    continue;
                }
                if !f.identified {
                    skipped_unknown += 1;
                } else if f.in_use {
                    skipped_in_use += 1;
                } else {
                    selected.push(i);
                }
            }
        }
        "unused" => {
            for (i, f) in files.iter().enumerate() {
                if !f.identified {
                    skipped_unknown += 1;
                } else if f.in_use {
                    skipped_in_use += 1;
                } else {
                    selected.push(i);
                }
            }
        }
        "size_limit" => {
            let max_bytes = req.max_size_bytes.unwrap_or(512 * 1024 * 1024);
            let pct = req.cleanup_threshold_percent.unwrap_or(85).clamp(50, 100);
            let target_bytes = max_bytes.saturating_mul(pct) / 100;
            let total_identified: u64 = files
                .iter()
                .filter(|f| f.identified)
                .map(|f| f.size_bytes)
                .sum();
            let disk_shortfall = match (req.min_free_disk_bytes, free_disk_bytes) {
                (Some(min_free), Some(avail)) if avail < min_free => min_free - avail,
                _ => 0,
            };
            let need_free_size = total_identified.saturating_sub(target_bytes);
            let mut remaining_to_free = need_free_size.max(disk_shortfall);
            if remaining_to_free > 0 {
                let mut candidates: Vec<usize> = files
                    .iter()
                    .enumerate()
                    .filter(|(_, f)| {
                        if !f.identified {
                            skipped_unknown += 1;
                            false
                        } else if f.in_use {
                            skipped_in_use += 1;
                            false
                        } else {
                            true
                        }
                    })
                    .map(|(i, _)| i)
                    .collect();
                // Oldest temp/unused files evicted first
                candidates.sort_by_key(|&i| (if files[i].is_temp { 0u8 } else { 1u8 }, files[i].modified_sec));
                for idx in candidates {
                    if remaining_to_free == 0 {
                        break;
                    }
                    selected.push(idx);
                    remaining_to_free = remaining_to_free.saturating_sub(files[idx].size_bytes);
                }
            }
        }
        _ => {
            // "all" safely removable cache files
            for (i, f) in files.iter().enumerate() {
                if !f.identified {
                    skipped_unknown += 1;
                } else if f.in_use {
                    skipped_in_use += 1;
                } else {
                    selected.push(i);
                }
            }
        }
    }

    (selected, skipped_in_use, skipped_unknown)
}

fn tool_exe_name(tool: &str) -> String {
    if cfg!(windows) {
        format!("{tool}.exe")
    } else {
        tool.to_string()
    }
}

fn resolve_tool_path(app: &AppHandle, tool: &str) -> PathBuf {
    let exe_name = tool_exe_name(tool);
    // 1. User-selected custom FFmpeg/FFprobe path saved in cache_config.json
    let cfg = load_cache_config(app);
    if let Some(custom) = cfg.custom_ffmpeg_path {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_file() {
                if tool == "ffmpeg" {
                    return p;
                }
                if let Some(parent) = p.parent() {
                    let sibling = parent.join(&exe_name);
                    if sibling.is_file() {
                        return sibling;
                    }
                }
            } else if p.is_dir() {
                let candidate = p.join(&exe_name);
                if candidate.is_file() {
                    return candidate;
                }
            }
        }
    }

    // 2. Bundled next to CineEditor.exe or inside bin/resources folders
    if let Ok(current_exe) = std::env::current_exe() {
        if let Some(exe_dir) = current_exe.parent() {
            let exe_candidates = [
                exe_dir.join(&exe_name),
                exe_dir.join("bin").join(&exe_name),
                exe_dir.join("resources").join(&exe_name),
                exe_dir.join("resources").join("bin").join(&exe_name),
            ];
            for cand in exe_candidates {
                if cand.is_file() {
                    return cand;
                }
            }
        }
    }

    // 3. Tauri bundled resource_dir()
    if let Ok(res_dir) = app.path().resource_dir() {
        let res_candidates = [
            res_dir.join("bin").join(&exe_name),
            res_dir.join(&exe_name),
        ];
        for cand in res_candidates {
            if cand.is_file() {
                return cand;
            }
        }
    }

    // 4. Common Windows installation folders (Winget, Chocolatey, Scoop, manual C:\ffmpeg\bin)
    #[cfg(target_os = "windows")]
    {
        let mut common_dirs: Vec<PathBuf> = vec![
            PathBuf::from(r"C:\ffmpeg\bin"),
            PathBuf::from(r"C:\Program Files\ffmpeg\bin"),
            PathBuf::from(r"C:\Program Files (x86)\ffmpeg\bin"),
        ];
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let l = PathBuf::from(local);
            common_dirs.push(l.join("ffmpeg").join("bin"));
            common_dirs.push(l.join("Microsoft").join("WinGet").join("Links"));
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            common_dirs.push(PathBuf::from(profile).join("scoop").join("shims"));
        }
        if let Some(choco) = std::env::var_os("ChocolateyInstall") {
            common_dirs.push(PathBuf::from(choco).join("bin"));
        }
        for dir in common_dirs {
            let cand = dir.join(&exe_name);
            if cand.is_file() {
                return cand;
            }
        }
    }

    // 5. Fallback to PATH lookup
    PathBuf::from(tool)
}

fn new_tool_command(app: &AppHandle, tool: &str) -> Command {
    let mut cmd = Command::new(resolve_tool_path(app, tool));
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn detect_tool_version(app: &AppHandle, tool: &str) -> Option<String> {
    let out = new_tool_command(app, tool).arg("-version").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    text.lines().next().map(|s| s.trim().to_string())
}

#[tauri::command]
fn set_custom_ffmpeg_path(app: AppHandle, path: Option<String>) -> Result<Option<String>, String> {
    let mut cfg = load_cache_config(&app);
    match path {
        None => {
            cfg.custom_ffmpeg_path = None;
            save_cache_config(&app, &cfg)?;
            Ok(None)
        }
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                cfg.custom_ffmpeg_path = None;
                save_cache_config(&app, &cfg)?;
                return Ok(None);
            }
            let p = PathBuf::from(trimmed);
            let resolved_exe = if p.is_file() {
                p
            } else if p.is_dir() {
                let cand = p.join(tool_exe_name("ffmpeg"));
                if !cand.is_file() {
                    return Err("Selected folder does not contain ffmpeg executable.".into());
                }
                cand
            } else {
                return Err("Selected FFmpeg file or folder does not exist.".into());
            };
            // Verify it actually executes as ffmpeg
            let mut cmd = Command::new(&resolved_exe);
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000);
            }
            let out = cmd
                .arg("-version")
                .output()
                .map_err(|e| format!("Could not execute selected FFmpeg: {e}"))?;
            if !out.status.success() {
                return Err("Selected executable did not respond cleanly to ffmpeg -version.".into());
            }
            let clean = resolved_exe.to_string_lossy().to_string();
            cfg.custom_ffmpeg_path = Some(clean.clone());
            save_cache_config(&app, &cfg)?;
            Ok(Some(clean))
        }
    }
}

#[tauri::command]
fn get_custom_ffmpeg_path(app: AppHandle) -> Option<String> {
    load_cache_config(&app).custom_ffmpeg_path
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
    let ffmpeg_ver = detect_tool_version(&app, "ffmpeg");
    let ffmpeg_path = if ffmpeg_ver.is_some() {
        Some(resolve_tool_path(&app, "ffmpeg").to_string_lossy().to_string())
    } else {
        None
    };
    let ffprobe_ok = detect_tool_version(&app, "ffprobe").is_some();

    Ok(DesktopInfo {
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        app_version: app.package_info().version.to_string(),
        app_data_dir: data_dir.to_string_lossy().to_string(),
        cache_dir: cache_dir.to_string_lossy().to_string(),
        proxy_cache_dir: proxy_dir.to_string_lossy().to_string(),
        ffmpeg_available: ffmpeg_ver.is_some(),
        ffmpeg_version: ffmpeg_ver,
        ffmpeg_path,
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
fn probe_media_ffprobe(app: AppHandle, path: String) -> Result<MediaProbeResult, String> {
    let target = PathBuf::from(&path);
    if !target.exists() || !target.is_file() {
        return Err("Media file not found.".into());
    }
    if !has_allowed_extension(&target, ALLOWED_MEDIA_EXTS) {
        return Err("Unsupported media extension.".into());
    }
    let file_size = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);

    let output = new_tool_command(&app, "ffprobe")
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

fn run_ffmpeg_list(app: &AppHandle, args: &[&str]) -> Option<String> {
    let out = new_tool_command(app, "ffmpeg").args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).to_string())
}

#[tauri::command]
fn detect_hw_accel(app: AppHandle) -> HwAccelReport {
    let Some(hw_out) = run_ffmpeg_list(&app, &["-hide_banner", "-hwaccels"]) else {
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
    if let Some(dec_out) = run_ffmpeg_list(&app, &["-hide_banner", "-decoders"]) {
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
    if let Some(enc_out) = run_ffmpeg_list(&app, &["-hide_banner", "-encoders"]) {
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
    let (root, _) = active_cache_root(&app)?;
    let (mut manifest, _) = load_cache_manifest(&app, &root);
    let dir = root.join("render_cache");
    if !dir.exists() {
        return Ok(0);
    }
    let mut freed = 0u64;
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                let name = entry.file_name().to_string_lossy().to_string();
                if is_positively_identified_cache_file(&manifest, "render_cache", &name) {
                    if let Ok(meta) = fs::metadata(&path) {
                        freed = freed.saturating_add(meta.len());
                    }
                    if fs::remove_file(&path).is_ok() {
                        manifest.entries.remove(&format!("render_cache/{name}"));
                    }
                }
            }
        }
    }
    let _ = save_cache_manifest(&root, &manifest);
    Ok(freed)
}

#[tauri::command]
fn get_media_cache_status(
    app: AppHandle,
    active_paths: Vec<String>,
) -> Result<MediaCacheStatus, String> {
    let default_dir = default_cache_root(&app)?;
    let (root, is_custom) = active_cache_root(&app)?;
    let cfg = load_cache_config(&app);
    let (manifest, manifest_healthy) = load_cache_manifest(&app, &root);
    let (free_disk_bytes, total_disk_bytes) = read_disk_space(&root);
    let files = scan_cache_files(&root, &manifest, &active_paths, &[]);

    let mut categories = Vec::new();
    let mut total_bytes = 0u64;
    let mut recoverable_bytes = 0u64;
    let mut file_count = 0u64;
    let mut temp_file_count = 0u64;
    let mut unknown_file_count = 0u64;

    for cat in CACHE_CATEGORIES {
        let mut cat_bytes = 0u64;
        let mut cat_count = 0u64;
        let mut cat_temp = 0u64;
        for f in files.iter().filter(|f| f.category == *cat) {
            if !f.identified {
                unknown_file_count += 1;
                continue;
            }
            cat_bytes = cat_bytes.saturating_add(f.size_bytes);
            cat_count += 1;
            if f.is_temp {
                cat_temp += 1;
            }
            if !f.in_use {
                recoverable_bytes = recoverable_bytes.saturating_add(f.size_bytes);
            }
        }
        total_bytes = total_bytes.saturating_add(cat_bytes);
        file_count += cat_count;
        temp_file_count += cat_temp;
        categories.push(CacheCategoryStatus {
            id: (*cat).to_string(),
            label: category_label(cat).to_string(),
            size_bytes: cat_bytes,
            file_count: cat_count,
            temp_file_count: cat_temp,
        });
    }

    Ok(MediaCacheStatus {
        cache_dir: root.to_string_lossy().to_string(),
        default_cache_dir: default_dir.to_string_lossy().to_string(),
        is_custom_dir: is_custom,
        free_disk_bytes,
        total_disk_bytes,
        total_bytes,
        recoverable_bytes,
        file_count,
        temp_file_count,
        unknown_file_count,
        manifest_healthy,
        error_count: count_error_log_lines(&app),
        last_cleanup_at_sec: cfg.last_cleanup_at_sec,
        categories,
    })
}

#[tauri::command]
fn preview_media_cache_cleanup(
    app: AppHandle,
    req: DeleteCacheRequest,
) -> Result<DeleteCachePreview, String> {
    let (root, _) = active_cache_root(&app)?;
    let (manifest, _) = load_cache_manifest(&app, &root);
    let (free_disk_bytes, _) = read_disk_space(&root);
    let files = scan_cache_files(&root, &manifest, &req.active_paths, &req.protected_media_paths);
    let (selected, skipped_in_use_count, skipped_unknown_count) =
        select_files_for_cleanup(&files, &req, free_disk_bytes);
    let recoverable_bytes = selected
        .iter()
        .fold(0u64, |acc, &i| acc.saturating_add(files[i].size_bytes));
    Ok(DeleteCachePreview {
        file_count: selected.len() as u64,
        recoverable_bytes,
        skipped_in_use_count,
        skipped_unknown_count,
    })
}

#[tauri::command]
fn delete_media_cache(
    app: AppHandle,
    req: DeleteCacheRequest,
) -> Result<DeleteCacheResult, String> {
    let (root, _) = active_cache_root(&app)?;
    let canonical_root = fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
    let (mut manifest, _) = load_cache_manifest(&app, &root);
    let (free_disk_bytes, _) = read_disk_space(&root);
    let files = scan_cache_files(&root, &manifest, &req.active_paths, &req.protected_media_paths);
    let (selected, mut skipped_in_use_count, skipped_unknown_count) =
        select_files_for_cleanup(&files, &req, free_disk_bytes);

    let mut deleted_count = 0u64;
    let mut deleted_bytes = 0u64;
    let mut errors = Vec::new();

    for idx in selected {
        let f = &files[idx];
        // Final canonical containment safety check before removing any file
        let Ok(canon_file) = fs::canonicalize(&f.path) else {
            continue;
        };
        if !canon_file.starts_with(&canonical_root) {
            errors.push(format!("Blocked out-of-root delete attempt: {}", f.file_name));
            log_cache_error(&app, &format!("Blocked out-of-root delete attempt: {}", f.file_name));
            continue;
        }
        match fs::remove_file(&canon_file) {
            Ok(_) => {
                deleted_count += 1;
                deleted_bytes = deleted_bytes.saturating_add(f.size_bytes);
                manifest.entries.remove(&format!("{}/{}", f.category, f.file_name));
            }
            Err(e) => {
                // On Windows, locked/in-use files return sharing violation errors; skip safely
                skipped_in_use_count += 1;
                let msg = format!("Skipped {}: {e}", f.file_name);
                log_cache_error(&app, &msg);
                errors.push(msg);
            }
        }
    }

    let _ = save_cache_manifest(&root, &manifest);
    let mut cfg = load_cache_config(&app);
    cfg.last_cleanup_at_sec = Some(now_epoch_sec());
    let _ = save_cache_config(&app, &cfg);

    Ok(DeleteCacheResult {
        deleted_count,
        deleted_bytes,
        skipped_in_use_count,
        skipped_unknown_count,
        errors,
    })
}

#[tauri::command]
fn change_media_cache_dir(
    app: AppHandle,
    new_dir: String,
    mode: String,
) -> Result<ChangeCacheDirResult, String> {
    let target = validate_custom_cache_dir(&new_dir)?;
    ensure_cache_subdirs(&target)?;

    let (old_root, _) = active_cache_root(&app)?;
    if normalize_path_key(&old_root) == normalize_path_key(&target) {
        return Ok(ChangeCacheDirResult {
            cache_dir: target.to_string_lossy().to_string(),
            moved_count: 0,
            moved_bytes: 0,
            skipped_count: 0,
            recreated: mode != "move",
        });
    }

    let mut moved_count = 0u64;
    let mut moved_bytes = 0u64;
    let mut skipped_count = 0u64;
    let recreate_only = mode != "move";

    if !recreate_only {
        let (old_manifest, _) = load_cache_manifest(&app, &old_root);
        let (mut new_manifest, _) = load_cache_manifest(&app, &target);
        let files = scan_cache_files(&old_root, &old_manifest, &[], &[]);
        for f in files {
            if !f.identified {
                skipped_count += 1;
                continue;
            }
            let dest = target.join(&f.category).join(&f.file_name);
            // Copy -> verify size -> remove source so cross-drive moves are crash-safe
            match fs::copy(&f.path, &dest) {
                Ok(copied_len) if copied_len == f.size_bytes => {
                    let _ = fs::remove_file(&f.path);
                    if f.category == "proxies" {
                        let _ = app.asset_protocol_scope().allow_file(&dest);
                    }
                    let key = format!("{}/{}", f.category, f.file_name);
                    if let Some(entry) = old_manifest.entries.get(&key) {
                        new_manifest.entries.insert(key, entry.clone());
                    }
                    moved_count += 1;
                    moved_bytes = moved_bytes.saturating_add(f.size_bytes);
                }
                Ok(_) => {
                    let _ = fs::remove_file(&dest);
                    skipped_count += 1;
                    log_cache_error(&app, &format!("Size mismatch moving cache file: {}", f.file_name));
                }
                Err(e) => {
                    skipped_count += 1;
                    log_cache_error(&app, &format!("Failed moving cache file {}: {e}", f.file_name));
                }
            }
        }
        let _ = save_cache_manifest(&target, &new_manifest);
    }

    let mut cfg = load_cache_config(&app);
    let default_dir = default_cache_root(&app)?;
    cfg.custom_cache_dir = if normalize_path_key(&target) == normalize_path_key(&default_dir) {
        None
    } else {
        Some(target.to_string_lossy().to_string())
    };
    save_cache_config(&app, &cfg)?;

    Ok(ChangeCacheDirResult {
        cache_dir: target.to_string_lossy().to_string(),
        moved_count,
        moved_bytes,
        skipped_count,
        recreated: recreate_only,
    })
}

#[tauri::command]
fn open_cache_dir_in_explorer(app: AppHandle) -> Result<(), String> {
    let (root, _) = active_cache_root(&app)?;
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(&root)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&root)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&root)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
        return Ok(());
    }
}

#[tauri::command]
fn get_cache_error_log(app: AppHandle) -> Result<String, String> {
    let path = app_data_root(&app)?.join(CACHE_ERROR_LOG_FILE);
    if !path.exists() {
        return Ok(String::new());
    }
    let text = read_utf8_capped(&path, 512 * 1024)?;
    let lines: Vec<&str> = text.lines().collect();
    let start = lines.len().saturating_sub(40);
    Ok(lines[start..].join("\n"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SystemMemoryInfo {
    available: bool,
    source: String,
    total_bytes: u64,
    available_bytes: u64,
    used_bytes: u64,
    memory_load_percent: u32,
    process_working_set_bytes: Option<u64>,
    process_private_bytes: Option<u64>,
    total_page_file_bytes: Option<u64>,
    available_page_file_bytes: Option<u64>,
}

#[cfg(target_os = "windows")]
fn read_native_memory_info() -> SystemMemoryInfo {
    use std::mem::size_of;

    #[repr(C)]
    struct MemoryStatusEx {
        dw_length: u32,
        dw_memory_load: u32,
        ull_total_phys: u64,
        ull_avail_phys: u64,
        ull_total_page_file: u64,
        ull_avail_page_file: u64,
        ull_total_virtual: u64,
        ull_avail_virtual: u64,
        ull_avail_extended_virtual: u64,
    }

    #[repr(C)]
    struct ProcessMemoryCountersEx {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
        private_usage: usize,
    }

    extern "system" {
        fn GlobalMemoryStatusEx(lp_buffer: *mut MemoryStatusEx) -> i32;
        fn GetCurrentProcess() -> *mut std::ffi::c_void;
        fn K32GetProcessMemoryInfo(
            process: *mut std::ffi::c_void,
            ppsmem_counters: *mut ProcessMemoryCountersEx,
            cb: u32,
        ) -> i32;
    }

    // Read-only Win32 memory queries — never locks or allocates physical RAM
    let mut mem = MemoryStatusEx {
        dw_length: size_of::<MemoryStatusEx>() as u32,
        dw_memory_load: 0,
        ull_total_phys: 0,
        ull_avail_phys: 0,
        ull_total_page_file: 0,
        ull_avail_page_file: 0,
        ull_total_virtual: 0,
        ull_avail_virtual: 0,
        ull_avail_extended_virtual: 0,
    };

    let sys_ok = unsafe { GlobalMemoryStatusEx(&mut mem) != 0 };
    if !sys_ok || mem.ull_total_phys == 0 {
        return SystemMemoryInfo {
            available: false,
            source: "unavailable".into(),
            total_bytes: 0,
            available_bytes: 0,
            used_bytes: 0,
            memory_load_percent: 0,
            process_working_set_bytes: None,
            process_private_bytes: None,
            total_page_file_bytes: None,
            available_page_file_bytes: None,
        };
    }

    let mut counters = ProcessMemoryCountersEx {
        cb: size_of::<ProcessMemoryCountersEx>() as u32,
        page_fault_count: 0,
        peak_working_set_size: 0,
        working_set_size: 0,
        quota_peak_paged_pool_usage: 0,
        quota_paged_pool_usage: 0,
        quota_peak_non_paged_pool_usage: 0,
        quota_non_paged_pool_usage: 0,
        pagefile_usage: 0,
        peak_pagefile_usage: 0,
        private_usage: 0,
    };
    let proc_ok = unsafe {
        K32GetProcessMemoryInfo(
            GetCurrentProcess(),
            &mut counters,
            size_of::<ProcessMemoryCountersEx>() as u32,
        ) != 0
    };

    let used_bytes = mem.ull_total_phys.saturating_sub(mem.ull_avail_phys);
    SystemMemoryInfo {
        available: true,
        source: "windows_api".into(),
        total_bytes: mem.ull_total_phys,
        available_bytes: mem.ull_avail_phys,
        used_bytes,
        memory_load_percent: mem.dw_memory_load.min(100),
        process_working_set_bytes: if proc_ok {
            Some(counters.working_set_size as u64)
        } else {
            None
        },
        process_private_bytes: if proc_ok {
            Some(counters.private_usage as u64)
        } else {
            None
        },
        total_page_file_bytes: Some(mem.ull_total_page_file),
        available_page_file_bytes: Some(mem.ull_avail_page_file),
    }
}

#[cfg(target_os = "linux")]
fn read_native_memory_info() -> SystemMemoryInfo {
    let parse_kb = |content: &str, key: &str| -> Option<u64> {
        for line in content.lines() {
            if let Some(rest) = line.strip_prefix(key) {
                let num = rest.split_whitespace().next()?;
                return num.parse::<u64>().ok().map(|kb| kb.saturating_mul(1024));
            }
        }
        None
    };

    let meminfo = match fs::read_to_string("/proc/meminfo") {
        Ok(s) => s,
        Err(_) => {
            return SystemMemoryInfo {
                available: false,
                source: "unavailable".into(),
                total_bytes: 0,
                available_bytes: 0,
                used_bytes: 0,
                memory_load_percent: 0,
                process_working_set_bytes: None,
                process_private_bytes: None,
                total_page_file_bytes: None,
                available_page_file_bytes: None,
            };
        }
    };

    let total = parse_kb(&meminfo, "MemTotal:").unwrap_or(0);
    if total == 0 {
        return SystemMemoryInfo {
            available: false,
            source: "unavailable".into(),
            total_bytes: 0,
            available_bytes: 0,
            used_bytes: 0,
            memory_load_percent: 0,
            process_working_set_bytes: None,
            process_private_bytes: None,
            total_page_file_bytes: None,
            available_page_file_bytes: None,
        };
    }
    let avail = parse_kb(&meminfo, "MemAvailable:")
        .or_else(|| parse_kb(&meminfo, "MemFree:"))
        .unwrap_or(0);
    let used = total.saturating_sub(avail);
    let load = ((used as f64 / total as f64) * 100.0).round().clamp(0.0, 100.0) as u32;
    let status = fs::read_to_string("/proc/self/status").unwrap_or_default();
    let rss = parse_kb(&status, "VmRSS:");
    let data = parse_kb(&status, "VmData:");

    SystemMemoryInfo {
        available: true,
        source: "linux_proc".into(),
        total_bytes: total,
        available_bytes: avail,
        used_bytes: used,
        memory_load_percent: load,
        process_working_set_bytes: rss,
        process_private_bytes: data,
        total_page_file_bytes: parse_kb(&meminfo, "SwapTotal:"),
        available_page_file_bytes: parse_kb(&meminfo, "SwapFree:"),
    }
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn read_native_memory_info() -> SystemMemoryInfo {
    SystemMemoryInfo {
        available: false,
        source: "unavailable".into(),
        total_bytes: 0,
        available_bytes: 0,
        used_bytes: 0,
        memory_load_percent: 0,
        process_working_set_bytes: None,
        process_private_bytes: None,
        total_page_file_bytes: None,
        available_page_file_bytes: None,
    }
}

#[tauri::command]
fn get_system_memory_info() -> SystemMemoryInfo {
    read_native_memory_info()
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
        let caps = detect_hw_accel(app.clone());
        if caps.ffmpeg_available && caps.hw_encoders.iter().any(|e| e == "h264_qsv" || e == "h264_mf") {
            let hw_encoder = if caps.hw_encoders.iter().any(|e| e == "h264_qsv") {
                "h264_qsv"
            } else {
                "h264_mf"
            };
            let hw_out_path = out_path.with_extension("mp4");
            let hw_tmp = proxy_cache_root(&app)?.join(format!(".{safe_name}.hw.tmp.mp4"));
            if let Ok(st) = new_tool_command(&app, "ffmpeg")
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
    let status = new_tool_command(&app, "ffmpeg")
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
    app: AppHandle,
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

    let mut cmd = new_tool_command(&app, "ffmpeg");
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportCapabilitiesReport {
    ffmpeg_available: bool,
    ffmpeg_version: Option<String>,
    ffmpeg_path: Option<String>,
    ffprobe_available: bool,
    encoders: Vec<String>,
    has_libx264: bool,
    has_libx265: bool,
    has_aac: bool,
    has_libvpx: bool,
    has_libvpx_vp9: bool,
    has_libopus: bool,
    hw_h264_encoders: Vec<String>,
    hw_hevc_encoders: Vec<String>,
}

#[tauri::command]
fn probe_export_capabilities(app: AppHandle) -> ExportCapabilitiesReport {
    let ffmpeg_version = detect_tool_version(&app, "ffmpeg");
    let ffmpeg_path = if ffmpeg_version.is_some() {
        Some(resolve_tool_path(&app, "ffmpeg").to_string_lossy().to_string())
    } else {
        None
    };
    let ffprobe_available = detect_tool_version(&app, "ffprobe").is_some();
    if ffmpeg_version.is_none() {
        return ExportCapabilitiesReport {
            ffmpeg_available: false,
            ffmpeg_version: None,
            ffmpeg_path: None,
            ffprobe_available,
            encoders: vec![],
            has_libx264: false,
            has_libx265: false,
            has_aac: false,
            has_libvpx: false,
            has_libvpx_vp9: false,
            has_libopus: false,
            hw_h264_encoders: vec![],
            hw_hevc_encoders: vec![],
        };
    }

    let mut encoders = Vec::new();
    if let Some(enc_out) = run_ffmpeg_list(&app, &["-hide_banner", "-encoders"]) {
        for line in enc_out.lines() {
            let trimmed = line.trim();
            // Format: " V..... libx264 ..." or " A..... aac ..."
            let mut parts = trimmed.split_whitespace();
            let Some(flags) = parts.next() else { continue };
            if flags.len() != 6 || !(flags.starts_with('V') || flags.starts_with('A')) {
                continue;
            }
            if let Some(name) = parts.next() {
                if !name.is_empty() && name != "=" {
                    encoders.push(name.to_string());
                }
            }
        }
    }

    let has = |target: &str| encoders.iter().any(|e| e == target);
    let hw_h264_candidates = ["h264_qsv", "h264_mf", "h264_nvenc", "h264_amf"];
    let hw_hevc_candidates = ["hevc_qsv", "hevc_mf", "hevc_nvenc", "hevc_amf"];

    let hw_h264_encoders: Vec<String> = hw_h264_candidates
        .iter()
        .filter(|e| has(e))
        .map(|e| e.to_string())
        .collect();
    let hw_hevc_encoders: Vec<String> = hw_hevc_candidates
        .iter()
        .filter(|e| has(e))
        .map(|e| e.to_string())
        .collect();

    ExportCapabilitiesReport {
        ffmpeg_available: true,
        ffmpeg_version,
        ffmpeg_path,
        ffprobe_available,
        has_libx264: has("libx264"),
        has_libx265: has("libx265"),
        has_aac: has("aac"),
        has_libvpx: has("libvpx"),
        has_libvpx_vp9: has("libvpx-vp9"),
        has_libopus: has("libopus"),
        hw_h264_encoders,
        hw_hevc_encoders,
        encoders: encoders
            .into_iter()
            .filter(|e| {
                matches!(
                    e.as_str(),
                    "libx264"
                        | "libx265"
                        | "h264_qsv"
                        | "h264_mf"
                        | "h264_nvenc"
                        | "h264_amf"
                        | "hevc_qsv"
                        | "hevc_mf"
                        | "hevc_nvenc"
                        | "hevc_amf"
                        | "aac"
                        | "libvpx"
                        | "libvpx-vp9"
                        | "libopus"
                )
            })
            .collect(),
    }
}

fn validate_export_filename(raw: &str, ext: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Output filename cannot be empty.".into());
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains("..") {
        return Err("Output filename must not contain path separators or '..'.".into());
    }
    let bad_chars = ['<', '>', ':', '"', '|', '?', '*'];
    if trimmed.chars().any(|c| bad_chars.contains(&c) || (c as u32) < 32) {
        return Err("Output filename contains invalid characters (< > : \" / \\ | ? *).".into());
    }
    if trimmed.ends_with('.') || trimmed.ends_with(' ') {
        return Err("Output filename cannot end with a dot or space.".into());
    }
    let expected_suffix = format!(".{}", ext.to_ascii_lowercase());
    let with_ext = if trimmed.to_ascii_lowercase().ends_with(&expected_suffix) {
        trimmed.to_string()
    } else {
        format!("{trimmed}{expected_suffix}")
    };
    let stem = Path::new(&with_ext)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_uppercase();
    let reserved = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if stem.is_empty() || reserved.contains(&stem.as_str()) {
        return Err("Output filename uses a reserved or empty Windows device name.".into());
    }
    if with_ext.len() > 180 {
        return Err("Output filename is too long (max 180 characters).".into());
    }
    Ok(with_ext)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportDestinationValidation {
    valid: bool,
    error: Option<String>,
    warning: Option<String>,
    normalized_filename: String,
    full_path: String,
    file_exists: bool,
    free_disk_bytes: Option<u64>,
    total_disk_bytes: Option<u64>,
}

#[tauri::command]
fn validate_export_destination(
    folder: String,
    filename: String,
    extension: String,
    estimated_bytes: u64,
) -> ExportDestinationValidation {
    let ext = extension.trim().trim_start_matches('.').to_ascii_lowercase();
    let safe_ext = if ext == "webm" { "webm" } else { "mp4" };

    let norm_name = match validate_export_filename(&filename, safe_ext) {
        Ok(n) => n,
        Err(err) => {
            return ExportDestinationValidation {
                valid: false,
                error: Some(err),
                warning: None,
                normalized_filename: filename,
                full_path: String::new(),
                file_exists: false,
                free_disk_bytes: None,
                total_disk_bytes: None,
            };
        }
    };

    let folder_trimmed = folder.trim();
    if folder_trimmed.is_empty() {
        return ExportDestinationValidation {
            valid: false,
            error: Some("Please select an output folder.".into()),
            warning: None,
            normalized_filename: norm_name,
            full_path: String::new(),
            file_exists: false,
            free_disk_bytes: None,
            total_disk_bytes: None,
        };
    }

    let dir_path = PathBuf::from(folder_trimmed);
    if !dir_path.is_absolute() || dir_path.components().any(|c| matches!(c, Component::ParentDir)) {
        return ExportDestinationValidation {
            valid: false,
            error: Some("Output folder must be a valid absolute path without '..'.".into()),
            warning: None,
            normalized_filename: norm_name,
            full_path: String::new(),
            file_exists: false,
            free_disk_bytes: None,
            total_disk_bytes: None,
        };
    }

    if dir_path.exists() && !dir_path.is_dir() {
        return ExportDestinationValidation {
            valid: false,
            error: Some("The selected output path is not a folder.".into()),
            warning: None,
            normalized_filename: norm_name,
            full_path: String::new(),
            file_exists: false,
            free_disk_bytes: None,
            total_disk_bytes: None,
        };
    }

    // Walk up to closest existing folder to query free disk space safely without mutating disk
    let mut probe_dir = dir_path.as_path();
    while !probe_dir.exists() {
        match probe_dir.parent() {
            Some(p) => probe_dir = p,
            None => break,
        }
    }
    let (free_disk, total_disk) = if probe_dir.exists() {
        read_disk_space(probe_dir)
    } else {
        (None, None)
    };

    let full_path = dir_path.join(&norm_name);
    let file_exists = full_path.exists();

    let min_needed = estimated_bytes.saturating_add(64 * 1024 * 1024); // 64 MB safety headroom
    if let Some(free) = free_disk {
        if estimated_bytes > 0 && free < estimated_bytes.saturating_add(16 * 1024 * 1024) {
            return ExportDestinationValidation {
                valid: false,
                error: Some(format!(
                    "Not enough free disk space in the destination folder ({:.1} MB free, ~{:.1} MB estimated).",
                    free as f64 / (1024.0 * 1024.0),
                    estimated_bytes as f64 / (1024.0 * 1024.0)
                )),
                warning: None,
                normalized_filename: norm_name,
                full_path: full_path.to_string_lossy().to_string(),
                file_exists,
                free_disk_bytes: free_disk,
                total_disk_bytes: total_disk,
            };
        }
    }

    let warning = if let Some(free) = free_disk {
        if estimated_bytes > 0 && free < min_needed {
            Some("Low free disk space in destination folder. Export will keep minimal temp overhead.".into())
        } else if !dir_path.exists() {
            Some("Output folder does not exist yet and will be created when export starts.".into())
        } else {
            None
        }
    } else if !dir_path.exists() {
        Some("Output folder does not exist yet and will be created when export starts.".into())
    } else {
        None
    };

    ExportDestinationValidation {
        valid: true,
        error: None,
        warning,
        normalized_filename: norm_name,
        full_path: full_path.to_string_lossy().to_string(),
        file_exists,
        free_disk_bytes: free_disk,
        total_disk_bytes: total_disk,
    }
}

#[tauri::command]
fn open_folder_in_explorer(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err("Target file or folder no longer exists.".into());
    }
    #[cfg(target_os = "windows")]
    {
        if target.is_file() {
            Command::new("explorer.exe")
                .arg(format!("/select,{}", target.to_string_lossy()))
                .spawn()
                .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        } else {
            Command::new("explorer.exe")
                .arg(&target)
                .spawn()
                .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        }
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        if target.is_file() {
            Command::new("open")
                .args(["-R"])
                .arg(&target)
                .spawn()
                .map_err(|e| format!("Failed to open Finder: {e}"))?;
        } else {
            Command::new("open")
                .arg(&target)
                .spawn()
                .map_err(|e| format!("Failed to open Finder: {e}"))?;
        }
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = if target.is_file() {
            target.parent().unwrap_or(&target)
        } else {
            target.as_path()
        };
        Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
        return Ok(());
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportAudioTempSession {
    session_id: String,
    path: String,
}

#[tauri::command]
fn create_export_audio_temp(
    app: AppHandle,
    state: State<'_, ExportState>,
) -> Result<ExportAudioTempSession, String> {
    let (root, _) = active_cache_root(&app)?;
    let rc_dir = root.join("render_cache");
    fs::create_dir_all(&rc_dir).map_err(|e| format!("Cannot create export temp folder: {e}"))?;

    let mut id_guard = state
        .next_id
        .lock()
        .map_err(|_| "Export state lock poisoned.".to_string())?;
    *id_guard += 1;
    let session_id = format!("aud-{}", *id_guard);
    drop(id_guard);

    let file_name = format!("rc_exp_audio_{}_{}.wav", now_epoch_sec(), session_id);
    let final_path = rc_dir.join(&file_name);
    let temp_path = rc_dir.join(format!(".{file_name}.tmp"));
    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&temp_path)
        .map_err(|e| format!("Cannot open export audio temp file: {e}"))?;

    let mut sessions = state
        .sessions
        .lock()
        .map_err(|_| "Export state lock poisoned.".to_string())?;
    sessions.insert(
        session_id.clone(),
        ActiveExport {
            file,
            temp_path,
            final_path: final_path.clone(),
        },
    );

    Ok(ExportAudioTempSession {
        session_id,
        path: final_path.to_string_lossy().to_string(),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FfmpegExportStartRequest {
    output_path: String,
    width: u32,
    height: u32,
    fps: u32,
    format: String,
    video_codec: String,
    encoder_preference: String,
    bitrate_kbps: u32,
    audio_sample_rate: u32,
    audio_bitrate_kbps: u32,
    audio_temp_path: Option<String>,
    duration_sec: f64,
    low_end_mode: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FfmpegExportStartResult {
    session_id: String,
    encoder_used: String,
    codec_used: String,
    is_hardware: bool,
    temp_path: String,
    final_path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FfmpegExportFinishResult {
    path: String,
    file_name: String,
    file_size: u64,
    width: Option<u32>,
    height: Option<u32>,
    duration: Option<f64>,
    video_codec: Option<String>,
    audio_codec: Option<String>,
    encoder_used: String,
    codec_used: String,
    frames_written: u64,
}

fn is_safe_export_audio_temp(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.starts_with("rc_exp_audio_") && s.ends_with(".wav"))
        .unwrap_or(false)
}

fn select_export_encoder(
    caps: &ExportCapabilitiesReport,
    format: &str,
    video_codec: &str,
    preference: &str,
) -> Result<(String, String, bool), String> {
    if !caps.ffmpeg_available {
        return Err("FFmpeg is not installed or not found on PATH.".into());
    }
    let fmt = format.to_ascii_lowercase();
    let pref = preference.to_ascii_lowercase();
    if fmt == "webm" {
        if caps.has_libvpx_vp9 {
            return Ok(("libvpx-vp9".into(), "vp9".into(), false));
        }
        if caps.has_libvpx {
            return Ok(("libvpx".into(), "vp8".into(), false));
        }
        return Err("No WebM encoder (libvpx/libvpx-vp9) found in FFmpeg.".into());
    }

    let wants_hevc = video_codec.eq_ignore_ascii_case("h265") || video_codec.eq_ignore_ascii_case("hevc");
    let hw_list = if wants_hevc {
        &caps.hw_hevc_encoders
    } else {
        &caps.hw_h264_encoders
    };
    let sw_enc = if wants_hevc { "libx265" } else { "libx264" };
    let sw_ok = if wants_hevc { caps.has_libx265 } else { caps.has_libx264 };
    let codec_label = if wants_hevc { "hevc" } else { "h264" };

    if pref == "hardware" {
        if let Some(hw) = hw_list.first() {
            return Ok((hw.clone(), codec_label.into(), true));
        }
        return Err(format!(
            "No hardware {} encoder is available on this system. Switch encoder mode to Software or Auto.",
            codec_label.to_uppercase()
        ));
    }
    if pref == "software" {
        if sw_ok {
            return Ok((sw_enc.into(), codec_label.into(), false));
        }
        return Err(format!(
            "Software encoder ({sw_enc}) is not available in this FFmpeg build."
        ));
    }
    // Auto mode: prefer hardware only when genuinely detected, else software fallback
    if let Some(hw) = hw_list.first() {
        return Ok((hw.clone(), codec_label.into(), true));
    }
    if sw_ok {
        return Ok((sw_enc.into(), codec_label.into(), false));
    }
    Err(format!(
        "No supported {} encoder found in this FFmpeg build.",
        codec_label.to_uppercase()
    ))
}

fn read_stderr_tail(buf: &Arc<Mutex<Vec<u8>>>) -> String {
    let text = buf
        .lock()
        .map(|g| String::from_utf8_lossy(&g).trim().to_string())
        .unwrap_or_default();
    if text.len() > 800 {
        text[text.len() - 800..].to_string()
    } else {
        text
    }
}

#[tauri::command]
fn begin_ffmpeg_export(
    app: AppHandle,
    req: FfmpegExportStartRequest,
    state: State<'_, FfmpegExportState>,
) -> Result<FfmpegExportStartResult, String> {
    if req.width < 16 || req.height < 16 || req.width > 7680 || req.height > 4320 {
        return Err("Export dimensions must be between 16×16 and 7680×4320.".into());
    }
    if req.width % 2 != 0 || req.height % 2 != 0 {
        return Err("Export width and height must be even integers (YUV 4:2:0).".into());
    }
    if req.fps == 0 || req.fps > 120 {
        return Err("Export frame rate must be between 1 and 120 fps.".into());
    }
    let fmt = req.format.to_ascii_lowercase();
    if fmt != "mp4" && fmt != "webm" {
        return Err("Unsupported export container format.".into());
    }

    let final_path = PathBuf::from(&req.output_path);
    if !final_path.is_absolute()
        || final_path.components().any(|c| matches!(c, Component::ParentDir))
        || !has_allowed_extension(&final_path, &["mp4", "webm"])
    {
        return Err("Invalid export output path or extension.".into());
    }
    if let Some(parent) = final_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Cannot create export folder: {e}"))?;
    }

    let caps = probe_export_capabilities(app.clone());
    let (encoder, codec_label, is_hardware) =
        select_export_encoder(&caps, &fmt, &req.video_codec, &req.encoder_preference)?;

    let audio_temp = match req.audio_temp_path.as_deref() {
        Some(p) if !p.trim().is_empty() => {
            let ap = PathBuf::from(p);
            if !is_safe_export_audio_temp(&ap) || !ap.exists() || !ap.is_file() {
                return Err("Temporary export audio file is missing or invalid.".into());
            }
            Some(ap)
        }
        _ => None,
    };

    if audio_temp.is_some() && fmt == "mp4" && !caps.has_aac {
        return Err("AAC audio encoder is not available in this FFmpeg build.".into());
    }

    let mut id_guard = state
        .next_id
        .lock()
        .map_err(|_| "FFmpeg export lock poisoned.".to_string())?;
    *id_guard += 1;
    let session_id = format!("ffexp-{}", *id_guard);
    drop(id_guard);

    let file_name_stem = final_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("export");
    let temp_path = final_path.with_file_name(format!(".{file_name_stem}.{session_id}.tmp.{fmt}"));

    let bitrate_k = req.bitrate_kbps.clamp(200, 80_000);
    let maxrate_k = bitrate_k.saturating_mul(3) / 2;
    let bufsize_k = bitrate_k.saturating_mul(2);
    let audio_sr = if req.audio_sample_rate == 44100 { 44100 } else { 48000 };
    let audio_k = req.audio_bitrate_kbps.clamp(64, 320);
    let size_arg = format!("{}x{}", req.width, req.height);
    let fps_arg = req.fps.to_string();

    let mut cmd = new_tool_command(&app, "ffmpeg");
    cmd.args([
        "-y",
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        &size_arg,
        "-r",
        &fps_arg,
        "-i",
        "pipe:0",
    ]);

    if let Some(ref ap) = audio_temp {
        cmd.arg("-i").arg(ap);
    }

    cmd.args(["-map", "0:v:0"]);
    if audio_temp.is_some() {
        cmd.args(["-map", "1:a:0"]);
    }

    cmd.args(["-c:v", &encoder]);

    match encoder.as_str() {
        "libx264" => {
            cmd.args([
                "-pix_fmt",
                "yuv420p",
                "-profile:v",
                "high",
                "-b:v",
                &format!("{bitrate_k}k"),
                "-maxrate",
                &format!("{maxrate_k}k"),
                "-bufsize",
                &format!("{bufsize_k}k"),
            ]);
            if req.low_end_mode {
                cmd.args([
                    "-threads",
                    "2",
                    "-preset",
                    "veryfast",
                    "-rc-lookahead",
                    "10",
                    "-refs",
                    "2",
                    "-bf",
                    "2",
                ]);
            } else {
                cmd.args(["-preset", "fast"]);
            }
            cmd.args(["-movflags", "+faststart"]);
        }
        "libx265" => {
            cmd.args([
                "-pix_fmt",
                "yuv420p",
                "-tag:v",
                "hvc1",
                "-b:v",
                &format!("{bitrate_k}k"),
                "-maxrate",
                &format!("{maxrate_k}k"),
                "-bufsize",
                &format!("{bufsize_k}k"),
            ]);
            if req.low_end_mode {
                cmd.args([
                    "-threads",
                    "2",
                    "-preset",
                    "veryfast",
                    "-x265-params",
                    "pools=2:frame-threads=1:rc-lookahead=10",
                ]);
            } else {
                cmd.args(["-preset", "fast"]);
            }
            cmd.args(["-movflags", "+faststart"]);
        }
        "h264_qsv" | "hevc_qsv" => {
            cmd.args([
                "-threads",
                if req.low_end_mode { "2" } else { "0" },
                "-b:v",
                &format!("{bitrate_k}k"),
                "-maxrate",
                &format!("{maxrate_k}k"),
                "-bufsize",
                &format!("{bufsize_k}k"),
            ]);
            if encoder == "hevc_qsv" {
                cmd.args(["-tag:v", "hvc1"]);
            }
            cmd.args(["-movflags", "+faststart"]);
        }
        "libvpx-vp9" | "libvpx" => {
            cmd.args([
                "-threads",
                if req.low_end_mode { "2" } else { "0" },
                "-b:v",
                &format!("{bitrate_k}k"),
                "-deadline",
                "realtime",
                "-cpu-used",
                if req.low_end_mode { "6" } else { "4" },
            ]);
        }
        _ => {
            // Other hardware encoders (h264_mf, hevc_mf, *_nvenc, *_amf)
            cmd.args([
                "-pix_fmt",
                "yuv420p",
                "-b:v",
                &format!("{bitrate_k}k"),
            ]);
            if encoder.starts_with("hevc_") {
                cmd.args(["-tag:v", "hvc1"]);
            }
            cmd.args(["-movflags", "+faststart"]);
        }
    }

    if audio_temp.is_some() {
        if fmt == "mp4" {
            cmd.args([
                "-c:a",
                "aac",
                "-ar",
                &audio_sr.to_string(),
                "-ac",
                "2",
                "-b:a",
                &format!("{audio_k}k"),
            ]);
        } else if caps.has_libopus {
            cmd.args([
                "-c:a",
                "libopus",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-b:a",
                &format!("{audio_k}k"),
            ]);
        }
    } else {
        cmd.arg("-an");
    }

    if req.duration_sec.is_finite() && req.duration_sec > 0.05 {
        cmd.args(["-t", &format!("{:.4}", req.duration_sec)]);
    }

    cmd.args(["-max_muxing_queue_size", "256"])
        .arg(&temp_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start FFmpeg ({encoder}): {e}"))?;

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Failed to open FFmpeg stdin pipe.".to_string())?;
    let stderr_tail = Arc::new(Mutex::new(Vec::<u8>::with_capacity(8192)));
    let stderr_thread = child.stderr.take().map(|mut stderr| {
        let tail_clone = Arc::clone(&stderr_tail);
        std::thread::spawn(move || {
            let mut chunk = [0u8; 2048];
            while let Ok(n) = stderr.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                if let Ok(mut buf) = tail_clone.lock() {
                    buf.extend_from_slice(&chunk[..n]);
                    if buf.len() > 8192 {
                        let drop_n = buf.len() - 8192;
                        buf.drain(0..drop_n);
                    }
                }
            }
        })
    });

    let expected_frame_bytes = (req.width as usize)
        .checked_mul(req.height as usize)
        .and_then(|v| v.checked_mul(4))
        .ok_or_else(|| "Frame dimensions overflow buffer size.".to_string())?;

    let mut sessions = state
        .sessions
        .lock()
        .map_err(|_| "FFmpeg export lock poisoned.".to_string())?;
    sessions.insert(
        session_id.clone(),
        ActiveFfmpegExport {
            child,
            stdin: Some(stdin),
            stderr_tail,
            stderr_thread,
            temp_path: temp_path.clone(),
            final_path: final_path.clone(),
            audio_temp_path: audio_temp,
            expected_frame_bytes,
            frames_written: 0,
            encoder_used: encoder.clone(),
            codec_used: codec_label.clone(),
        },
    );

    Ok(FfmpegExportStartResult {
        session_id,
        encoder_used: encoder,
        codec_used: codec_label,
        is_hardware,
        temp_path: temp_path.to_string_lossy().to_string(),
        final_path: final_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn write_ffmpeg_frame(
    request: tauri::ipc::Request<'_>,
    state: State<'_, FfmpegExportState>,
) -> Result<u64, String> {
    let session_id = request
        .headers()
        .get("x-session-id")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing x-session-id header for video frame.".to_string())?
        .to_string();

    let raw_bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("Expected raw binary RGBA frame payload.".into());
        }
    };

    let mut sessions = state
        .sessions
        .lock()
        .map_err(|_| "FFmpeg export lock poisoned.".to_string())?;
    let active = sessions
        .get_mut(&session_id)
        .ok_or_else(|| "FFmpeg export session not found.".to_string())?;

    if raw_bytes.len() != active.expected_frame_bytes {
        return Err(format!(
            "Invalid frame buffer size (got {} bytes, expected {}).",
            raw_bytes.len(),
            active.expected_frame_bytes
        ));
    }

    let stdin = active
        .stdin
        .as_mut()
        .ok_or_else(|| "FFmpeg stdin pipe is already closed.".to_string())?;

    if let Err(err) = stdin.write_all(raw_bytes) {
        let tail = read_stderr_tail(&active.stderr_tail);
        return Err(if tail.is_empty() {
            format!("FFmpeg stopped accepting video frames: {err}")
        } else {
            format!("FFmpeg encoding failed: {tail}")
        });
    }

    active.frames_written += 1;
    Ok(active.frames_written)
}

#[tauri::command]
fn finish_ffmpeg_export(
    app: AppHandle,
    session_id: String,
    state: State<'_, FfmpegExportState>,
) -> Result<FfmpegExportFinishResult, String> {
    let mut active = {
        let mut sessions = state
            .sessions
            .lock()
            .map_err(|_| "FFmpeg export lock poisoned.".to_string())?;
        sessions
            .remove(&session_id)
            .ok_or_else(|| "FFmpeg export session not found.".to_string())?
    };

    // Close stdin so FFmpeg flushes remaining frames and writes MP4 moov atom (+faststart)
    if let Some(mut stdin) = active.stdin.take() {
        let _ = stdin.flush();
        drop(stdin);
    }

    let status = active
        .child
        .wait()
        .map_err(|e| format!("Failed waiting for FFmpeg exit: {e}"))?;

    if let Some(handle) = active.stderr_thread.take() {
        let _ = handle.join();
    }

    if let Some(ref ap) = active.audio_temp_path {
        if is_safe_export_audio_temp(ap) {
            let _ = fs::remove_file(ap);
        }
    }

    if !status.success() {
        let _ = fs::remove_file(&active.temp_path);
        let tail = read_stderr_tail(&active.stderr_tail);
        return Err(if tail.is_empty() {
            format!("FFmpeg exited with code {:?}.", status.code())
        } else {
            format!("FFmpeg export failed: {tail}")
        });
    }

    let meta = fs::metadata(&active.temp_path).map_err(|e| {
        let _ = fs::remove_file(&active.temp_path);
        format!("Exported file could not be verified: {e}")
    })?;
    if meta.len() == 0 {
        let _ = fs::remove_file(&active.temp_path);
        return Err("FFmpeg produced an empty output file.".into());
    }

    if active.final_path.exists() {
        let _ = fs::remove_file(&active.final_path);
    }
    fs::rename(&active.temp_path, &active.final_path).map_err(|e| {
        let _ = fs::remove_file(&active.temp_path);
        format!("Failed to move finalized export file into place: {e}")
    })?;

    // Verify real output metadata via ffprobe when available
    let mut probed_w: Option<u32> = None;
    let mut probed_h: Option<u32> = None;
    let mut probed_dur: Option<f64> = None;
    let mut probed_vcodec: Option<String> = None;
    let mut probed_acodec: Option<String> = None;

    if let Ok(out) = new_tool_command(&app, "ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=codec_type,codec_name,width,height",
            "-of",
            "json",
        ])
        .arg(&active.final_path)
        .output()
    {
        if out.status.success() {
            if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&out.stdout) {
                probed_dur = v
                    .get("format")
                    .and_then(|f| f.get("duration"))
                    .and_then(|d| d.as_str())
                    .and_then(|s| s.parse::<f64>().ok());
                if let Some(streams) = v.get("streams").and_then(|s| s.as_array()) {
                    for st in streams {
                        match st.get("codec_type").and_then(|c| c.as_str()) {
                            Some("video") => {
                                if probed_vcodec.is_none() {
                                    probed_vcodec = st
                                        .get("codec_name")
                                        .and_then(|c| c.as_str())
                                        .map(|s| s.to_string());
                                    probed_w = st.get("width").and_then(|w| w.as_u64()).map(|n| n as u32);
                                    probed_h = st.get("height").and_then(|h| h.as_u64()).map(|n| n as u32);
                                }
                            }
                            Some("audio") => {
                                if probed_acodec.is_none() {
                                    probed_acodec = st
                                        .get("codec_name")
                                        .and_then(|c| c.as_str())
                                        .map(|s| s.to_string());
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
        }
    }

    let final_size = fs::metadata(&active.final_path).map(|m| m.len()).unwrap_or(meta.len());
    let file_name = active
        .final_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("export.mp4")
        .to_string();

    Ok(FfmpegExportFinishResult {
        path: active.final_path.to_string_lossy().to_string(),
        file_name,
        file_size: final_size,
        width: probed_w,
        height: probed_h,
        duration: probed_dur,
        video_codec: probed_vcodec,
        audio_codec: probed_acodec,
        encoder_used: active.encoder_used,
        codec_used: active.codec_used,
        frames_written: active.frames_written,
    })
}

#[tauri::command]
fn abort_ffmpeg_export(
    session_id: String,
    state: State<'_, FfmpegExportState>,
) -> Result<(), String> {
    let active = {
        let mut sessions = state
            .sessions
            .lock()
            .map_err(|_| "FFmpeg export lock poisoned.".to_string())?;
        sessions.remove(&session_id)
    };
    if let Some(mut a) = active {
        drop(a.stdin.take());
        let _ = a.child.kill();
        let _ = a.child.wait();
        if let Some(handle) = a.stderr_thread.take() {
            let _ = handle.join();
        }
        let _ = fs::remove_file(&a.temp_path);
        if let Some(ref ap) = a.audio_temp_path {
            if is_safe_export_audio_temp(ap) {
                let _ = fs::remove_file(ap);
            }
        }
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    {
        if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
            // Unlock hardware video decode & zero-copy GPU compositing on older Intel HD GPUs
            // without overriding user-supplied flags.
            std::env::set_var(
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--ignore-gpu-blocklist --enable-gpu-rasterization --enable-zero-copy --disable-features=msWebOOUI,msPdfOOUI,Translate,CalculateNativeWinOcclusion --disable-background-timer-throttling --autoplay-policy=no-user-gesture-required",
            );
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(ExportState::default())
        .manage(FfmpegExportState::default())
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
            probe_export_capabilities,
            validate_export_destination,
            open_folder_in_explorer,
            create_export_audio_temp,
            begin_ffmpeg_export,
            write_ffmpeg_frame,
            finish_ffmpeg_export,
            abort_ffmpeg_export,
            set_custom_ffmpeg_path,
            get_custom_ffmpeg_path,
            list_proxy_cache,
            delete_proxy_file,
            probe_media_ffprobe,
            detect_hw_accel,
            clear_render_cache_dir,
            get_media_cache_status,
            preview_media_cache_cleanup,
            delete_media_cache,
            change_media_cache_dir,
            open_cache_dir_in_explorer,
            get_cache_error_log,
            get_system_memory_info,
            generate_proxy_ffmpeg,
            extract_frame_ffmpeg,
            save_binary_file,
            set_window_title,
            toggle_fullscreen,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CineEditor desktop application");
}
