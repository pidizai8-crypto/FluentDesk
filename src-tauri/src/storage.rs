use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const LEGACY_WALLPAPER_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp", "bmp", "gif"];
const VIDEO_EXTS: &[&str] = &["mp4", "webm", "mov", "m4v", "mkv", "ogg"];
const MAX_RANGE_CHUNK: u64 = 4 * 1024 * 1024; // 4 MB streaming chunk for instant smooth video playback

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperMediaInfo {
    pub path: String,
    pub name: String,
    pub kind: String, // "image" | "video"
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedWallpaperMeta {
    path: String,
    name: String,
    kind: String,
}

static ACTIVE_WALLPAPER_PATH: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();

fn active_path_lock() -> &'static Mutex<Option<PathBuf>> {
    ACTIVE_WALLPAPER_PATH.get_or_init(|| Mutex::new(None))
}

fn set_cached_wallpaper_path(path: Option<PathBuf>) {
    if let Ok(mut guard) = active_path_lock().lock() {
        *guard = path;
    }
}

fn get_cached_wallpaper_path() -> Option<PathBuf> {
    if let Ok(guard) = active_path_lock().lock() {
        if guard.is_some() {
            return guard.clone();
        }
    }
    // Cold fallback: reload from disk if protocol request arrived before JS hydration
    if let Ok(Some(info)) = load_wallpaper_media() {
        return Some(PathBuf::from(info.path));
    }
    None
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(1)
}

