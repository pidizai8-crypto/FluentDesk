#![cfg(target_os = "macos")]

use crate::desktop::{interactive_state, RecycleBinInfo};
use crate::displays::{Display, WorkArea};
use base64::Engine;
use block2::RcBlock;
use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::ProtocolObject;
use objc2::{define_class, msg_send, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApp, NSApplicationActivationPolicy, NSApplicationDidChangeScreenParametersNotification,
    NSBitmapImageFileType, NSBitmapImageRep, NSColor, NSCompositingOperation, NSDeviceRGBColorSpace,
    NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource,
    NSEvent, NSEventModifierFlags, NSEventType, NSFloatingWindowLevel, NSGraphicsContext, NSImage,
    NSModalResponseOK, NSOpenPanel, NSPasteboard, NSPasteboardWriting, NSScreen, NSView, NSWindow,
    NSWindowCollectionBehavior, NSWindowLevel, NSWorkspace,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_core_graphics::{
    CGDisplayModelNumber, CGDisplaySerialNumber, CGDisplayVendorNumber, CGEvent,
    CGWindowLevelForKey, CGWindowLevelKey,
};
use objc2_foundation::{
    NSArray, NSDictionary, NSFileManager, NSNotification, NSNotificationCenter, NSNumber, NSObject,
    NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURL,
};
use std::cell::RefCell;
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::os::unix::io::AsRawFd;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

const AUTO_START_LABEL: &str = "com.fluentdesk.desktop";

static INSTANCE_LOCK: OnceLock<File> = OnceLock::new();
static RAISED_LABEL: OnceLock<Mutex<Option<String>>> = OnceLock::new();
static MODIFIED_NATIVE_ICONS: AtomicBool = AtomicBool::new(false);
static SESSION_TRASH_STATS: OnceLock<Mutex<RecycleBinInfo>> = OnceLock::new();
static SCREEN_OBSERVER_INSTALLED: AtomicBool = AtomicBool::new(false);
static HIT_TEST_DIRTY: AtomicBool = AtomicBool::new(true);

pub(crate) fn invalidate_hit_test() {
    HIT_TEST_DIRTY.store(true, Ordering::Release);
}

fn raised_label_lock() -> &'static Mutex<Option<String>> {
    RAISED_LABEL.get_or_init(|| Mutex::new(None))
}

fn session_trash_lock() -> &'static Mutex<RecycleBinInfo> {
    SESSION_TRASH_STATS.get_or_init(|| Mutex::new(RecycleBinInfo::default()))
}

pub fn run_on_main_sync<T, F>(app: &AppHandle, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(MainThreadMarker) -> T + Send + 'static,
{
    if let Some(mtm) = MainThreadMarker::new() {
        return Ok(f(mtm));
    }
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        // SAFETY: Tauri executes `run_on_main_thread` closures on the macOS main thread.
        let mtm = unsafe { MainThreadMarker::new_unchecked() };
        let _ = tx.send(f(mtm));
    })
    .map_err(|e| format!("调度主线程任务失败: {e}"))?;
    rx.recv().map_err(|_| "主线程任务已中断".to_owned())
}

fn desktop_window_level() -> NSWindowLevel {
    // Strictly above wallpaper & Finder desktop icons, strictly below normal app windows.
    CGWindowLevelForKey(CGWindowLevelKey::DesktopIconWindowLevelKey) as NSWindowLevel + 1
}

fn primary_screen_height(mtm: MainThreadMarker) -> f64 {
    let screens = NSScreen::screens(mtm);
    if screens.is_empty() {
        return 900.0;
    }
    screens.objectAtIndex(0).frame().size.height
}

fn ns_window_ref(window: &WebviewWindow) -> Result<&NSWindow, String> {
    let raw = window.ns_window().map_err(|e| e.to_string())?;
    if raw.is_null() {
        return Err("无效的 NSWindow 指针".to_owned());
    }
    // SAFETY: Tauri guarantees `ns_window()` points to a valid `NSWindow` for the window's lifetime.
    Ok(unsafe { &*(raw as *const NSWindow) })
}

