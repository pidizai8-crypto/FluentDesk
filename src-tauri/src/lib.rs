mod desktop;
#[cfg(target_os = "macos")]
mod desktop_macos;
mod displays;
mod memory;
mod storage;
mod system_stats;
mod tray;
mod watcher;
mod weather;

use desktop::{DesktopItem, HitRect, RecycleBinInfo};
use serde::Serialize;
use std::sync::Arc;
use storage::WallpaperMediaInfo;
use tauri::{DragDropEvent, Emitter, Manager, WindowEvent};
use weather::WeatherData;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OsFileDragPayload {
    kind: String,
    paths: Vec<String>,
    x: f64,
    y: f64,
}

// Several windows can request the same desktop snapshot after a watcher event.
static DESKTOP_ITEMS: std::sync::Mutex<Option<Arc<[DesktopItem]>>> = std::sync::Mutex::new(None);

fn invalidate_desktop_items(app: &tauri::AppHandle) {
    *DESKTOP_ITEMS.lock().unwrap() = None;
    let _ = app.emit("desktop-changed", ());
}

#[tauri::command]
fn refresh_desktop(app: tauri::AppHandle) {
    invalidate_desktop_items(&app);
}

#[tauri::command]
async fn get_desktop_items(force: bool) -> Result<Arc<[DesktopItem]>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut items = DESKTOP_ITEMS.lock().unwrap();
        if force || items.is_none() {
            *items = Some(desktop::scan_desktop_items().into());
        }
        items.as_ref().unwrap().clone()
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_item(path: String) -> Result<(), String> {
    desktop::open_desktop_item(&path)
}

#[tauri::command]
fn reveal_item(path: String) -> Result<(), String> {
    desktop::reveal_in_explorer(&path)
}

#[tauri::command]
fn delete_item_to_trash(path: String) -> Result<(), String> {
    desktop::move_to_recycle_bin(&path)
}

#[tauri::command]
fn shred_paths_to_trash(paths: Vec<String>) -> Result<RecycleBinInfo, String> {
    desktop::move_paths_to_recycle_bin(&paths)?;
    Ok(desktop::query_recycle_bin())
}

#[tauri::command]
fn get_recycle_bin_info() -> RecycleBinInfo {
    desktop::query_recycle_bin()
}

#[tauri::command]
fn empty_recycle_bin() -> Result<RecycleBinInfo, String> {
    desktop::empty_recycle_bin()?;
    Ok(desktop::query_recycle_bin())
}

#[tauri::command]
fn open_recycle_bin() -> Result<(), String> {
    desktop::open_recycle_bin()
}

#[tauri::command]
fn update_interactive_regions(
    window: tauri::WebviewWindow,
    rects: Vec<HitRect>,
    force_interactive: bool,
    playing_video: Option<bool>,
) {
    desktop::update_interactive_regions(
        window.label(),
        rects,
        force_interactive,
        playing_video.unwrap_or(false),
    );
}

#[tauri::command]
fn create_desktop_entry(is_dir: bool, base_name: String) -> Result<String, String> {
    desktop::create_desktop_entry(is_dir, &base_name)
}

#[tauri::command]
fn get_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(windows) {
        "windows"
    } else {
        "other"
    }
}

#[tauri::command]
async fn start_native_file_drag(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    paths: Vec<String>,
) -> Result<String, String> {
    #[cfg(windows)]
    {
        let raw_hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;

        let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();
        app.run_on_main_thread(move || {
            let res = desktop::start_native_file_drag(raw_hwnd, &paths);
            let _ = tx.send(res);
        })
        .map_err(|e| format!("调度原生拖拽失败: {}", e))?;

        tauri::async_runtime::spawn_blocking(move || {
            rx.recv()
                .unwrap_or_else(|_| Err("原生拖拽会话已中断".to_string()))
        })
        .await
        .map_err(|e| format!("等待拖拽结果异常: {}", e))?
    }
    #[cfg(target_os = "macos")]
    {
        let (done_tx, done_rx) = std::sync::mpsc::channel::<String>();
        let win = window.clone();
        desktop_macos::run_on_main_sync(&app, move |mtm| {
            desktop_macos::begin_native_file_drag(mtm, &win, &paths, done_tx)
        })??;

        tauri::async_runtime::spawn_blocking(move || {
            done_rx
                .recv_timeout(std::time::Duration::from_secs(120))
                .unwrap_or_else(|_| "none".to_string())
        })
        .await
        .map_err(|e| format!("等待拖拽结果异常: {}", e))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (app, window, paths);
        Ok("none".to_string())
    }
}