fn config_dir_path() -> Result<PathBuf, String> {
    let base = dirs::config_dir()
        .or_else(dirs::data_dir)
        .ok_or("无法获取系统配置目录")?;
    let dir = base.join("FluentDesk");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn state_file_path() -> Result<PathBuf, String> {
    Ok(config_dir_path()?.join("state.json"))
}

fn wallpaper_meta_path() -> Result<PathBuf, String> {
    Ok(config_dir_path()?.join("wallpaper_media.json"))
}

pub fn load_state_json() -> Result<Option<String>, String> {
    let path = state_file_path()?;
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(Some(content))
}

pub fn save_state_json(json: &str) -> Result<(), String> {
    let path = state_file_path()?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

fn ext_lower(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn is_video_ext(ext: &str) -> bool {
    VIDEO_EXTS.contains(&ext)
}

fn ext_to_mime(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "jpg" | "jpeg" => "image/jpeg",
        // Serve mp4/m4v/mov as video/mp4 so Chromium/WebView2 hardware-decodes inline seamlessly
        "mp4" | "m4v" | "mov" => "video/mp4",
        "webm" | "mkv" => "video/webm",
        "ogg" => "video/ogg",
        _ => "application/octet-stream",
    }
}

fn build_media_url() -> String {
    #[cfg(target_os = "windows")]
    {
        format!("http://fluentmedia.localhost/current?v={}", now_millis())
    }
    #[cfg(not(target_os = "windows"))]
    {
        format!("fluentmedia://localhost/current?v={}", now_millis())
    }
}

pub fn clear_custom_wallpaper() -> Result<(), String> {
    set_cached_wallpaper_path(None);
    let dir = config_dir_path()?;
    let meta = dir.join("wallpaper_media.json");
    if meta.exists() {
        let _ = fs::remove_file(&meta);
    }
    for ext in LEGACY_WALLPAPER_EXTS {
        let p = dir.join(format!("custom_wallpaper.{}", ext));
        if p.exists() {
            let _ = fs::remove_file(&p);
        }
    }
    Ok(())
}

pub fn set_wallpaper_media_path(path_str: &str) -> Result<WallpaperMediaInfo, String> {
    let pb = PathBuf::from(path_str);
    if !pb.exists() || !pb.is_file() {
        return Err("所选文件不存在或无法读取".to_string());
    }
    let ext = ext_lower(&pb);
    let kind = if is_video_ext(&ext) { "video" } else { "image" }.to_string();
    let name = pb
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("自定义壁纸")
        .to_string();

    let meta = SavedWallpaperMeta {
        path: pb.to_string_lossy().to_string(),
        name: name.clone(),
        kind: kind.clone(),
    };

    let meta_file = wallpaper_meta_path()?;
    let json = serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?;
    fs::write(&meta_file, json).map_err(|e| e.to_string())?;
    set_cached_wallpaper_path(Some(pb));

    Ok(WallpaperMediaInfo {
        path: meta.path,
        name,
        kind,
        url: build_media_url(),
    })
}

pub fn load_wallpaper_media() -> Result<Option<WallpaperMediaInfo>, String> {
    let meta_file = wallpaper_meta_path()?;
    if meta_file.exists() {
        if let Ok(raw) = fs::read_to_string(&meta_file) {
            if let Ok(meta) = serde_json::from_str::<SavedWallpaperMeta>(&raw) {
                let pb = PathBuf::from(&meta.path);
                if pb.exists() && pb.is_file() {
                    set_cached_wallpaper_path(Some(pb));
                    return Ok(Some(WallpaperMediaInfo {
                        path: meta.path,
                        name: meta.name,
                        kind: meta.kind,
                        url: build_media_url(),
                    }));
                }
            }
        }
    }

    // Legacy fallback if an earlier custom_wallpaper.<ext> exists
    let dir = config_dir_path()?;
    for ext in LEGACY_WALLPAPER_EXTS {
        let p = dir.join(format!("custom_wallpaper.{}", ext));
        if p.exists() && p.is_file() {
            set_cached_wallpaper_path(Some(p.clone()));
            return Ok(Some(WallpaperMediaInfo {
                path: p.to_string_lossy().to_string(),
                name: format!("本地壁纸.{}", ext),
                kind: "image".to_string(),
                url: build_media_url(),
            }));
        }
    }

    Ok(None)
}

#[cfg(windows)]
pub fn pick_wallpaper_media() -> Result<Option<WallpaperMediaInfo>, String> {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::ERROR_CANCELLED;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM,
        SIGDN_FILESYSPATH,
    };

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe {
        let hr_init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = hr_init.is_ok();

        let result: Result<Option<String>, String> = (|| {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| format!("无法打开系统文件选择框: {}", e))?;

            let title = to_wide("选择本地图片或视频作为桌面壁纸");
            let _ = dialog.SetTitle(PCWSTR(title.as_ptr()));

            if let Ok(opts) = dialog.GetOptions() {
                let _ = dialog.SetOptions(opts | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST);
            }

            let n1 = to_wide("图片或视频壁纸 (*.jpg;*.png;*.webp;*.mp4;*.webm;*.mov)");
            let s1 = to_wide("*.jpg;*.jpeg;*.png;*.webp;*.bmp;*.gif;*.mp4;*.webm;*.mov;*.m4v;*.mkv");
            let n2 = to_wide("动态视频壁纸 (*.mp4;*.webm;*.mov;*.m4v;*.mkv)");
            let s2 = to_wide("*.mp4;*.webm;*.mov;*.m4v;*.mkv;*.ogg");
            let n3 = to_wide("静态图片壁纸 (*.jpg;*.png;*.webp;*.bmp;*.gif)");
            let s3 = to_wide("*.jpg;*.jpeg;*.png;*.webp;*.bmp;*.gif");

            let filters = [
                COMDLG_FILTERSPEC {
                    pszName: PCWSTR(n1.as_ptr()),
                    pszSpec: PCWSTR(s1.as_ptr()),
                },
                COMDLG_FILTERSPEC {
                    pszName: PCWSTR(n2.as_ptr()),
                    pszSpec: PCWSTR(s2.as_ptr()),
                },
                COMDLG_FILTERSPEC {
                    pszName: PCWSTR(n3.as_ptr()),
                    pszSpec: PCWSTR(s3.as_ptr()),
                },
            ];
            let _ = dialog.SetFileTypes(&filters);
            let _ = dialog.SetFileTypeIndex(1);

            match dialog.Show(None) {
                Ok(()) => {}
                Err(e) if e.code() == ERROR_CANCELLED.to_hresult() => {
                    return Ok(None);
                }
                Err(e) => {
                    return Err(format!("文件选择失败: {}", e));
                }
            }

            let item = dialog
                .GetResult()
                .map_err(|e| format!("读取所选文件失败: {}", e))?;
            let pwstr: PWSTR = item
                .GetDisplayName(SIGDN_FILESYSPATH)
                .map_err(|e| format!("获取文件路径失败: {}", e))?;

            let mut len = 0usize;
            while !pwstr.0.is_null() && *pwstr.0.add(len) != 0 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(pwstr.0, len);
            let path_string = String::from_utf16_lossy(slice);
            CoTaskMemFree(Some(pwstr.0 as *const _));

            Ok(Some(path_string))
        })();

        if should_uninit {
            CoUninitialize();
        }

        match result? {
            Some(path_str) => Ok(Some(set_wallpaper_media_path(&path_str)?)),
            None => Ok(None),
        }
    }
}

