use crate::displays::WorkArea;
#[cfg(windows)]
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
#[cfg(windows)]
use std::io::Cursor;
use std::path::{Path, PathBuf};
#[cfg(windows)]
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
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
    pub icon_data_url: Option<Arc<str>>,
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
pub(crate) struct InteractiveState {
    pub(crate) rects: Vec<HitRect>,
    pub(crate) force_interactive: bool,
    #[cfg(windows)]
    playing_video: bool,
}

static INTERACTIVE_STATE: OnceLock<Mutex<HashMap<String, InteractiveState>>> = OnceLock::new();
// Only the window temporarily raised from the tray may leave the desktop layer.
#[cfg(windows)]
static RAISED_HWND: AtomicIsize = AtomicIsize::new(0);

pub(crate) fn interactive_state() -> &'static Mutex<HashMap<String, InteractiveState>> {
    INTERACTIVE_STATE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn update_interactive_regions(
    label: &str,
    rects: Vec<HitRect>,
    force_interactive: bool,
    playing_video: bool,
) {
    #[cfg(not(windows))]
    let _ = playing_video;
    interactive_state().lock().unwrap().insert(
        label.to_owned(),
        InteractiveState {
            rects,
            force_interactive,
            #[cfg(windows)]
            playing_video,
        },
    );
    #[cfg(target_os = "macos")]
    crate::desktop_macos::invalidate_hit_test();
}

pub fn forget_window(label: &str) {
    interactive_state().lock().unwrap().remove(label);
    #[cfg(target_os = "macos")]
    crate::desktop_macos::invalidate_hit_test();
}

#[cfg(windows)]
fn set_click_through(hwnd: windows::Win32::Foundation::HWND, ignore: bool) {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_LAYERED,
        WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };
    // Keep WS_EX_LAYERED enabled to avoid tearing down the DWM surface on hover.
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let base =
            (ex | (WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0) as isize) & !(WS_EX_APPWINDOW.0 as isize);
        let bit = WS_EX_TRANSPARENT.0 as isize;
        let next = if ignore { base | bit } else { base & !bit };
        if next != ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
        }
    }
}

// Change the WebView budget only when entering or leaving a sustained idle
// period. Older WebView2 runtimes continue using their normal memory policy.
#[cfg(windows)]
fn set_idle_budget(win: &tauri::WebviewWindow, idle: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;
    let _ = win.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(view) = core.cast::<ICoreWebView2_19>() else {
            return;
        };
        let level = if idle {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        let _ = view.SetMemoryUsageTargetLevel(level);
    });
}