pub fn configure_activation_policy(app: &mut tauri::App) {
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

pub fn is_another_instance_running() -> bool {
    let lock_dir = dirs::config_dir()
        .or_else(dirs::data_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("FluentDesk");
    if fs::create_dir_all(&lock_dir).is_err() {
        return false;
    }
    let lock_path = lock_dir.join("fluentdesk.lock");
    let Ok(file) = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .open(lock_path)
    else {
        return false;
    };

    // SAFETY: `flock` on a valid open file descriptor.
    let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
    if rc != 0 {
        return true;
    }
    let _ = INSTANCE_LOCK.set(file);
    false
}

pub fn install_display_observer(app: &AppHandle) {
    if SCREEN_OBSERVER_INSTALLED.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = run_on_main_sync(app, |_mtm| {
        let center = NSNotificationCenter::defaultCenter();
        let block = RcBlock::new(|_notif: std::ptr::NonNull<NSNotification>| {
            crate::displays::notify_change();
        });
        // SAFETY: `NSApplicationDidChangeScreenParametersNotification` is a valid global notification name.
        let observer = unsafe {
            center.addObserverForName_object_queue_usingBlock(
                Some(NSApplicationDidChangeScreenParametersNotification),
                None,
                None,
                &block,
            )
        };
        // Keep the observer token alive for the lifetime of the application.
        std::mem::forget(observer);
    });
}

fn screen_display_id(screen: &NSScreen) -> u32 {
    let desc = screen.deviceDescription();
    let key = NSString::from_str("NSScreenNumber");
    if let Some(obj) = desc.objectForKey(&key) {
        if let Ok(num) = obj.downcast::<NSNumber>() {
            return num.unsignedIntValue();
        }
    }
    0
}

fn stable_display_id(display_id: u32, fallback_index: usize) -> String {
    if display_id == 0 {
        return format!("macos-screen-{}", fallback_index);
    }
    let vendor = CGDisplayVendorNumber(display_id);
    let model = CGDisplayModelNumber(display_id);
    let serial = CGDisplaySerialNumber(display_id);
    if vendor != 0 || model != 0 || serial != 0 {
        format!("macos-{:x}-{:x}-{:x}", vendor, model, serial)
    } else {
        format!("macos-cg-{}", display_id)
    }
}

pub fn enumerate_displays(app: &AppHandle) -> Result<Vec<Display>, String> {
    run_on_main_sync(app, |mtm| {
        let screens = NSScreen::screens(mtm);
        if screens.is_empty() {
            return Err("暂时无法读取显示屏，请稍后重试".to_owned());
        }

        let primary_h = screens.objectAtIndex(0).frame().size.height;
        let mut out: Vec<Display> = Vec::with_capacity(screens.len());

        for idx in 0..screens.len() {
            let screen = screens.objectAtIndex(idx);
            let frame = screen.frame();
            let visible = screen.visibleFrame();
            if visible.size.width <= 0.0 || visible.size.height <= 0.0 {
                continue;
            }
            let scale = screen.backingScaleFactor().max(1.0);
            let cg_id = screen_display_id(&screen);
            let mut id = stable_display_id(cg_id, idx);
            if out.iter().any(|s| s.id == id) {
                id = format!("{}-{}", id, cg_id);
            }

            // Convert Cocoa bottom-left origin to top-left origin logical points.
            let x = frame.origin.x.round() as i32;
            let y = (primary_h - (frame.origin.y + frame.size.height)).round() as i32;
            let width = frame.size.width.round().max(1.0) as u32;
            let height = frame.size.height.round().max(1.0) as u32;

            let work_x = visible.origin.x.round() as i32;
            let work_y = (primary_h - (visible.origin.y + visible.size.height)).round() as i32;
            let work_w = visible.size.width.round().max(1.0) as i32;
            let work_h = visible.size.height.round().max(1.0) as i32;

            let pixel_w = (frame.size.width * scale).round().max(1.0) as u32;
            let pixel_h = (frame.size.height * scale).round().max(1.0) as u32;

            out.push(Display {
                id,
                primary: idx == 0,
                x,
                y,
                width,
                height,
                pixel_width: Some(pixel_w),
                pixel_height: Some(pixel_h),
                logical_coords: true,
                label: None,
                work: WorkArea {
                    x: work_x,
                    y: work_y,
                    width: work_w,
                    height: work_h,
                },
                scale_percent: (scale * 100.0).round() as u32,
                display_id: cg_id,
            });
        }

        if !out.iter().any(|s| s.primary) {
            return Err("暂时无法读取显示屏，请稍后重试".to_owned());
        }
        out.sort_by_key(|s| (s.x, s.y));
        Ok(out)
    })?
}

pub fn fit_work_area(window: &WebviewWindow, area: WorkArea) {
    let win = window.clone();
    let app = window.app_handle().clone();
    let _ = run_on_main_sync(&app, move |mtm| {
        let Ok(ns_win) = ns_window_ref(&win) else {
            return;
        };
        let primary_h = primary_screen_height(mtm);
        let cocoa_y = primary_h - (area.y as f64 + area.height as f64);
        let frame = NSRect::new(
            NSPoint::new(area.x as f64, cocoa_y),
            NSSize::new(area.width.max(1) as f64, area.height.max(1) as f64),
        );
        ns_win.setFrame_display(frame, true);
        let _ = win.emit_to(win.label(), "workarea-changed", (area.width, area.height));
    });
}

pub fn init_desktop_bottom_window(window: &WebviewWindow, area: WorkArea) -> Result<(), String> {
    let win = window.clone();
    let app = window.app_handle().clone();
    run_on_main_sync(&app, move |mtm| -> Result<(), String> {
        let ns_win = ns_window_ref(&win)?;

        ns_win.setOpaque(false);
        ns_win.setBackgroundColor(Some(&NSColor::clearColor()));
        ns_win.setHasShadow(false);
        ns_win.setHidesOnDeactivate(false);
        ns_win.setCanHide(false);
        ns_win.setExcludedFromWindowsMenu(true);
        ns_win.setLevel(desktop_window_level());
        ns_win.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );

        // Position while hidden to avoid flashing at default size.
        let primary_h = primary_screen_height(mtm);
        let cocoa_y = primary_h - (area.y as f64 + area.height as f64);
        let frame = NSRect::new(
            NSPoint::new(area.x as f64, cocoa_y),
            NSSize::new(area.width.max(1) as f64, area.height.max(1) as f64),
        );
        ns_win.setFrame_display(frame, true);

        win.show().map_err(|e| e.to_string())?;
        ns_win.setLevel(desktop_window_level());
        ns_win.setIgnoresMouseEvents(false);
        ns_win.orderBack(None);
        let _ = win.emit_to(win.label(), "workarea-changed", (area.width, area.height));
        Ok(())
    })?
}

pub fn set_window_z_layer(
    window: &WebviewWindow,
    foreground_temporarily: bool,
) -> Result<(), String> {
    let win = window.clone();
    let app = window.app_handle().clone();
    run_on_main_sync(&app, move |mtm| -> Result<(), String> {
        let ns_win = ns_window_ref(&win)?;
        let label = win.label().to_owned();

        if foreground_temporarily {
            *raised_label_lock().lock().unwrap() = Some(label);
            ns_win.setIgnoresMouseEvents(false);
            ns_win.setLevel(NSFloatingWindowLevel);
            #[allow(deprecated)]
            NSApp(mtm).activateIgnoringOtherApps(true);
            ns_win.makeKeyAndOrderFront(None);
        } else {
            {
                let mut raised = raised_label_lock().lock().unwrap();
                if raised.as_deref() == Some(label.as_str()) {
                    *raised = None;
                }
            }
            ns_win.setLevel(desktop_window_level());
            ns_win.orderBack(None);
        }
        invalidate_hit_test();
        Ok(())
    })?
}

pub fn on_window_focus_lost(window: &WebviewWindow) {
    let is_raised = raised_label_lock()
        .lock()
        .unwrap()
        .as_deref()
        == Some(window.label());
    if is_raised {
        let _ = set_window_z_layer(window, false);
    }
}

pub fn start_click_through_controller(app: AppHandle) {
    std::thread::spawn(move || {
        let mut ignoring: HashMap<String, bool> = HashMap::new();
        let mut cursor = None;
        let mut last_change = Instant::now();
        let mut last_layer_check = last_change;

        loop {
            let idle = last_change.elapsed() >= Duration::from_secs(2);
            std::thread::sleep(Duration::from_millis(if idle { 32 } else { 16 }));

            let Some(ev) = CGEvent::new(None) else {
                continue;
            };
            let pt = CGEvent::location(Some(&ev));
            let point = (pt.x, pt.y);
            let dirty = HIT_TEST_DIRTY.swap(false, Ordering::AcqRel);
            let check_layer = last_layer_check.elapsed() >= Duration::from_millis(750);
            if dirty || cursor != Some(point) {
                cursor = Some(point);
                last_change = Instant::now();
            } else if !check_layer {
                continue;
            }
            if check_layer {
                last_layer_check = Instant::now();
            }

            let status = crate::displays::status(&app);
            ignoring.retain(|label, _| status.for_window(label).is_some());
            let raised = raised_label_lock().lock().unwrap().clone();

            for screen in status.active() {
                let Some(label) = screen.label.as_ref() else {
                    continue;
                };
                let area = screen.work;
                let lx = pt.x - area.x as f64;
                let ly = pt.y - area.y as f64;
                let is_raised = raised.as_deref() == Some(label.as_str());

                let ignore = if is_raised {
                    false
                } else {
                    interactive_state()
                        .lock()
                        .unwrap()
                        .get(label)
                        .is_some_and(|state| {
                            !state.force_interactive
                                && !state.rects.iter().any(|r| {
                                    lx >= (r.left - 6) as f64
                                        && lx <= (r.right + 6) as f64
                                        && ly >= (r.top - 6) as f64
                                        && ly <= (r.bottom + 6) as f64
                                })
                        })
                };

                let changed = ignoring.get(label) != Some(&ignore);
                let recheck_layer = check_layer && !is_raised;
                if !changed && !recheck_layer {
                    continue;
                }
                if changed {
                    ignoring.insert(label.clone(), ignore);
                }

                let handle = app.clone();
                let target_label = label.clone();
                let _ = app.run_on_main_thread(move || {
                    let Some(win) = handle.get_webview_window(&target_label) else {
                        return;
                    };
                    let Ok(ns_win) = ns_window_ref(&win) else {
                        return;
                    };
                    if changed {
                        ns_win.setIgnoresMouseEvents(ignore);
                    }
                    if recheck_layer {
                        let expected = desktop_window_level();
                        if ns_win.level() != expected {
                            ns_win.setLevel(expected);
                        }
                    }
                });
            }
        }
    });
}

pub fn extract_icon_png_data_url(path: &Path) -> Option<String> {
    // The desktop scan runs on a long-lived worker without AppKit's event
    // loop. Drain each icon's temporary Cocoa objects before reading the next.
    autoreleasepool(|_| render_icon_png_data_url(path))
}

fn render_icon_png_data_url(path: &Path) -> Option<String> {
    let path_str = path.to_string_lossy();
    let ns_path = NSString::from_str(&path_str);
    let workspace = NSWorkspace::sharedWorkspace();
    let image = workspace.iconForFile(&ns_path);

    let size_px: isize = 96;
    let rep = unsafe {
        NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
            NSBitmapImageRep::alloc(),
            std::ptr::null_mut(),
            size_px,
            size_px,
            8,
            4,
            true,
            false,
            NSDeviceRGBColorSpace,
            0,
            0,
        )
    }?;
    rep.setSize(NSSize::new(size_px as f64, size_px as f64));

    let ctx = NSGraphicsContext::graphicsContextWithBitmapImageRep(&rep)?;
    let prev_ctx = NSGraphicsContext::currentContext();
    NSGraphicsContext::setCurrentContext(Some(&ctx));
    image.drawInRect_fromRect_operation_fraction(
        NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(size_px as f64, size_px as f64)),
        NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(0.0, 0.0)),
        NSCompositingOperation::Copy,
        1.0,
    );
    NSGraphicsContext::setCurrentContext(prev_ctx.as_deref());

    let empty_props = NSDictionary::new();
    let png_data = unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &empty_props)
    }?;

    let bytes = unsafe { png_data.as_bytes_unchecked() };
    if bytes.is_empty() {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:image/png;base64,{}", encoded))
}

