use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopItem {
    pub id: String,
    pub name: String,
    pub file_name: String,
    pub path: String,
    pub ext: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: u64,
    pub category: String,
    pub icon_data_url: Option<String>,
    pub is_public: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RecycleBinInfo {
    pub item_count: u64,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HitRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Debug, Clone, Default)]
struct InteractiveState {
    rects: Vec<HitRect>,
    force_interactive: bool,
}

static INTERACTIVE_STATE: OnceLock<Mutex<InteractiveState>> = OnceLock::new();

fn interactive_state() -> &'static Mutex<InteractiveState> {
    INTERACTIVE_STATE.get_or_init(|| Mutex::new(InteractiveState::default()))
}

pub fn update_interactive_regions(rects: Vec<HitRect>, force_interactive: bool) {
    if let Ok(mut guard) = interactive_state().lock() {
        guard.rects = rects;
        guard.force_interactive = force_interactive;
    }
}

/// Starts a lightweight 60Hz cursor hit-test loop so blank desktop areas pass clicks
/// and right-clicks 100% natively through to Windows 11 Explorer (allowing native
/// "New Folder / New Text Document / Personalize / Display Settings" context menus),
/// while immediately re-enabling interaction whenever the cursor enters any FluentDesk
/// fence, widget, search pill, or shredder.
pub fn start_click_through_controller(app: tauri::AppHandle) {
    #[cfg(windows)]
    std::thread::spawn(move || {
        use std::time::Duration;
        use tauri::{Emitter, Manager};
        use windows::Win32::Foundation::{HWND, POINT, RECT};
        use windows::Win32::UI::WindowsAndMessaging::{
            GetCursorPos, GetWindowRect, SetWindowPos, SystemParametersInfoW, SPI_GETWORKAREA,
            SWP_NOACTIVATE, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
        };

        let mut currently_ignoring: Option<bool> = None;
        let mut last_work_area: Option<(i32, i32, i32, i32)> = None;
        let mut tick: u32 = 0;

        loop {
            std::thread::sleep(Duration::from_millis(16));
            tick = tick.wrapping_add(1);

            let Some(win) = app.get_webview_window("main") else {
                continue;
            };
            let Ok(raw) = win.hwnd() else {
                continue;
            };
            let hwnd = HWND(raw.0 as *mut core::ffi::c_void);

            let mut pt = POINT::default();
            let mut win_rect = RECT::default();
            let ok = unsafe {
                GetCursorPos(&mut pt).is_ok() && GetWindowRect(hwnd, &mut win_rect).is_ok()
            };
            if !ok {
                continue;
            }

            // Every ~48ms, verify Win+D / Show Desktop immunity:
            // keep FluentDesk unminimized, visible, and sandwiched strictly ABOVE Progman/WorkerW
            // and BELOW all normal applications.
            if tick % 3 == 0 && LOCK_TO_BOTTOM.load(Ordering::Relaxed) {
                let needs_fix = unsafe { desktop_zorder_needs_fix(hwnd) };
                if needs_fix {
                    let raw_hwnd = hwnd.0 as isize;
                    let _ = app.run_on_main_thread(move || {
                        let h = HWND(raw_hwnd as *mut core::ffi::c_void);
                        unsafe {
                            enforce_above_desktop_zorder(h);
                        }
                    });
                }
            }

            // Every ~480ms, verify the desktop window still exactly matches the current monitor work area
            // (handles resolution switch, DPI scaling change, external monitor hotplug, taskbar auto-hide)
            if tick % 30 == 0 {
                let mut wa = RECT::default();
                let wa_ok = unsafe {
                    SystemParametersInfoW(
                        SPI_GETWORKAREA,
                        0,
                        Some(&mut wa as *mut _ as *mut _),
                        SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
                    )
                    .is_ok()
                };
                if wa_ok {
                    let wa_tuple = (wa.left, wa.top, wa.right, wa.bottom);
                    let geom_mismatch = win_rect.left != wa.left
                        || win_rect.top != wa.top
                        || win_rect.right != wa.right
                        || win_rect.bottom != wa.bottom;
                    if last_work_area != Some(wa_tuple) || geom_mismatch {
                        last_work_area = Some(wa_tuple);
                        let raw_hwnd = hwnd.0 as isize;
                        let app_emit = app.clone();
                        let _ = app.run_on_main_thread(move || {
                            let h = HWND(raw_hwnd as *mut core::ffi::c_void);
                            let w = (wa.right - wa.left).max(640);
                            let hh = (wa.bottom - wa.top).max(480);
                            unsafe {
                                let anchor = find_insert_after_above_desktop(h);
                                let _ = SetWindowPos(
                                    h,
                                    anchor,
                                    wa.left,
                                    wa.top,
                                    w,
                                    hh,
                                    SWP_NOACTIVATE,
                                );
                            }
                            let _ = app_emit.emit("workarea-changed", (w, hh));
                        });
                    }
                }
            }

            let rel_x = pt.x - win_rect.left;
            let rel_y = pt.y - win_rect.top;

            let should_interact = if let Ok(guard) = interactive_state().lock() {
                if guard.force_interactive || guard.rects.is_empty() {
                    true
                } else {
                    guard.rects.iter().any(|r| {
                        rel_x >= r.left - 6
                            && rel_x <= r.right + 6
                            && rel_y >= r.top - 6
                            && rel_y <= r.bottom + 6
                    })
                }
            } else {
                true
            };

            let want_ignore = !should_interact;
            if currently_ignoring != Some(want_ignore) {
                currently_ignoring = Some(want_ignore);
                let raw_hwnd = hwnd.0 as isize;
                let _ = app.run_on_main_thread(move || {
                    use windows::Win32::UI::WindowsAndMessaging::{
                        GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_APPWINDOW,
                        WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
                    };
                    let h = HWND(raw_hwnd as *mut core::ffi::c_void);
                    // Keep WS_EX_LAYERED permanently enabled so DWM never tears down/rebuilds
                    // the DirectComposition layered surface (prevents hover shadow flicker).
                    // Toggle ONLY WS_EX_TRANSPARENT for hit-test click-through!
                    let base_bits = (WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0) as isize;
                    let transparent_bit = WS_EX_TRANSPARENT.0 as isize;
                    unsafe {
                        let ex = GetWindowLongPtrW(h, GWL_EXSTYLE);
                        let next_ex = if want_ignore {
                            (ex | base_bits | transparent_bit) & !(WS_EX_APPWINDOW.0 as isize)
                        } else {
                            ((ex & !transparent_bit) | base_bits) & !(WS_EX_APPWINDOW.0 as isize)
                        };
                        if next_ex != ex {
                            SetWindowLongPtrW(h, GWL_EXSTYLE, next_ex);
                        }
                    }
                });
            }
        }
    });
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}