#[tauri::command]
fn copy_paths_to_clipboard(paths: Vec<String>) -> Result<(), String> {
    desktop::copy_paths_to_clipboard(&paths)
}

#[tauri::command]
async fn move_or_copy_paths_to_dir(
    paths: Vec<String>,
    dest_dir: String,
    move_files: bool,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        desktop::move_or_copy_paths_to_dir(&paths, &dest_dir, move_files)
    })
    .await
    .map_err(|e| format!("文件传输任务异常: {}", e))?
}

#[tauri::command]
async fn import_paths_to_desktop(paths: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || desktop::import_paths_to_desktop(&paths))
        .await
        .map_err(|e| format!("导入桌面文件异常: {}", e))?
}

#[tauri::command]
async fn get_live_weather(custom_city: Option<String>) -> Result<WeatherData, String> {
    tauri::async_runtime::spawn_blocking(move || weather::fetch_live_weather(custom_city))
        .await
        .map_err(|e| format!("天气查询任务异常: {}", e))?
}

#[tauri::command]
fn rename_item(old_path: String, new_name: String) -> Result<String, String> {
    desktop::rename_desktop_item(&old_path, &new_name)
}

#[tauri::command]
fn set_native_icons_visible(app: tauri::AppHandle, visible: bool) -> Result<bool, String> {
    let actual = desktop::set_native_desktop_icons_visible(visible)?;
    let _ = app.emit("native-icons-changed", actual);
    Ok(actual)
}

#[tauri::command]
fn get_native_icons_visible() -> bool {
    desktop::get_native_desktop_icons_visible()
}

#[tauri::command]
fn get_auto_start() -> bool {
    desktop::get_auto_start_enabled()
}

#[tauri::command]
fn set_auto_start(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let actual = desktop::set_auto_start_enabled(enabled)?;
    let _ = app.emit("auto-start-changed", actual);
    Ok(actual)
}

#[tauri::command]
fn set_desktop_layer(window: tauri::WebviewWindow, pinned_top: bool) -> Result<(), String> {
    desktop::set_window_z_layer(&window, pinned_top)
}

#[tauri::command]
fn reset_workarea(window: tauri::WebviewWindow) -> Result<(), String> {
    let status = displays::status(window.app_handle());
    let screen = status.for_window(window.label()).ok_or("当前屏幕已断开")?;
    desktop::fit_work_area(&window, screen.work);
    Ok(())
}

#[tauri::command]
fn load_layout_state(window: tauri::WebviewWindow) -> Result<Option<serde_json::Value>, String> {
    let status = displays::status(window.app_handle());
    storage::load_layout(status.primary_id())
}

#[tauri::command]
fn save_layout_state(
    window: tauri::WebviewWindow,
    layout: serde_json::Value,
    shared: serde_json::Value,
) -> Result<(), String> {
    let status = displays::status(window.app_handle());
    status.for_window(window.label()).ok_or("当前屏幕已断开")?;
    storage::save_layout(status.primary_id(), layout, &shared)?;
    if shared.as_object().is_some_and(|obj| !obj.is_empty()) {
        for label in status
            .active()
            .filter_map(|s| s.label.as_deref())
            .filter(|l| *l != window.label())
        {
            let _ = window.emit_to(label, "shared-state-changed", &shared);
        }
    }
    Ok(())
}

#[tauri::command]
fn load_wallpaper_media() -> Result<Option<WallpaperMediaInfo>, String> {
    storage::load_wallpaper_media()
}