pub fn open_desktop_item(path: &str) -> Result<(), String> {
    Command::new("open")
        .arg(path)
        .spawn()
        .map_err(|e| format!("无法打开项目: {e}"))?;
    Ok(())
}

pub fn reveal_in_finder(path: &str) -> Result<(), String> {
    Command::new("open")
        .args(["-R", path])
        .spawn()
        .map_err(|e| format!("无法在访达中显示: {e}"))?;
    Ok(())
}

fn entry_size_bytes(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return 0;
    };
    if meta.is_file() {
        return meta.len();
    }
    if meta.is_dir() {
        let mut total = 0u64;
        if let Ok(rd) = fs::read_dir(path) {
            for entry in rd.flatten().take(256) {
                total = total.saturating_add(entry_size_bytes(&entry.path()));
            }
        }
        return total;
    }
    0
}

pub fn move_paths_to_trash(paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let fm = NSFileManager::defaultManager();
    let mut moved_count = 0u64;
    let mut moved_bytes = 0u64;

    for raw in paths {
        let p = Path::new(raw);
        if !p.exists() && fs::symlink_metadata(p).is_err() {
            continue;
        }
        let item_bytes = entry_size_bytes(p);
        let ns_path = NSString::from_str(raw);
        let url = NSURL::fileURLWithPath(&ns_path);
        fm.trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|e| format!("移入废纸篓失败: {}", e.localizedDescription()))?;
        moved_count += 1;
        moved_bytes = moved_bytes.saturating_add(item_bytes);
    }

    if moved_count > 0 {
        let mut guard = session_trash_lock().lock().unwrap();
        guard.item_count = guard.item_count.saturating_add(moved_count);
        guard.size_bytes = guard.size_bytes.saturating_add(moved_bytes);
    }
    Ok(())
}