pub fn create_desktop_entry(is_dir: bool, base_name: &str) -> Result<String, String> {
    let desktop = dirs::desktop_dir().ok_or("无法定位用户桌面目录")?;
    let trimmed = base_name.trim();
    if trimmed.is_empty() {
        return Err("名称不能为空".to_string());
    }

    let (stem, ext) = if is_dir {
        (trimmed.to_string(), String::new())
    } else if let Some((s, e)) = trimmed.rsplit_once('.') {
        (s.to_string(), format!(".{}", e))
    } else {
        (trimmed.to_string(), ".txt".to_string())
    };

    let mut candidate = desktop.join(format!("{}{}", stem, ext));
    let mut counter = 2;
    while candidate.exists() {
        candidate = desktop.join(format!("{} ({}){}", stem, counter, ext));
        counter += 1;
    }

    if is_dir {
        fs::create_dir(&candidate).map_err(|e| format!("新建文件夹失败: {}", e))?;
    } else {
        fs::write(&candidate, b"").map_err(|e| format!("新建文件失败: {}", e))?;
    }
    Ok(candidate.to_string_lossy().to_string())
}

static ICON_CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
static ORIGINAL_WNDPROC: AtomicIsize = AtomicIsize::new(0);
static LOCK_TO_BOTTOM: AtomicBool = AtomicBool::new(true);

fn icon_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn desktop_directories() -> Vec<(PathBuf, bool)> {
    let mut dirs_list = Vec::new();
    if let Some(user_desktop) = dirs::desktop_dir() {
        if user_desktop.exists() {
            dirs_list.push((user_desktop, false));
        }
    }
    if let Ok(public_root) = std::env::var("PUBLIC") {
        let public_desktop = PathBuf::from(public_root).join("Desktop");
        if public_desktop.exists() {
            let duplicate = dirs_list.iter().any(|(p, _)| p == &public_desktop);
            if !duplicate {
                dirs_list.push((public_desktop, true));
            }
        }
    }
    dirs_list
}

fn classify_item(ext: &str, is_dir: bool) -> &'static str {
    if is_dir {
        return "folders";
    }
    match ext {
        "lnk" | "url" | "exe" | "bat" | "cmd" | "appref-ms" | "msi" | "msc" => "apps",
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "csv"
        | "json" | "xml" | "rtf" | "epub" | "wps" | "et" | "dps" | "xmind" | "log" | "yaml"
        | "yml" | "toml" | "ini" => "docs",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "ico" | "bmp" | "psd" | "fig" | "ai"
        | "tif" | "tiff" | "mp4" | "mov" | "mkv" | "avi" | "webm" | "mp3" | "wav" | "flac"
        | "aac" | "ogg" => "media",
        "zip" | "7z" | "rar" | "tar" | "gz" | "bz2" | "xz" | "iso" | "cab" => "archives",
        _ => "other",
    }
}

pub fn scan_desktop_items() -> Vec<DesktopItem> {
    let mut items = Vec::new();

    #[cfg(windows)]
    unsafe {
        let _ = windows::Win32::System::Com::CoInitializeEx(
            None,
            windows::Win32::System::Com::COINIT_APARTMENTTHREADED,
        );
    }

    for (dir_path, is_public) in desktop_directories() {
        let Ok(entries) = fs::read_dir(&dir_path) else {
            continue;
        };

        for entry in entries.flatten() {
            let path = entry.path();
            let Some(file_name_os) = path.file_name() else {
                continue;
            };
            let file_name = file_name_os.to_string_lossy().to_string();
            let lower = file_name.to_lowercase();

            if lower == "desktop.ini" || lower == "thumbs.db" || lower == ".ds_store" {
                continue;
            }

            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };

            let is_dir = meta.is_dir();
            let ext = if is_dir {
                "folder".to_string()
            } else {
                path.extension()
                    .map(|e| e.to_string_lossy().to_lowercase())
                    .unwrap_or_default()
            };

            let display_name = if ext == "lnk" || ext == "url" {
                path.file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_else(|| file_name.clone())
            } else {
                file_name.clone()
            };

            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);

            let path_str = path.to_string_lossy().to_string();
            let id = path_str.to_lowercase();
            let category = classify_item(&ext, is_dir).to_string();

            let icon_data_url = get_cached_icon(&path, &id, modified);

            items.push(DesktopItem {
                id,
                name: display_name,
                file_name,
                path: path_str,
                ext,
                is_dir,
                size: if is_dir { 0 } else { meta.len() },
                modified,
                category,
                icon_data_url,
                is_public,
            });
        }
    }

    items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    items
}

fn get_cached_icon(path: &Path, id: &str, modified: u64) -> Option<String> {
    let cache_key = format!("{}::{}", id, modified);
    if let Ok(guard) = icon_cache().lock() {
        if let Some(cached) = guard.get(&cache_key) {
            return cached.clone();
        }
    }

    let extracted = extract_icon_png_data_url(path);

    if let Ok(mut guard) = icon_cache().lock() {
        if guard.len() > 600 {
            guard.clear();
        }
        guard.insert(cache_key, extracted.clone());
    }
    extracted
}