/// One cursor sample for all windows. Hit regions are in local physical pixels.
pub fn start_click_through_controller(app: tauri::AppHandle) {
    #[cfg(windows)]
    std::thread::spawn(move || {
        use std::time::Duration;
        use tauri::Manager;
        use windows::Win32::Foundation::{HWND, POINT, RECT};
        use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetWindowRect};

        #[derive(Default)]
        struct WindowState {
            ignoring: Option<bool>,
            idle_since: Option<std::time::Instant>,
            low_budget: bool,
        }
        let mut states: HashMap<String, WindowState> = HashMap::new();
        let mut tick: u32 = 0;
        loop {
            std::thread::sleep(Duration::from_millis(16));
            tick = tick.wrapping_add(1);
            let mut pt = POINT::default();
            if unsafe { GetCursorPos(&mut pt) }.is_err() {
                continue;
            }
            let status = crate::displays::status(&app);
            states.retain(|label, _| status.for_window(label).is_some());
            for screen in status.active() {
                let label = screen.label.as_ref().unwrap();
                let hwnd = HWND(screen.hwnd as *mut _);
                let area = screen.work;
                let mut rect = RECT::default();
                let resize = tick % 30 == 0
                    && unsafe { GetWindowRect(hwnd, &mut rect) }.is_ok()
                    && (rect.left != area.x
                        || rect.top != area.y
                        || rect.right - rect.left != area.width
                        || rect.bottom - rect.top != area.height);
                let anchor = tick % 12 == 0
                    && RAISED_HWND.load(Ordering::Relaxed) != screen.hwnd
                    && unsafe { desktop_zorder_needs_fix(hwnd) };
                let x = pt.x - area.x;
                let y = pt.y - area.y;
                let (ignore, playing_video) = {
                    let regions = interactive_state().lock().unwrap();
                    let Some(state) = regions.get(label) else {
                        continue;
                    };
                    let hit = state.force_interactive
                        || state.rects.iter().any(|r| {
                            x >= r.left - 6
                                && x <= r.right + 6
                                && y >= r.top - 6
                                && y <= r.bottom + 6
                        });
                    (!hit, state.playing_video)
                };
                if !states.contains_key(label) {
                    states.insert(label.clone(), WindowState::default());
                }
                let state = states.get_mut(label).unwrap();
                let low = if !ignore || playing_video {
                    state.idle_since = None;
                    false
                } else {
                    state
                        .idle_since
                        .get_or_insert_with(std::time::Instant::now)
                        .elapsed()
                        >= Duration::from_secs(30)
                };
                let budget_changed = low != state.low_budget;
                let change = state.ignoring != Some(ignore);
                if !change && !resize && !anchor && !budget_changed {
                    continue;
                }
                state.ignoring = Some(ignore);
                state.low_budget = low;
                let handle = app.clone();
                let label = label.clone();
                let _ = app.run_on_main_thread(move || {
                    let Some(win) = handle.get_webview_window(&label) else {
                        return;
                    };
                    let Ok(raw) = win.hwnd() else { return };
                    let h = HWND(raw.0 as *mut _);
                    if anchor && RAISED_HWND.load(Ordering::Relaxed) != h.0 as isize {
                        unsafe { enforce_above_desktop_zorder(h) };
                    }
                    if resize {
                        fit_work_area(&win, area);
                    }
                    if change {
                        set_click_through(h, ignore);
                    }
                    if budget_changed {
                        set_idle_budget(&win, low);
                    }
                });
            }
        }
    });
    #[cfg(target_os = "macos")]
    crate::desktop_macos::start_click_through_controller(app);
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = app;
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

// One allocation per icon, shared with the current desktop snapshot. Retain
// only the most recent version of an icon and discard removed files at refresh.
type IconCache = HashMap<String, (u64, Option<Arc<str>>)>;
static ICON_CACHE: OnceLock<Mutex<IconCache>> = OnceLock::new();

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
        "lnk" | "url" | "exe" | "bat" | "cmd" | "appref-ms" | "msi" | "msc" | "app" | "webloc"
        | "command" | "pkg" | "alias" => "apps",
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "csv"
        | "json" | "xml" | "rtf" | "epub" | "wps" | "et" | "dps" | "xmind" | "log" | "yaml"
        | "yml" | "toml" | "ini" | "pages" | "numbers" | "key" => "docs",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "ico" | "bmp" | "psd" | "fig" | "ai"
        | "tif" | "tiff" | "heic" | "heif" | "mp4" | "mov" | "mkv" | "avi" | "webm" | "mp3"
        | "wav" | "flac" | "aac" | "ogg" | "m4a" => "media",
        "zip" | "7z" | "rar" | "tar" | "gz" | "bz2" | "xz" | "iso" | "cab" | "dmg" => "archives",
        _ => "other",
    }
}