#[tauri::command]
async fn pick_wallpaper_media(app: tauri::AppHandle) -> Result<Option<WallpaperMediaInfo>, String> {
    #[cfg(target_os = "macos")]
    let picked = {
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || storage::pick_wallpaper_media_macos(&handle))
            .await
            .map_err(|e| format!("打开文件选择框失败: {}", e))??
    };
    #[cfg(not(target_os = "macos"))]
    let picked = tauri::async_runtime::spawn_blocking(storage::pick_wallpaper_media)
        .await
        .map_err(|e| format!("打开文件选择框失败: {}", e))??;

    if picked.is_some() {
        let _ = app.emit("wallpaper-changed", &picked);
    }
    Ok(picked)
}

#[tauri::command]
fn clear_custom_wallpaper(app: tauri::AppHandle) -> Result<(), String> {
    storage::clear_custom_wallpaper()?;
    let _ = app.emit("wallpaper-changed", ());
    Ok(())
}

#[tauri::command]
fn quit_and_restore(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if desktop::is_another_instance_running() {
        return;
    }

    tauri::Builder::default()
        .manage(displays::DisplayManager::default())
        .register_uri_scheme_protocol("fluentmedia", |_ctx, request| {
            storage::serve_wallpaper_media(&request)
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            desktop_macos::configure_activation_policy(app);

            tray::setup_tray(app)?;

            displays::start(app.handle())?;

            watcher::start_desktop_watcher(app.handle().clone());
            system_stats::start_system_stats_emitter(app.handle().clone());
            desktop::start_click_through_controller(app.handle().clone());

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Destroyed => {
                desktop::forget_window(window.label());
            }
            #[cfg(target_os = "macos")]
            WindowEvent::Focused(false) => {
                if let Some(wv) = window.app_handle().get_webview_window(window.label()) {
                    desktop_macos::on_window_focus_lost(&wv);
                }
            }
            WindowEvent::CloseRequested { .. } => {
                window.app_handle().exit(0);
            }
            WindowEvent::DragDrop(drag_ev) => {
                let payload = match drag_ev {
                    DragDropEvent::Enter { paths, position } => Some(OsFileDragPayload {
                        kind: "enter".to_string(),
                        paths: paths.iter().map(|p| p.to_string_lossy().to_string()).collect(),
                        x: position.x,
                        y: position.y,
                    }),
                    DragDropEvent::Over { position } => Some(OsFileDragPayload {
                        kind: "over".to_string(),
                        paths: Vec::new(),
                        x: position.x,
                        y: position.y,
                    }),
                    DragDropEvent::Drop { paths, position } => Some(OsFileDragPayload {
                        kind: "drop".to_string(),
                        paths: paths.iter().map(|p| p.to_string_lossy().to_string()).collect(),
                        x: position.x,
                        y: position.y,
                    }),
                    DragDropEvent::Leave => Some(OsFileDragPayload {
                        kind: "leave".to_string(),
                        paths: Vec::new(),
                        x: -1.0,
                        y: -1.0,
                    }),
                    _ => None,
                };
                if let Some(p) = payload {
                    let _ = window.emit_to(window.label(), "os-file-drag", p);
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            get_platform,
            displays::get_displays,
            displays::set_displays,
            memory::scan_memory,
            memory::clean_memory,
            get_desktop_items,
            refresh_desktop,
            open_item,
            reveal_item,
            delete_item_to_trash,
            shred_paths_to_trash,
            get_recycle_bin_info,
            empty_recycle_bin,
            open_recycle_bin,
            update_interactive_regions,
            create_desktop_entry,
            start_native_file_drag,
            copy_paths_to_clipboard,
            move_or_copy_paths_to_dir,
            import_paths_to_desktop,
            get_live_weather,
            rename_item,
            set_native_icons_visible,
            get_native_icons_visible,
            get_auto_start,
            set_auto_start,
            set_desktop_layer,
            reset_workarea,
            load_layout_state,
            save_layout_state,
            load_wallpaper_media,
            pick_wallpaper_media,
            clear_custom_wallpaper,
            quit_and_restore,
        ])
        .build(tauri::generate_context!())
        .expect("error while building FluentDesk")
        .run(|_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                #[cfg(target_os = "macos")]
                desktop_macos::restore_native_icons_on_exit();
                #[cfg(not(target_os = "macos"))]
                let _ = desktop::set_native_desktop_icons_visible(true);
            }
        });
}