#[cfg(not(windows))]
fn extract_icon_png_data_url(_path: &Path) -> Option<String> {
    None
}

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(windows)]
fn extract_icon_png_data_url(path: &Path) -> Option<String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
    use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, ICONINFO};

    let wide = to_wide_null(&path.to_string_lossy());
    let mut shfi = SHFILEINFOW::default();

    unsafe {
        let res = SHGetFileInfoW(
            PCWSTR(wide.as_ptr()),
            FILE_FLAGS_AND_ATTRIBUTES(0),
            Some(&mut shfi),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        );
        if res == 0 || shfi.hIcon.0.is_null() {
            return None;
        }

        let hicon = shfi.hIcon;
        let mut icon_info = ICONINFO::default();
        if GetIconInfo(hicon, &mut icon_info).is_err() {
            let _ = DestroyIcon(hicon);
            return None;
        }

        let result = (|| -> Option<String> {
            let hbm = if !icon_info.hbmColor.0.is_null() {
                icon_info.hbmColor
            } else {
                icon_info.hbmMask
            };
            if hbm.0.is_null() {
                return None;
            }

            let mut bm = BITMAP::default();
            if GetObjectW(
                hbm,
                std::mem::size_of::<BITMAP>() as i32,
                Some(&mut bm as *mut _ as *mut _),
            ) == 0
            {
                return None;
            }

            let width = bm.bmWidth.max(1) as u32;
            let height = bm.bmHeight.unsigned_abs().max(1);
            let mut bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width as i32,
                    biHeight: -(height as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };

            let hdc = GetDC(HWND::default());
            if hdc.0.is_null() {
                return None;
            }

            let mut bgra = vec![0u8; (width * height * 4) as usize];
            let scan_lines = GetDIBits(
                hdc,
                hbm,
                0,
                height,
                Some(bgra.as_mut_ptr() as *mut _),
                &mut bmi,
                DIB_RGB_COLORS,
            );

            if scan_lines == 0 {
                ReleaseDC(HWND::default(), hdc);
                return None;
            }

            let has_alpha = bgra.chunks_exact(4).any(|px| px[3] != 0);
            if !has_alpha && !icon_info.hbmMask.0.is_null() {
                let mut mask_bgra = vec![0u8; (width * height * 4) as usize];
                let mask_lines = GetDIBits(
                    hdc,
                    icon_info.hbmMask,
                    0,
                    height,
                    Some(mask_bgra.as_mut_ptr() as *mut _),
                    &mut bmi,
                    DIB_RGB_COLORS,
                );
                if mask_lines > 0 {
                    for (px, mpx) in bgra.chunks_exact_mut(4).zip(mask_bgra.chunks_exact(4)) {
                        px[3] = if mpx[0] == 0 { 255 } else { 0 };
                    }
                } else {
                    for px in bgra.chunks_exact_mut(4) {
                        px[3] = 255;
                    }
                }
            }

            ReleaseDC(HWND::default(), hdc);

            let mut rgba = Vec::with_capacity(bgra.len());
            for px in bgra.chunks_exact(4) {
                rgba.push(px[2]);
                rgba.push(px[1]);
                rgba.push(px[0]);
                rgba.push(px[3]);
            }

            let img = image::RgbaImage::from_raw(width, height, rgba)?;
            let mut png_bytes = Vec::new();
            img.write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
                .ok()?;

            let encoded = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
            Some(format!("data:image/png;base64,{}", encoded))
        })();

        if !icon_info.hbmColor.0.is_null() {
            let _ = DeleteObject(icon_info.hbmColor);
        }
        if !icon_info.hbmMask.0.is_null() {
            let _ = DeleteObject(icon_info.hbmMask);
        }
        let _ = DestroyIcon(hicon);

        result
    }
}

pub fn open_desktop_item(path: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::{w, PCWSTR};
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let wide = to_wide_null(path);
        unsafe {
            let hinst = ShellExecuteW(
                HWND::default(),
                w!("open"),
                PCWSTR(wide.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            );
            if (hinst.0 as isize) <= 32 {
                return Err(format!("无法打开文件 (ShellExecuteW code {:?})", hinst.0));
            }
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Only supported on Windows".to_string())
    }
}

pub fn reveal_in_explorer(path: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Only supported on Windows".to_string())
    }
}

pub fn move_to_recycle_bin(path: &str) -> Result<(), String> {
    move_paths_to_recycle_bin(&[path.to_string()])
}

pub fn move_paths_to_recycle_bin(paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::{
            SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_SILENT, FO_DELETE,
            SHFILEOPSTRUCTW,
        };

        let mut wide: Vec<u16> = Vec::new();
        for p in paths {
            wide.extend(std::ffi::OsStr::new(p).encode_wide());
            wide.push(0);
        }
        wide.push(0); // double-null terminated list

        let mut op = SHFILEOPSTRUCTW {
            wFunc: FO_DELETE,
            pFrom: PCWSTR(wide.as_ptr()),
            fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT).0 as u16,
            ..Default::default()
        };

        unsafe {
            let res = SHFileOperationW(&mut op);
            if res != 0 {
                return Err(format!("移入回收站失败 (code {})", res));
            }
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = paths;
        Err("Only supported on Windows".to_string())
    }
}

pub fn query_recycle_bin() -> RecycleBinInfo {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::{SHQueryRecycleBinW, SHQUERYRBINFO};

        let mut info = SHQUERYRBINFO {
            cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32,
            ..Default::default()
        };
        unsafe {
            if SHQueryRecycleBinW(PCWSTR::null(), &mut info).is_ok() {
                return RecycleBinInfo {
                    item_count: info.i64NumItems.max(0) as u64,
                    size_bytes: info.i64Size.max(0) as u64,
                };
            }
        }
        RecycleBinInfo::default()
    }
    #[cfg(not(windows))]
    {
        RecycleBinInfo::default()
    }
}

pub fn empty_recycle_bin() -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::Shell::{
            SHEmptyRecycleBinW, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND,
        };

        let current = query_recycle_bin();
        if current.item_count == 0 && current.size_bytes == 0 {
            return Ok(());
        }

        unsafe {
            SHEmptyRecycleBinW(
                HWND::default(),
                PCWSTR::null(),
                SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
            )
            .map_err(|e| format!("清空回收站失败: {}", e))?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Ok(())
    }
}

pub fn open_recycle_bin() -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("shell:RecycleBinFolder")
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("Only supported on Windows".to_string())
    }
}

pub fn rename_desktop_item(old_path: &str, new_name: &str) -> Result<String, String> {
    let trimmed = new_name.trim();
    if trimmed.is_empty() || trimmed.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|']) {
        return Err("文件名包含非法字符".to_string());
    }
    let src = Path::new(old_path);
    let parent = src.parent().ok_or("无法获取文件父目录")?;
    let mut final_name = trimmed.to_string();
    if let Some(ext) = src.extension().and_then(|e| e.to_str()) {
        if (ext.eq_ignore_ascii_case("lnk") || ext.eq_ignore_ascii_case("url"))
            && !final_name
                .to_lowercase()
                .ends_with(&format!(".{}", ext.to_lowercase()))
        {
            final_name.push('.');
            final_name.push_str(ext);
        }
    }
    let dst = parent.join(&final_name);
    fs::rename(src, &dst).map_err(|e| format!("重命名失败: {}", e))?;
    Ok(dst.to_string_lossy().to_string())
}