fn trash_dir_path() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".Trash"))
}

pub fn query_trash() -> RecycleBinInfo {
    if let Some(trash_dir) = trash_dir_path() {
        if let Ok(rd) = fs::read_dir(&trash_dir) {
            let mut count = 0u64;
            let mut bytes = 0u64;
            for entry in rd.flatten() {
                let name = entry.file_name();
                if name == ".DS_Store" {
                    continue;
                }
                count += 1;
                bytes = bytes.saturating_add(entry_size_bytes(&entry.path()));
            }
            let info = RecycleBinInfo {
                item_count: count,
                size_bytes: bytes,
            };
            *session_trash_lock().lock().unwrap() = info.clone();
            return info;
        }
    }
    // Without Full Disk Access, macOS TCC blocks direct ~/.Trash reads.
    // Fall back to the items shredded during this session without popping permission dialogs.
    session_trash_lock().lock().unwrap().clone()
}

pub fn empty_trash() -> Result<(), String> {
    if let Some(trash_dir) = trash_dir_path() {
        if let Ok(rd) = fs::read_dir(&trash_dir) {
            let mut direct_ok = true;
            for entry in rd.flatten() {
                let name = entry.file_name();
                if name == ".DS_Store" {
                    continue;
                }
                let p = entry.path();
                let res = if p.is_dir() && !p.is_symlink() {
                    fs::remove_dir_all(&p)
                } else {
                    fs::remove_file(&p)
                };
                if res.is_err() {
                    direct_ok = false;
                }
            }
            if direct_ok {
                *session_trash_lock().lock().unwrap() = RecycleBinInfo::default();
                return Ok(());
            }
        }
    }

    let out = Command::new("osascript")
        .args(["-e", "tell application \"Finder\" to empty trash"])
        .output()
        .map_err(|e| format!("无法调用访达清空废纸篓: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        if stderr.is_empty() {
            return Err("清空废纸篓失败，请在系统设置中允许控制访达或手动清空".to_owned());
        }
        return Err(format!("清空废纸篓失败: {stderr}"));
    }
    *session_trash_lock().lock().unwrap() = RecycleBinInfo::default();
    Ok(())
}