pub fn scan_desktop_items() -> Vec<DesktopItem> {
    let mut items = Vec::new();
    let cache = ICON_CACHE.get_or_init(Default::default);
    let mut old_icons = std::mem::take(&mut *cache.lock().unwrap());
    let mut icons = IconCache::new();

    #[cfg(windows)]
    let initialized = unsafe {
        windows::Win32::System::Com::CoInitializeEx(
            None,
            windows::Win32::System::Com::COINIT_APARTMENTTHREADED,
        )
        .is_ok()
    };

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

            if lower == "desktop.ini"
                || lower == "thumbs.db"
                || lower == ".ds_store"
                || lower == ".localized"
            {
                continue;
            }
            #[cfg(target_os = "macos")]
            if file_name.starts_with('.') {
                continue;
            }

            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };

            let raw_ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let is_macos_bundle = cfg!(target_os = "macos")
                && meta.is_dir()
                && matches!(raw_ext.as_str(), "app" | "pkg" | "prefpane" | "bundle");
            let is_dir = meta.is_dir() && !is_macos_bundle;
            let ext = if is_dir {
                "folder".to_string()
            } else {
                raw_ext
            };

            let display_name = if matches!(ext.as_str(), "lnk" | "url" | "app" | "webloc") {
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

            let icon_data_url = match old_icons.remove(&id) {
                Some((ts, icon)) if ts == modified => icon,
                _ => extract_icon_png_data_url(&path).map(Arc::<str>::from),
            };
            icons.insert(id.clone(), (modified, icon_data_url.clone()));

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

    #[cfg(windows)]
    if initialized {
        unsafe { windows::Win32::System::Com::CoUninitialize() };
    }
    *cache.lock().unwrap() = icons;
    items.sort_by_cached_key(|item| item.name.to_lowercase());
    items
}

#[cfg(target_os = "macos")]
fn extract_icon_png_data_url(path: &Path) -> Option<String> {
    crate::desktop_macos::extract_icon_png_data_url(path)
}

#[cfg(not(any(windows, target_os = "macos")))]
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
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::{DeleteObject, HBITMAP};
    use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
    use windows::Win32::UI::Shell::{
        IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_ICONONLY,
    };
    use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, ICONINFO};

    let wide = to_wide_null(&path.to_string_lossy());
    let mut shfi = SHFILEINFOW::default();

    unsafe {
        // Request an icon, never a document thumbnail. The default large
        // system icon is often only 32px, below the physical size at 125% DPI.
        let factory: windows::core::Result<IShellItemImageFactory> =
            SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None);
        if let Ok(factory) = factory {
            if let Ok(bitmap) = factory.GetImage(SIZE { cx: 48, cy: 48 }, SIIGBF_ICONONLY) {
                let result = icon_bitmap_url(bitmap, HBITMAP::default());
                let _ = DeleteObject(bitmap);
                if result.is_some() {
                    return result;
                }
            }
        }

        // Retain support for legacy icons with a separate transparency mask.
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

        let color = if icon_info.hbmColor.0.is_null() {
            icon_info.hbmMask
        } else {
            icon_info.hbmColor
        };
        let result = icon_bitmap_url(color, icon_info.hbmMask);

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