/// Returns (defview_hwnd, syslistview32_hwnd) without ever hiding SHELLDLL_DefView
/// (on Windows 11 24H2/25H2 hiding SHELLDLL_DefView turns the desktop wallpaper black!).
#[cfg(windows)]
fn find_desktop_views() -> Option<(
    windows::Win32::Foundation::HWND,
    windows::Win32::Foundation::HWND,
)> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, FindWindowW};

    unsafe {
        if let Ok(progman) = FindWindowW(w!("Progman"), PCWSTR::null()) {
            if !progman.0.is_null() {
                if let Ok(defview) = FindWindowExW(
                    progman,
                    HWND::default(),
                    w!("SHELLDLL_DefView"),
                    PCWSTR::null(),
                ) {
                    if !defview.0.is_null() {
                        if let Ok(listview) = FindWindowExW(
                            defview,
                            HWND::default(),
                            w!("SysListView32"),
                            PCWSTR::null(),
                        ) {
                            if !listview.0.is_null() {
                                return Some((defview, listview));
                            }
                        }
                    }
                }
            }
        }

        let mut worker = HWND::default();
        for _ in 0..64 {
            match FindWindowExW(HWND::default(), worker, w!("WorkerW"), PCWSTR::null()) {
                Ok(w_hwnd) if !w_hwnd.0.is_null() => {
                    worker = w_hwnd;
                    if let Ok(defview) = FindWindowExW(
                        worker,
                        HWND::default(),
                        w!("SHELLDLL_DefView"),
                        PCWSTR::null(),
                    ) {
                        if !defview.0.is_null() {
                            if let Ok(listview) = FindWindowExW(
                                defview,
                                HWND::default(),
                                w!("SysListView32"),
                                PCWSTR::null(),
                            ) {
                                if !listview.0.is_null() {
                                    return Some((defview, listview));
                                }
                            }
                        }
                    }
                }
                _ => break,
            }
        }
    }
    None
}

pub fn set_native_desktop_icons_visible(visible: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            IsWindowVisible, SendMessageW, ShowWindow, SW_HIDE, SW_SHOW, WM_COMMAND,
        };

        let Some((defview, listview)) = find_desktop_views() else {
            return Err("未找到 Windows 桌面图标列表 (SysListView32)".to_string());
        };

        unsafe {
            // Always guarantee SHELLDLL_DefView stays visible so wallpaper NEVER turns black!
            if !IsWindowVisible(defview).as_bool() {
                let _ = ShowWindow(defview, SW_SHOW);
            }

            let currently_visible = IsWindowVisible(listview).as_bool();
            if currently_visible != visible {
                // Official Windows Explorer "Show desktop icons" command (0x7402).
                // Toggles ONLY SysListView32 while keeping the Win11 wallpaper intact.
                let _ = SendMessageW(defview, WM_COMMAND, WPARAM(0x7402), LPARAM(0));

                // Fallback if Explorer command didn't flip SysListView32 directly
                if IsWindowVisible(listview).as_bool() != visible {
                    let _ = ShowWindow(listview, if visible { SW_SHOW } else { SW_HIDE });
                }
            }

            Ok(IsWindowVisible(listview).as_bool())
        }
    }
    #[cfg(not(windows))]
    {
        Ok(visible)
    }
}

pub fn get_native_desktop_icons_visible() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{IsWindowVisible, ShowWindow, SW_SHOW};
        if let Some((defview, listview)) = find_desktop_views() {
            unsafe {
                // Self-heal wallpaper if an older build had hidden SHELLDLL_DefView
                if !IsWindowVisible(defview).as_bool() {
                    let _ = ShowWindow(defview, SW_SHOW);
                }
                IsWindowVisible(listview).as_bool()
            }
        } else {
            true
        }
    }
    #[cfg(not(windows))]
    {
        true
    }
}

#[cfg(windows)]
unsafe fn find_desktop_host_hwnd() -> Option<windows::Win32::Foundation::HWND> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, FindWindowW};

    if let Ok(progman) = FindWindowW(w!("Progman"), PCWSTR::null()) {
        if !progman.0.is_null() {
            if let Ok(defview) =
                FindWindowExW(progman, HWND::default(), w!("SHELLDLL_DefView"), PCWSTR::null())
            {
                if !defview.0.is_null() {
                    return Some(progman);
                }
            }
        }
    }

    let mut worker = HWND::default();
    for _ in 0..64 {
        match FindWindowExW(HWND::default(), worker, w!("WorkerW"), PCWSTR::null()) {
            Ok(w_hwnd) if !w_hwnd.0.is_null() => {
                worker = w_hwnd;
                if let Ok(defview) =
                    FindWindowExW(worker, HWND::default(), w!("SHELLDLL_DefView"), PCWSTR::null())
                {
                    if !defview.0.is_null() {
                        return Some(worker);
                    }
                }
            }
            _ => break,
        }
    }

    if let Ok(progman) = FindWindowW(w!("Progman"), PCWSTR::null()) {
        if !progman.0.is_null() {
            return Some(progman);
        }
    }
    None
}

/// Finds the exact `hwndInsertAfter` anchor so `my_hwnd` sits IMMEDIATELY ABOVE `desktop_host`
/// (visible on Win+D / Show Desktop!) and STRICTLY BELOW every normal app window.
#[cfg(windows)]
unsafe fn find_insert_after_above_desktop(
    my_hwnd: windows::Win32::Foundation::HWND,
) -> windows::Win32::Foundation::HWND {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindow, GetWindowLongPtrW, IsWindowVisible, GWLP_HWNDPARENT, GWL_EXSTYLE, GW_HWNDPREV,
        HWND_BOTTOM, HWND_NOTOPMOST, WS_EX_TOPMOST,
    };

    let Some(desktop_host) = find_desktop_host_hwnd() else {
        return HWND_BOTTOM;
    };

    let mut cur = desktop_host;
    for _ in 0..256 {
        let Ok(prev) = GetWindow(cur, GW_HWNDPREV) else {
            break;
        };
        if prev.0.is_null() {
            break;
        }
        cur = prev;

        if cur == my_hwnd {
            continue;
        }
        // Skip hidden helper windows (IME / MSCTFIME / etc.)
        if !IsWindowVisible(cur).as_bool() {
            continue;
        }
        // Skip windows owned by us
        if GetWindowLongPtrW(cur, GWLP_HWNDPARENT) == my_hwnd.0 as isize {
            continue;
        }
        // If we reached the topmost band (e.g. Taskbar during Win+D!), place at top of non-topmost band
        let ex = GetWindowLongPtrW(cur, GWL_EXSTYLE);
        if (ex & WS_EX_TOPMOST.0 as isize) != 0 {
            return HWND_NOTOPMOST;
        }
        // `cur` is the lowest visible normal application window above the desktop:
        // inserting AFTER `cur` puts us strictly BELOW `cur` and strictly ABOVE `desktop_host`!
        return cur;
    }

    HWND_NOTOPMOST
}