pub fn open_trash() -> Result<(), String> {
    let out = Command::new("osascript")
        .args([
            "-e",
            "tell application \"Finder\" to open trash",
            "-e",
            "tell application \"Finder\" to activate",
        ])
        .output();
    if let Ok(res) = out {
        if res.status.success() {
            return Ok(());
        }
    }
    if let Some(trash_dir) = trash_dir_path() {
        Command::new("open")
            .arg(trash_dir)
            .spawn()
            .map_err(|e| format!("无法打开废纸篓: {e}"))?;
        return Ok(());
    }
    Err("无法打开废纸篓".to_owned())
}

pub fn copy_paths_to_clipboard(paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let mut writers: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = Vec::new();
    for raw in paths {
        if Path::new(raw).exists() || fs::symlink_metadata(raw).is_ok() {
            let url = NSURL::fileURLWithPath(&NSString::from_str(raw));
            writers.push(ProtocolObject::from_retained(url));
        }
    }
    if writers.is_empty() {
        return Err("文件不存在，无法复制".to_owned());
    }
    let pb = NSPasteboard::generalPasteboard();
    pb.clearContents();
    let arr = NSArray::from_retained_slice(&writers);
    if !pb.writeObjects(&arr) {
        return Err("写入系统剪贴板失败".to_owned());
    }
    Ok(())
}