#[cfg(windows)]
unsafe fn icon_bitmap_url(
    hbm: windows::Win32::Graphics::Gdi::HBITMAP,
    mask: windows::Win32::Graphics::Gdi::HBITMAP,
) -> Option<String> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Gdi::{
        GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS,
    };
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
    if !has_alpha && mask.0.is_null() {
        ReleaseDC(HWND::default(), hdc);
        return None;
    }
    if !has_alpha {
        let mut mask_bgra = vec![0u8; (width * height * 4) as usize];
        let mask_lines = GetDIBits(
            hdc,
            mask,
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

    for px in bgra.chunks_exact_mut(4) {
        px.swap(0, 2);
    }
    let img = image::RgbaImage::from_raw(width, height, bgra)?;
    let mut png_bytes = Vec::new();
    img.write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
        .ok()?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
    Some(format!("data:image/png;base64,{}", encoded))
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::open_desktop_item(path)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = path;
        Err("当前平台暂不支持".to_string())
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::reveal_in_finder(path)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = path;
        Err("当前平台暂不支持".to_string())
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::move_paths_to_trash(paths)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = paths;
        Err("当前平台暂不支持".to_string())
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::query_trash()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::empty_trash()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::open_trash()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Err("当前平台暂不支持".to_string())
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
        if (ext.eq_ignore_ascii_case("lnk")
            || ext.eq_ignore_ascii_case("url")
            || ext.eq_ignore_ascii_case("app")
            || ext.eq_ignore_ascii_case("webloc"))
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::set_native_desktop_icons_visible(visible)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::get_native_desktop_icons_visible()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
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

// Multiple FluentDesk windows form one layer. Do not repeatedly push each
// other below the desktop when their work areas are on different monitors.
#[cfg(windows)]
unsafe fn same_process(hwnd: windows::Win32::Foundation::HWND) -> bool {
    let mut pid = 0;
    windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, Some(&mut pid));
    pid == std::process::id()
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
        if same_process(cur) || GetWindowLongPtrW(cur, GWLP_HWNDPARENT) == my_hwnd.0 as isize {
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
        if same_process(cur) || GetWindowLongPtrW(cur, GWLP_HWNDPARENT) == my_hwnd.0 as isize {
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
    subclass_id: usize,
    _data: usize,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::LRESULT;
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        SC_MINIMIZE, SWP_NOZORDER, WA_INACTIVE, WINDOWPOS, WM_ACTIVATE, WM_NCDESTROY,
        WM_SYSCOMMAND, WM_WINDOWPOSCHANGING,
    };

    let raw = hwnd.0 as isize;
    match msg {
        windows::Win32::UI::WindowsAndMessaging::WM_DISPLAYCHANGE
        | windows::Win32::UI::WindowsAndMessaging::WM_DPICHANGED
        | windows::Win32::UI::WindowsAndMessaging::WM_SETTINGCHANGE => {
            crate::displays::notify_change()
        }
        WM_SYSCOMMAND if (wparam.0 & 0xFFF0) == SC_MINIMIZE as usize => return LRESULT(0),
        WM_WINDOWPOSCHANGING if RAISED_HWND.load(Ordering::Relaxed) != raw && lparam.0 != 0 => {
            let wp = lparam.0 as *mut WINDOWPOS;
            if ((*wp).flags & SWP_NOZORDER).0 == 0 {
                (*wp).hwndInsertAfter = find_insert_after_above_desktop(hwnd);
            }
        }
        WM_ACTIVATE if (wparam.0 & 0xFFFF) as u32 == WA_INACTIVE => {
            let _ = RAISED_HWND.compare_exchange(raw, 0, Ordering::Relaxed, Ordering::Relaxed);
            enforce_above_desktop_zorder(hwnd);
        }
        WM_NCDESTROY => {
            let _ = RAISED_HWND.compare_exchange(raw, 0, Ordering::Relaxed, Ordering::Relaxed);
            let _ = RemoveWindowSubclass(hwnd, Some(desktop_wndproc), subclass_id);
        }
        _ => {}
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::is_another_instance_running()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        false
    }
}

pub fn fit_work_area(window: &tauri::WebviewWindow, area: WorkArea) {
    #[cfg(windows)]
    {
        use tauri::Emitter;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
        let Ok(raw) = window.hwnd() else { return };
        unsafe {
            let _ = SetWindowPos(
                HWND(raw.0 as *mut _),
                HWND::default(),
                area.x,
                area.y,
                area.width,
                area.height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            );
        }
        let _ = window.emit_to(
            window.label(),
            "workarea-changed",
            (area.width, area.height),
        );
    }
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::fit_work_area(window, area);
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = (window, area);
}

/// Must run on the window's owning thread. The subclass chain belongs to this HWND.
pub fn init_desktop_bottom_window(
    window: &tauri::WebviewWindow,
    area: WorkArea,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::Shell::SetWindowSubclass;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, GWL_STYLE, WS_MAXIMIZEBOX, WS_MINIMIZEBOX,
        };
        let raw = window.hwnd().map_err(|e| e.to_string())?;
        let hwnd = HWND(raw.0 as *mut _);
        unsafe {
            if !SetWindowSubclass(hwnd, Some(desktop_wndproc), 1, 0).as_bool() {
                return Err("安装桌面窗口消息处理失败".into());
            }
            // Position while hidden to avoid flashing on the primary display.
            fit_work_area(window, area);
            window.show().map_err(|e| e.to_string())?;
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            SetWindowLongPtrW(
                hwnd,
                GWL_STYLE,
                style & !((WS_MINIMIZEBOX.0 | WS_MAXIMIZEBOX.0) as isize),
            );
            set_click_through(hwnd, false);
            enforce_above_desktop_zorder(hwnd);
        }
    }
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::init_desktop_bottom_window(window, area)?;
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = (window, area);
    Ok(())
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
                RAISED_HWND.store(hwnd.0 as isize, Ordering::Relaxed);
                // Ensure never topmost, just normal foreground temporarily
                let _ = SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
                let _ = SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
                let _ = SetForegroundWindow(hwnd);
            } else {
                let _ = RAISED_HWND.compare_exchange(
                    hwnd.0 as isize,
                    0,
                    Ordering::Relaxed,
                    Ordering::Relaxed,
                );
                enforce_above_desktop_zorder(hwnd);
            }
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::set_window_z_layer(window, foreground_temporarily)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (window, foreground_temporarily);
        Ok(())
    }
}