/// Read-only fast check: returns true if `my_hwnd` was minimized, hidden, or is no longer
/// the first visible window immediately above `desktop_host` (e.g. after pressing Win+D).
#[cfg(windows)]
unsafe fn desktop_zorder_needs_fix(my_hwnd: windows::Win32::Foundation::HWND) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindow, GetWindowLongPtrW, IsIconic, IsWindowVisible, GWLP_HWNDPARENT, GWL_EXSTYLE,
        GW_HWNDPREV, WS_EX_TOPMOST,
    };

    if IsIconic(my_hwnd).as_bool() || !IsWindowVisible(my_hwnd).as_bool() {
        return true;
    }

    let Some(desktop_host) = find_desktop_host_hwnd() else {
        return false;
    };

    let mut cur = desktop_host;
    for _ in 0..256 {
        let Ok(prev) = GetWindow(cur, GW_HWNDPREV) else {
            break;
        };
        if prev.0.is_null() {
            break;
        }
        cur = prev;

        if cur == my_hwnd {
            // We ARE the very first visible window directly above desktop_host -> perfect!
            return false;
        }
        if !IsWindowVisible(cur).as_bool() {
            continue;
        }
        if GetWindowLongPtrW(cur, GWLP_HWNDPARENT) == my_hwnd.0 as isize {
            continue;
        }
        let ex = GetWindowLongPtrW(cur, GWL_EXSTYLE);
        if (ex & WS_EX_TOPMOST.0 as isize) != 0 {
            // Hit topmost band before finding my_hwnd -> we sank below desktop_host (Win+D)!
            return true;
        }
        // Another normal visible window sits between us and desktop_host -> need to re-anchor!
        return true;
    }

    // Reached top without finding my_hwnd -> we sank below desktop_host!
    true
}