// ==================== NATIVE CROSS-APP FILE DRAG (NSDraggingSource) ====================

struct DragSourceIvars {
    tx: RefCell<Option<Sender<String>>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "FluentDeskDragSource"]
    #[ivars = DragSourceIvars]
    struct FluentDeskDragSource;

    unsafe impl NSObjectProtocol for FluentDeskDragSource {}

    unsafe impl NSDraggingSource for FluentDeskDragSource {
        #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
        fn dragging_session_source_operation_mask(
            &self,
            _session: &NSDraggingSession,
            _context: NSDraggingContext,
        ) -> NSDragOperation {
            NSDragOperation::Copy | NSDragOperation::Move | NSDragOperation::Generic
        }

        #[unsafe(method(draggingSession:endedAtPoint:operation:))]
        fn dragging_session_ended(
            &self,
            _session: &NSDraggingSession,
            _screen_point: NSPoint,
            operation: NSDragOperation,
        ) {
            let label = if operation.contains(NSDragOperation::Move) {
                "move"
            } else if operation.contains(NSDragOperation::Copy) {
                "copy"
            } else if operation.contains(NSDragOperation::Link) {
                "link"
            } else {
                "none"
            };
            if let Some(tx) = self.ivars().tx.borrow_mut().take() {
                let _ = tx.send(label.to_owned());
            }
        }
    }
);

impl FluentDeskDragSource {
    fn new(mtm: MainThreadMarker, tx: Sender<String>) -> Retained<Self> {
        let this = mtm.alloc::<Self>().set_ivars(DragSourceIvars {
            tx: RefCell::new(Some(tx)),
        });
        unsafe { msg_send![super(this), init] }
    }
}

thread_local! {
    static ACTIVE_DRAG_SOURCE: RefCell<Option<Retained<FluentDeskDragSource>>> = const { RefCell::new(None) };
}