#[cfg(not(windows))]
pub fn pick_wallpaper_media() -> Result<Option<WallpaperMediaInfo>, String> {
    Err("仅支持 Windows 平台选择本地壁纸".to_string())
}

fn empty_response(status: u16, msg: &str) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("Content-Type", "text/plain; charset=utf-8")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

fn parse_range_header(raw: &str, total: u64) -> Option<(u64, u64)> {
    let trimmed = raw.trim();
    let spec = trimmed.strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;

    if start_s.is_empty() {
        // Suffix range: bytes=-N
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 || total == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }

    let start: u64 = start_s.parse().ok()?;
    if start >= total {
        return None;
    }

    let end = if end_s.is_empty() {
        (start + MAX_RANGE_CHUNK - 1).min(total - 1)
    } else {
        let parsed: u64 = end_s.parse().ok()?;
        parsed.min(total - 1).min(start + MAX_RANGE_CHUNK - 1)
    };

    if end < start {
        return None;
    }
    Some((start, end))
}

/// Serves active local image or video wallpaper with full HTTP 206 Range streaming
pub fn serve_wallpaper_media(
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    if request.method() == "OPTIONS" {
        return tauri::http::Response::builder()
            .status(204)
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            .header("Access-Control-Allow-Headers", "Range")
            .body(Vec::new())
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()));
    }

    let Some(path) = get_cached_wallpaper_path() else {
        return empty_response(404, "No custom wallpaper selected");
    };

    let Ok(mut file) = File::open(&path) else {
        return empty_response(404, "Wallpaper file not found");
    };

    let Ok(meta) = file.metadata() else {
        return empty_response(500, "Failed to read file metadata");
    };
    let total_len = meta.len();
    if total_len == 0 {
        return empty_response(404, "Empty media file");
    }

    let ext = ext_lower(&path);
    let mime = ext_to_mime(&ext);

    if request.method() == "HEAD" {
        return tauri::http::Response::builder()
            .status(200)
            .header("Content-Type", mime)
            .header("Content-Length", total_len.to_string())
            .header("Accept-Ranges", "bytes")
            .header("Access-Control-Allow-Origin", "*")
            .header("Cache-Control", "no-store")
            .body(Vec::new())
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()));
    }

    if let Some(range_val) = request
        .headers()
        .get("range")
        .and_then(|h| h.to_str().ok())
    {
        let Some((start, end)) = parse_range_header(range_val, total_len) else {
            return tauri::http::Response::builder()
                .status(416)
                .header("Content-Range", format!("bytes */{}", total_len))
                .header("Access-Control-Allow-Origin", "*")
                .body(Vec::new())
                .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()));
        };

        let chunk_len = (end - start + 1) as usize;
        if file.seek(SeekFrom::Start(start)).is_err() {
            return empty_response(500, "Seek failed");
        }
        let mut buf = vec![0u8; chunk_len];
        if file.read_exact(&mut buf).is_err() {
            return empty_response(500, "Read failed");
        }

        return tauri::http::Response::builder()
            .status(206)
            .header("Content-Type", mime)
            .header("Accept-Ranges", "bytes")
            .header("Content-Range", format!("bytes {}-{}/{}", start, end, total_len))
            .header("Content-Length", chunk_len.to_string())
            .header("Access-Control-Allow-Origin", "*")
            .header("Cache-Control", "no-store")
            .body(buf)
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()));
    }

    // Full response for images or non-ranged requests (cap non-ranged large files via 206 if > 24MB)
    if total_len > 24 * 1024 * 1024 {
        let end = (MAX_RANGE_CHUNK - 1).min(total_len - 1);
        let chunk_len = (end + 1) as usize;
        let mut buf = vec![0u8; chunk_len];
        if file.read_exact(&mut buf).is_err() {
            return empty_response(500, "Read failed");
        }
        return tauri::http::Response::builder()
            .status(206)
            .header("Content-Type", mime)
            .header("Accept-Ranges", "bytes")
            .header("Content-Range", format!("bytes 0-{}/{}", end, total_len))
            .header("Content-Length", chunk_len.to_string())
            .header("Access-Control-Allow-Origin", "*")
            .header("Cache-Control", "no-store")
            .body(buf)
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()));
    }

    let mut buf = Vec::with_capacity(total_len as usize);
    if file.read_to_end(&mut buf).is_err() {
        return empty_response(500, "Read failed");
    }

    tauri::http::Response::builder()
        .status(200)
        .header("Content-Type", mime)
        .header("Content-Length", buf.len().to_string())
        .header("Accept-Ranges", "bytes")
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "no-store")
        .body(buf)
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}