#[cfg(windows)]
unsafe fn enforce_above_desktop_zorder(my_hwnd: windows::Win32::Foundation::HWND) {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, IsIconic, IsWindowVisible, SetWindowLongPtrW, SetWindowPos, ShowWindow,
        GWLP_HWNDPARENT, HWND_NOTOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_SHOWNOACTIVATE,
    };

    if let Some(desktop_host) = find_desktop_host_hwnd() {
        let cur_owner = GetWindowLongPtrW(my_hwnd, GWLP_HWNDPARENT);
        if cur_owner != desktop_host.0 as isize {
            SetWindowLongPtrW(my_hwnd, GWLP_HWNDPARENT, desktop_host.0 as isize);
        }
    }

    if IsIconic(my_hwnd).as_bool() || !IsWindowVisible(my_hwnd).as_bool() {
        let _ = ShowWindow(my_hwnd, SW_SHOWNOACTIVATE);
    }

    let anchor = find_insert_after_above_desktop(my_hwnd);
    if anchor == HWND_NOTOPMOST {
        let _ = SetWindowPos(
            my_hwnd,
            HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    } else {
        let _ = SetWindowPos(
            my_hwnd,
            anchor,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

#[cfg(windows)]
unsafe extern "system" fn desktop_wndproc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::{LRESULT, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallWindowProcW, DefWindowProcW, SetWindowPos, SystemParametersInfoW, SC_MINIMIZE,
        SPI_GETWORKAREA, SWP_NOACTIVATE, SWP_NOZORDER, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
        WA_INACTIVE, WINDOWPOS, WM_ACTIVATE, WM_DISPLAYCHANGE, WM_DPICHANGED, WM_SETTINGCHANGE,
        WM_SYSCOMMAND, WM_WINDOWPOSCHANGING, WNDPROC,
    };

    match msg {
        WM_SYSCOMMAND => {
            // Block Win+M / Win+D minimize commands
            if (wparam.0 & 0xFFF0) == SC_MINIMIZE as usize {
                return LRESULT(0);
            }
        }
        WM_WINDOWPOSCHANGING => {
            if LOCK_TO_BOTTOM.load(Ordering::Relaxed) && lparam.0 != 0 {
                let wp = lparam.0 as *mut WINDOWPOS;
                if ((*wp).flags & SWP_NOZORDER).0 == 0 {
                    (*wp).hwndInsertAfter = find_insert_after_above_desktop(hwnd);
                }
            }
        }
        WM_ACTIVATE => {
            let active_state = (wparam.0 & 0xFFFF) as u32;
            if active_state == WA_INACTIVE {
                // Whenever user clicks any normal app (WeChat, Browser, IDE, etc.),
                // immediately re-engage desktop layer lock so FluentDesk never covers apps!
                LOCK_TO_BOTTOM.store(true, Ordering::Relaxed);
                enforce_above_desktop_zorder(hwnd);
            }
        }
        WM_DISPLAYCHANGE | WM_DPICHANGED | WM_SETTINGCHANGE => {
            let mut work_area = RECT::default();
            if SystemParametersInfoW(
                SPI_GETWORKAREA,
                0,
                Some(&mut work_area as *mut _ as *mut _),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            )
            .is_ok()
            {
                let width = (work_area.right - work_area.left).max(640);
                let height = (work_area.bottom - work_area.top).max(480);
                let anchor = find_insert_after_above_desktop(hwnd);
                let _ = SetWindowPos(
                    hwnd,
                    anchor,
                    work_area.left,
                    work_area.top,
                    width,
                    height,
                    SWP_NOACTIVATE,
                );
            }
        }
        _ => {}
    }

    let orig = ORIGINAL_WNDPROC.load(Ordering::Relaxed);
    if orig != 0 {
        let orig_fn: WNDPROC = std::mem::transmute(orig);
        return CallWindowProcW(orig_fn, hwnd, msg, wparam, lparam);
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

pub fn is_another_instance_running() -> bool {
    #[cfg(windows)]
    {
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::WindowsAndMessaging::FindWindowW;
        unsafe {
            if let Ok(existing) = FindWindowW(PCWSTR::null(), w!("FluentDesk · 灵境桌面")) {
                return !existing.0.is_null();
            }
        }
        false
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Initializes FluentDesk strictly on the desktop bottom layer (below all apps, above wallpaper),
/// owned by Progman so Win+D does not minimize it, and never steals focus on launch.
pub fn init_desktop_bottom_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{HWND, RECT};
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, ShowWindow, SystemParametersInfoW,
            GWLP_HWNDPARENT, GWLP_WNDPROC, GWL_EXSTYLE, GWL_STYLE, SPI_GETWORKAREA,
            SWP_FRAMECHANGED, SWP_NOACTIVATE, SW_SHOWNOACTIVATE,
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WS_EX_APPWINDOW, WS_EX_LAYERED,
            WS_EX_TOOLWINDOW, WS_MAXIMIZEBOX, WS_MINIMIZEBOX,
        };

        let raw = window.hwnd().map_err(|e| e.to_string())?;
        let hwnd = HWND(raw.0 as *mut core::ffi::c_void);

        let mut work_area = RECT::default();
        unsafe {
            let _ = SystemParametersInfoW(
                SPI_GETWORKAREA,
                0,
                Some(&mut work_area as *mut _ as *mut _),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            );

            // 1. Install subclass hook FIRST
            if ORIGINAL_WNDPROC.load(Ordering::Relaxed) == 0 {
                let prev = SetWindowLongPtrW(hwnd, GWLP_WNDPROC, desktop_wndproc as *const () as isize);
                ORIGINAL_WNDPROC.store(prev, Ordering::Relaxed);
            }
            LOCK_TO_BOTTOM.store(true, Ordering::Relaxed);

            // 2. Show via Tauri so tao's internal WindowFlags::VISIBLE stays true
            let _ = window.show();

            // 3. Strip minimize/maximize capability so Win+M / Win+D cannot minimize FluentDesk
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            let clean_style = style & !((WS_MINIMIZEBOX.0 | WS_MAXIMIZEBOX.0) as isize);
            SetWindowLongPtrW(hwnd, GWL_STYLE, clean_style);

            // 4. Hide from Alt+Tab and Taskbar and set WS_EX_LAYERED once persistently
            //    so toggling WS_EX_TRANSPARENT later never flashes DWM shadows
            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let new_style = (ex_style | WS_EX_TOOLWINDOW.0 as isize | WS_EX_LAYERED.0 as isize)
                & !(WS_EX_APPWINDOW.0 as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);

            // 5. Set Desktop Host (Progman/WorkerW) as Owner AFTER window.show()
            // so Win+D ("Show Desktop") raises FluentDesk together with the wallpaper!
            if let Some(desktop_host) = find_desktop_host_hwnd() {
                SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, desktop_host.0 as isize);
            }

            // 6. Lock geometry to monitor work area strictly ABOVE desktop_host and BELOW normal apps
            let width = (work_area.right - work_area.left).max(640);
            let height = (work_area.bottom - work_area.top).max(480);
            let anchor = find_insert_after_above_desktop(hwnd);
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                hwnd,
                anchor,
                work_area.left,
                work_area.top,
                width,
                height,
                SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Ok(())
    }
}

/// When `foreground_temporarily == false` (default): strictly locked to HWND_BOTTOM behind all apps.
/// When `foreground_temporarily == true` (only when user opens Control Center from Tray):
/// raises to normal HWND_NOTOPMOST (NEVER HWND_TOPMOST!), and auto-sinks back to HWND_BOTTOM on blur or close.
pub fn set_window_z_layer(
    window: &tauri::WebviewWindow,
    foreground_temporarily: bool,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            SetForegroundWindow, SetWindowPos, HWND_NOTOPMOST, HWND_TOP, SWP_NOMOVE, SWP_NOSIZE,
        };

        let raw = window.hwnd().map_err(|e| e.to_string())?;
        let hwnd = HWND(raw.0 as *mut core::ffi::c_void);
        unsafe {
            if foreground_temporarily {
                LOCK_TO_BOTTOM.store(false, Ordering::Relaxed);
                // Ensure never topmost, just normal foreground temporarily
                let _ = SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
                let _ = SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
                let _ = SetForegroundWindow(hwnd);
            } else {
                LOCK_TO_BOTTOM.store(true, Ordering::Relaxed);
                enforce_above_desktop_zorder(hwnd);
            }
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (window, foreground_temporarily);
        Ok(())
    }
}

/// Initiates a genuine Windows Shell OLE drag-and-drop session (SHCreateDataObject + SHDoDragDrop)
/// so files dragged out of FluentDesk are natively accepted by WeChat, QQ, DingTalk, Feishu,
/// Chrome/Edge, Explorer, Office/WPS, VS Code, and FluentDesk's own fences/folders/shredder.
/// MUST be called on the STA main UI thread (e.g. via `app.run_on_main_thread`).
pub fn start_native_file_drag(hwnd_raw: isize, paths: &[String]) -> Result<String, String> {
    if paths.is_empty() {
        return Ok("none".to_string());
    }
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::System::Com::{CoTaskMemFree, IDataObject};
        use windows::Win32::System::Ole::{
            IDropSource, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_MOVE,
        };
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
        use windows::Win32::UI::Shell::Common::ITEMIDLIST;
        use windows::Win32::UI::Shell::{ILFindLastID, SHCreateDataObject, SHDoDragDrop, SHParseDisplayName};

        // Guard: if the user already released the left mouse button before IPC arrived, abort cleanly
        let lbutton_down = unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 };
        if !lbutton_down {
            return Ok("cancelled".to_string());
        }

        let valid_paths: Vec<PathBuf> = paths
            .iter()
            .map(PathBuf::from)
            .filter(|p| p.exists())
            .collect();
        if valid_paths.is_empty() {
            return Err("拖拽的文件不存在".to_string());
        }

        let parent_dir = valid_paths[0]
            .parent()
            .ok_or_else(|| "无法解析文件所在目录".to_string())?;
        let parent_wide = to_wide_null(&parent_dir.to_string_lossy());

        unsafe {
            let mut parent_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
            SHParseDisplayName(PCWSTR(parent_wide.as_ptr()), None, &mut parent_pidl, 0, None)
                .map_err(|e| format!("解析父目录 PIDL 失败: {}", e))?;

            let mut full_pidls: Vec<*mut ITEMIDLIST> = Vec::with_capacity(valid_paths.len());
            let mut child_ptrs: Vec<*const ITEMIDLIST> = Vec::with_capacity(valid_paths.len());

            for p in &valid_paths {
                let p_wide = to_wide_null(&p.to_string_lossy());
                let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                if SHParseDisplayName(PCWSTR(p_wide.as_ptr()), None, &mut pidl, 0, None).is_ok()
                    && !pidl.is_null()
                {
                    let last = ILFindLastID(pidl);
                    if !last.is_null() {
                        full_pidls.push(pidl);
                        child_ptrs.push(last as *const ITEMIDLIST);
                    } else {
                        CoTaskMemFree(Some(pidl as *const _));
                    }
                }
            }

            let data_obj_res: Result<IDataObject, String> = if child_ptrs.is_empty() {
                Err("无法构建文件拖拽对象".to_string())
            } else {
                SHCreateDataObject(Some(parent_pidl as *const ITEMIDLIST), Some(&child_ptrs), None)
                    .map_err(|e| format!("SHCreateDataObject 失败: {}", e))
            };

            for pidl in full_pidls {
                CoTaskMemFree(Some(pidl as *const _));
            }
            CoTaskMemFree(Some(parent_pidl as *const _));

            let data_obj = data_obj_res?;
            let allowed = DROPEFFECT_COPY | DROPEFFECT_MOVE | DROPEFFECT_LINK;
            let hwnd = HWND(hwnd_raw as *mut core::ffi::c_void);

            // Passing None for IDropSource instructs Windows Shell to supply its default IDropSource
            // with native Windows 11 translucent icon drag preview & cursor badges.
            let performed = SHDoDragDrop(hwnd, &data_obj, None::<&IDropSource>, allowed)
                .unwrap_or(DROPEFFECT(0));

            let label = if (performed.0 & DROPEFFECT_MOVE.0) != 0 {
                "move"
            } else if (performed.0 & DROPEFFECT_COPY.0) != 0 {
                "copy"
            } else if (performed.0 & DROPEFFECT_LINK.0) != 0 {
                "link"
            } else {
                "none"
            };
            Ok(label.to_string())
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (hwnd_raw, paths);
        Ok("none".to_string())
    }
}

/// Copies one or more file paths onto the native Windows Clipboard as CF_HDROP,
/// enabling direct Ctrl+V pasting into WeChat, QQ, Explorer, DingTalk, etc.
pub fn copy_paths_to_clipboard(paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::Foundation::{GlobalFree, BOOL, HANDLE, HWND, POINT};
        use windows::Win32::System::DataExchange::{
            CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
        };
        use windows::Win32::System::Memory::{
            GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT,
        };
        use windows::Win32::UI::Shell::DROPFILES;

        const CF_HDROP_FMT: u32 = 15;

        let mut wide: Vec<u16> = Vec::new();
        for p in paths {
            if Path::new(p).exists() {
                wide.extend(std::ffi::OsStr::new(p).encode_wide());
                wide.push(0);
            }
        }
        if wide.is_empty() {
            return Err("文件不存在，无法复制".to_string());
        }
        wide.push(0); // double null terminator

        let header_size = std::mem::size_of::<DROPFILES>();
        let data_bytes = wide.len() * std::mem::size_of::<u16>();
        let total_size = header_size + data_bytes;

        unsafe {
            let hmem = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_size)
                .map_err(|e| format!("分配剪贴板内存失败: {}", e))?;
            let ptr = GlobalLock(hmem) as *mut u8;
            if ptr.is_null() {
                let _ = GlobalFree(hmem);
                return Err("锁定剪贴板内存失败".to_string());
            }

            let df = DROPFILES {
                pFiles: header_size as u32,
                pt: POINT { x: 0, y: 0 },
                fNC: BOOL(0),
                fWide: BOOL(1),
            };
            std::ptr::copy_nonoverlapping(&df as *const DROPFILES as *const u8, ptr, header_size);
            std::ptr::copy_nonoverlapping(
                wide.as_ptr() as *const u8,
                ptr.add(header_size),
                data_bytes,
            );
            let _ = GlobalUnlock(hmem);

            if OpenClipboard(HWND::default()).is_err() {
                let _ = GlobalFree(hmem);
                return Err("打开系统剪贴板失败".to_string());
            }
            let _ = EmptyClipboard();
            let set_res = SetClipboardData(CF_HDROP_FMT, HANDLE(hmem.0));
            let _ = CloseClipboard();

            if set_res.is_err() {
                let _ = GlobalFree(hmem);
                return Err("写入剪贴板失败".to_string());
            }
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = paths;
        Err("Only supported on Windows".to_string())
    }
}