pub fn begin_native_file_drag(
    mtm: MainThreadMarker,
    window: &WebviewWindow,
    paths: &[String],
    tx: Sender<String>,
) -> Result<(), String> {
    let valid_paths: Vec<&String> = paths
        .iter()
        .filter(|p| Path::new(p.as_str()).exists() || fs::symlink_metadata(p.as_str()).is_ok())
        .collect();
    if valid_paths.is_empty() {
        return Err("拖拽的文件不存在".to_owned());
    }

    let ns_win = ns_window_ref(window)?;
    let content_view = ns_win
        .contentView()
        .ok_or_else(|| "无法获取窗口内容视图".to_owned())?;

    // Check left mouse button is still pressed to avoid orphaned drags.
    if NSEvent::pressedMouseButtons() & 1 == 0 {
        let _ = tx.send("cancelled".to_owned());
        return Ok(());
    }

    let app = NSApp(mtm);
    let current_event = app.currentEvent().filter(|ev| {
        matches!(
            ev.r#type(),
            NSEventType::LeftMouseDown | NSEventType::LeftMouseDragged
        )
    });

    let mouse_screen = NSEvent::mouseLocation();
    let win_frame = ns_win.frame();
    let loc_in_win = NSPoint::new(
        mouse_screen.x - win_frame.origin.x,
        mouse_screen.y - win_frame.origin.y,
    );

    let event = match current_event {
        Some(ev) => ev,
        None => NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
            NSEventType::LeftMouseDragged,
            loc_in_win,
            NSEventModifierFlags::empty(),
            0.0,
            ns_win.windowNumber(),
            None,
            0,
            1,
            1.0,
        )
        .ok_or_else(|| "无法构建拖拽鼠标事件".to_owned())?,
    };

    let loc_in_view = content_view.convertPoint_fromView(event.locationInWindow(), None);
    let workspace = NSWorkspace::sharedWorkspace();
    let mut drag_items: Vec<Retained<NSDraggingItem>> = Vec::with_capacity(valid_paths.len());

    for (idx, raw) in valid_paths.iter().enumerate() {
        let ns_path = NSString::from_str(raw);
        let url = NSURL::fileURLWithPath(&ns_path);
        let writer = ProtocolObject::from_ref(&*url);
        let item = NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), writer);

        let icon: Retained<NSImage> = workspace.iconForFile(&ns_path);
        icon.setSize(NSSize::new(48.0, 48.0));
        let offset = (idx as f64) * 6.0;
        let drag_rect = CGRect::new(
            CGPoint::new(loc_in_view.x - 24.0 + offset, loc_in_view.y - 24.0 - offset),
            CGSize::new(48.0, 48.0),
        );
        unsafe {
            item.setDraggingFrame_contents(drag_rect, Some(&*icon));
        }
        drag_items.push(item);
    }

    let items_arr = NSArray::from_retained_slice(&drag_items);
    let source = FluentDeskDragSource::new(mtm, tx);
    let source_proto = ProtocolObject::from_ref(&*source);

    let target_view: Retained<NSView> = content_view
        .hitTest(loc_in_view)
        .unwrap_or(content_view);

    let _session = target_view.beginDraggingSessionWithItems_event_source(
        &items_arr,
        &event,
        source_proto,
    );
    // Keep `source` retained on the main thread until the next drag replaces it.
    ACTIVE_DRAG_SOURCE.with(|slot| {
        *slot.borrow_mut() = Some(source);
    });
    Ok(())
}

// ==================== NATIVE DESKTOP ICONS (FINDER CreateDesktop) ====================

pub fn get_native_desktop_icons_visible() -> bool {
    let Ok(out) = Command::new("defaults")
        .args(["read", "com.apple.finder", "CreateDesktop"])
        .output()
    else {
        return true;
    };
    if !out.status.success() {
        return true;
    }
    let val = String::from_utf8_lossy(&out.stdout).trim().to_ascii_lowercase();
    !matches!(val.as_str(), "0" | "false" | "no")
}

pub fn set_native_desktop_icons_visible(visible: bool) -> Result<bool, String> {
    let current = get_native_desktop_icons_visible();
    if current == visible {
        return Ok(current);
    }

    let flag = if visible { "true" } else { "false" };
    let status = Command::new("defaults")
        .args(["write", "com.apple.finder", "CreateDesktop", "-bool", flag])
        .status()
        .map_err(|e| format!("修改访达桌面图标设置失败: {e}"))?;
    if !status.success() {
        return Err("写入 com.apple.finder CreateDesktop 失败".to_owned());
    }

    let _ = Command::new("killall").arg("Finder").status();

    if !visible {
        MODIFIED_NATIVE_ICONS.store(true, Ordering::SeqCst);
    } else {
        MODIFIED_NATIVE_ICONS.store(false, Ordering::SeqCst);
    }
    Ok(visible)
}