/// Initiates a genuine Windows Shell OLE drag-and-drop session (SHCreateDataObject + SHDoDragDrop)
/// so files dragged out of FluentDesk are natively accepted by WeChat, QQ, DingTalk, Feishu,
/// Chrome/Edge, Explorer, Office/WPS, VS Code, and FluentDesk's own fences/folders/shredder.
/// MUST be called on the STA main UI thread (e.g. via `app.run_on_main_thread`).
#[cfg(windows)]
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::copy_paths_to_clipboard(paths)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = paths;
        Err("当前平台暂不支持".to_string())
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
        if src_norm == dest_norm
            || dest_norm.starts_with(&format!("{}{}", src_norm, std::path::MAIN_SEPARATOR))
        {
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
    #[cfg(not(windows))]
    {
        fn unique_dest_path(dest: &Path, name: &std::ffi::OsStr) -> PathBuf {
            let initial = dest.join(name);
            if !initial.exists() {
                return initial;
            }
            let p = Path::new(name);
            let stem = p
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| name.to_string_lossy().to_string());
            let ext = p
                .extension()
                .map(|e| format!(".{}", e.to_string_lossy()))
                .unwrap_or_default();
            for n in 2..10000 {
                let candidate = dest.join(format!("{} ({}){}", stem, n, ext));
                if !candidate.exists() {
                    return candidate;
                }
            }
            dest.join(format!(
                "{}_{}{}",
                stem,
                std::time::SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0),
                ext
            ))
        }

        fn copy_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
            let meta = fs::symlink_metadata(src)?;
            if meta.file_type().is_symlink() {
                let target = fs::read_link(src)?;
                #[cfg(unix)]
                std::os::unix::fs::symlink(target, dst)?;
                return Ok(());
            }
            if meta.is_dir() {
                fs::create_dir_all(dst)?;
                for entry in fs::read_dir(src)? {
                    let entry = entry?;
                    copy_recursive(&entry.path(), &dst.join(entry.file_name()))?;
                }
            } else {
                fs::copy(src, dst)?;
            }
            Ok(())
        }

        for src in &to_transfer {
            let Some(name) = src.file_name() else {
                continue;
            };
            let dst = unique_dest_path(&dest, name);
            if move_files {
                if fs::rename(src, &dst).is_err() {
                    copy_recursive(src, &dst).map_err(|e| format!("移动文件失败: {e}"))?;
                    if src.is_dir() && !src.is_symlink() {
                        fs::remove_dir_all(src).map_err(|e| format!("清理源文件失败: {e}"))?;
                    } else {
                        fs::remove_file(src).map_err(|e| format!("清理源文件失败: {e}"))?;
                    }
                }
            } else {
                copy_recursive(src, &dst).map_err(|e| format!("复制文件失败: {e}"))?;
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::get_auto_start_enabled()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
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
    #[cfg(target_os = "macos")]
    {
        crate::desktop_macos::set_auto_start_enabled(enabled)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = enabled;
        Ok(false)
    }
}