/// Moves or copies one or more files/folders into `dest_dir` via Windows Shell (`SHFileOperationW`),
/// supporting undo and automatic collision renaming so existing files are never silently overwritten.
pub fn move_or_copy_paths_to_dir(
    paths: &[String],
    dest_dir: &str,
    move_files: bool,
) -> Result<Vec<String>, String> {
    let dest = PathBuf::from(dest_dir);
    if !dest.exists() || !dest.is_dir() {
        return Err("目标文件夹不存在".to_string());
    }

    let dest_norm = dest
        .canonicalize()
        .unwrap_or_else(|_| dest.clone())
        .to_string_lossy()
        .to_lowercase();

    let mut existing_in_dest: Vec<String> = Vec::new();
    let mut to_transfer: Vec<PathBuf> = Vec::new();

    for raw in paths {
        let src = PathBuf::from(raw);
        if !src.exists() {
            continue;
        }
        let src_norm = src
            .canonicalize()
            .unwrap_or_else(|_| src.clone())
            .to_string_lossy()
            .to_lowercase();

        // Prevent moving/copying a folder into itself or one of its own descendants
        if src_norm == dest_norm || dest_norm.starts_with(&format!("{}\\", src_norm)) {
            continue;
        }

        // If the item is already directly inside `dest_dir`, skip disk op and return it
        if let Some(parent) = src.parent() {
            let parent_norm = parent
                .canonicalize()
                .unwrap_or_else(|_| parent.to_path_buf())
                .to_string_lossy()
                .to_lowercase();
            if parent_norm == dest_norm {
                existing_in_dest.push(src.to_string_lossy().to_string());
                continue;
            }
        }

        to_transfer.push(src);
    }

    if to_transfer.is_empty() {
        return Ok(existing_in_dest);
    }

    // Snapshot existing filenames in dest_dir before transfer so we can report the exact resulting paths
    let before_entries: std::collections::HashSet<String> = fs::read_dir(&dest)
        .ok()
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path().to_string_lossy().to_lowercase())
                .collect()
        })
        .unwrap_or_default();

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::{
            SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOCONFIRMMKDIR,
            FOF_RENAMEONCOLLISION, FOF_SILENT, FO_COPY, FO_MOVE, SHFILEOPSTRUCTW,
        };

        let mut from_wide: Vec<u16> = Vec::new();
        for p in &to_transfer {
            from_wide.extend(p.as_os_str().encode_wide());
            from_wide.push(0);
        }
        from_wide.push(0);

        let mut to_wide: Vec<u16> = dest.as_os_str().encode_wide().collect();
        to_wide.push(0);
        to_wide.push(0);

        let mut op = SHFILEOPSTRUCTW {
            wFunc: if move_files { FO_MOVE } else { FO_COPY },
            pFrom: PCWSTR(from_wide.as_ptr()),
            pTo: PCWSTR(to_wide.as_ptr()),
            fFlags: (FOF_ALLOWUNDO
                | FOF_RENAMEONCOLLISION
                | FOF_NOCONFIRMATION
                | FOF_NOCONFIRMMKDIR
                | FOF_SILENT)
                .0 as u16,
            ..Default::default()
        };

        unsafe {
            let res = SHFileOperationW(&mut op);
            if res != 0 {
                return Err(format!(
                    "{}文件失败 (code {})",
                    if move_files { "移动" } else { "复制" },
                    res
                ));
            }
        }
    }

    let mut result_paths = existing_in_dest;
    if let Ok(rd) = fs::read_dir(&dest) {
        for entry in rd.flatten() {
            let p = entry.path();
            let low = p.to_string_lossy().to_lowercase();
            if !before_entries.contains(&low) {
                result_paths.push(p.to_string_lossy().to_string());
            }
        }
    }

    // Fallback: if nothing appeared in diff, derive expected destination names
    if result_paths.is_empty() {
        for p in &to_transfer {
            if let Some(name) = p.file_name() {
                result_paths.push(dest.join(name).to_string_lossy().to_string());
            }
        }
    }

    Ok(result_paths)
}