pub fn restore_native_icons_on_exit() {
    if MODIFIED_NATIVE_ICONS.swap(false, Ordering::SeqCst) {
        let _ = set_native_desktop_icons_visible(true);
    }
}

// ==================== AUTO START (macOS LaunchAgent) ====================

fn launch_agent_path() -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or("无法定位用户主目录")?;
    Ok(home
        .join("Library")
        .join("LaunchAgents")
        .join(format!("{AUTO_START_LABEL}.plist")))
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn get_auto_start_enabled() -> bool {
    launch_agent_path().is_ok_and(|p| p.exists())
}

pub fn set_auto_start_enabled(enabled: bool) -> Result<bool, String> {
    let plist_path = launch_agent_path()?;
    if enabled {
        let exe = std::env::current_exe().map_err(|e| format!("无法获取当前程序路径: {e}"))?;
        let exe_str = exe.to_string_lossy();
        if let Some(parent) = plist_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建 LaunchAgents 目录失败: {e}"))?;
        }
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{AUTO_START_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>{}</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <false/>
</dict>
</plist>
"#,
            xml_escape(&exe_str)
        );
        fs::write(&plist_path, plist).map_err(|e| format!("写入开机自启动配置失败: {e}"))?;
    } else if plist_path.exists() {
        fs::remove_file(&plist_path).map_err(|e| format!("移除开机自启动配置失败: {e}"))?;
    }
    Ok(get_auto_start_enabled())
}

// ==================== NATIVE WALLPAPER MEDIA PICKER (NSOpenPanel) ====================

pub fn pick_wallpaper_media_path(app: &AppHandle) -> Result<Option<String>, String> {
    run_on_main_sync(app, |mtm| {
        let ns_app = NSApp(mtm);
        let prev_policy = ns_app.activationPolicy();
        // Temporarily ensure open panel can receive focus properly.
        #[allow(deprecated)]
        ns_app.activateIgnoringOtherApps(true);

        let panel = NSOpenPanel::openPanel(mtm);
        panel.setTitle(Some(&NSString::from_str("选择本地图片或视频作为桌面壁纸")));
        panel.setCanChooseFiles(true);
        panel.setCanChooseDirectories(false);
        panel.setAllowsMultipleSelection(false);

        let exts = [
            "jpg", "jpeg", "png", "webp", "bmp", "gif", "heic", "mp4", "webm", "mov", "m4v", "mkv",
            "ogg",
        ];
        let ns_exts: Vec<Retained<NSString>> = exts.iter().map(|s| NSString::from_str(s)).collect();
        let allowed = NSArray::from_retained_slice(&ns_exts);
        #[allow(deprecated)]
        panel.setAllowedFileTypes(Some(&allowed));

        let response = panel.runModal();
        let picked = if response == NSModalResponseOK {
            panel
                .URL()
                .and_then(|url| url.path())
                .map(|p| p.to_string())
        } else {
            None
        };

        if prev_policy == NSApplicationActivationPolicy::Accessory {
            let _ = ns_app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
        }
        picked
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xml_escape_handles_special_chars() {
        assert_eq!(
            xml_escape(r#"/Applications/A&B <"Test">'s.app"#),
            "/Applications/A&amp;B &lt;&quot;Test&quot;&gt;&apos;s.app"
        );
    }

    #[test]
    fn extract_native_icon_works_on_background_thread() {
        let handle = std::thread::spawn(|| {
            let target = Path::new("/System/Library/CoreServices/Finder.app");
            let url = extract_icon_png_data_url(target);
            assert!(url.is_some(), "should extract Finder.app icon");
            let data = url.unwrap();
            assert!(data.starts_with("data:image/png;base64,"));
            assert!(data.len() > 200);
        });
        handle.join().expect("background icon extraction panicked");
    }

    #[test]
    fn read_native_desktop_icons_pref_does_not_fail() {
        let _ = get_native_desktop_icons_visible();
        let _ = get_auto_start_enabled();
    }
}