/// Imports external files (e.g. dragged from WeChat, QQ, Explorer, or Downloads into a Fence)
/// safely into the user's Desktop directory via copy-with-collision-rename.
pub fn import_paths_to_desktop(paths: &[String]) -> Result<Vec<String>, String> {
    let desktop = dirs::desktop_dir().ok_or("无法定位用户桌面目录")?;
    move_or_copy_paths_to_dir(paths, &desktop.to_string_lossy(), false)
}

#[cfg(windows)]
const AUTO_START_RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(windows)]
const AUTO_START_VALUE_NAME: &str = "FluentDesk";

/// Reads whether FluentDesk is currently registered in HKCU\...\Run (default is disabled/false).
pub fn get_auto_start_enabled() -> bool {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::System::Registry::{
            RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
            REG_VALUE_TYPE,
        };

        let subkey = to_wide_null(AUTO_START_RUN_SUBKEY);
        let value_name = to_wide_null(AUTO_START_VALUE_NAME);
        let mut hkey = HKEY::default();

        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_READ,
                &mut hkey,
            )
            .is_err()
            {
                return false;
            }

            let mut val_type = REG_VALUE_TYPE::default();
            let mut size: u32 = 0;
            let exists = RegQueryValueExW(
                hkey,
                PCWSTR(value_name.as_ptr()),
                None,
                Some(&mut val_type),
                None,
                Some(&mut size),
            )
            .is_ok()
                && size > 2;

            let _ = RegCloseKey(hkey);
            exists
        }
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Enables or disables Windows boot auto-start via HKCU\Software\Microsoft\Windows\CurrentVersion\Run.
/// Requires no admin rights and cleanly deletes the registry value when disabled.
pub fn set_auto_start_enabled(enabled: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
        use windows::Win32::System::Registry::{
            RegCloseKey, RegCreateKeyW, RegDeleteValueW, RegSetValueExW, HKEY,
            HKEY_CURRENT_USER, REG_SZ,
        };

        let subkey = to_wide_null(AUTO_START_RUN_SUBKEY);
        let value_name = to_wide_null(AUTO_START_VALUE_NAME);
        let mut hkey = HKEY::default();

        unsafe {
            RegCreateKeyW(HKEY_CURRENT_USER, PCWSTR(subkey.as_ptr()), &mut hkey)
                .ok()
                .map_err(|e| format!("打开系统启动项注册表失败: {}", e))?;

            let res = if enabled {
                let exe = std::env::current_exe()
                    .map_err(|e| format!("无法获取当前程序路径: {}", e))?;
                let cmd = format!("\"{}\"", exe.to_string_lossy());
                let wide_cmd = to_wide_null(&cmd);
                let byte_slice = std::slice::from_raw_parts(
                    wide_cmd.as_ptr() as *const u8,
                    wide_cmd.len() * std::mem::size_of::<u16>(),
                );
                RegSetValueExW(hkey, PCWSTR(value_name.as_ptr()), 0, REG_SZ, Some(byte_slice))
                    .ok()
                    .map_err(|e| format!("写入开机自启动失败: {}", e))
            } else {
                let del = RegDeleteValueW(hkey, PCWSTR(value_name.as_ptr()));
                if del.is_ok() || del == ERROR_FILE_NOT_FOUND {
                    Ok(())
                } else {
                    Err(format!("移除开机自启动失败: {:?}", del))
                }
            };

            let _ = RegCloseKey(hkey);
            res?;
        }
        Ok(get_auto_start_enabled())
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Ok(false)
    }
}
