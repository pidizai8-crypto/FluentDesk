mod desktop;
mod storage;
mod system_stats;
mod tray;
mod watcher;
mod weather;

use desktop::{DesktopItem, HitRect, RecycleBinInfo};
use storage::WallpaperMediaInfo;
use weather::WeatherData;
use serde::Serialize;
use tauri::{DragDropEvent, Emitter, Manager, WindowEvent};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OsFileDragPayload {
    kind: String,
    paths: Vec<String>,
    x: f64,
    y: f64,
}

#[tauri::command]
fn get_desktop_items() -> Vec<DesktopItem> {
    desktop::scan_desktop_items()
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
fn update_interactive_regions(rects: Vec<HitRect>, force_interactive: bool) {
    desktop::update_interactive_regions(rects, force_interactive);
}

#[tauri::command]
fn create_desktop_entry(is_dir: bool, base_name: String) -> Result<String, String> {
    desktop::create_desktop_entry(is_dir, &base_name)
}

#[tauri::command]
async fn start_native_file_drag(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<String, String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口未就绪".to_string())?;
    let raw_hwnd = win.hwnd().map_err(|e| e.to_string())?.0 as isize;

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
fn set_native_icons_visible(visible: bool) -> Result<bool, String> {
    desktop::set_native_desktop_icons_visible(visible)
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
fn set_auto_start(enabled: bool) -> Result<bool, String> {
    desktop::set_auto_start_enabled(enabled)
}

#[tauri::command]
fn set_desktop_layer(app: tauri::AppHandle, pinned_top: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        desktop::set_window_z_layer(&win, pinned_top)?;
    }
    Ok(())
}

#[tauri::command]
fn reset_workarea(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        desktop::init_desktop_bottom_window(&win)?;
    }
    Ok(())
}

#[tauri::command]
fn load_layout_state() -> Result<Option<String>, String> {
    storage::load_state_json()
}

#[tauri::command]
fn save_layout_state(json: String) -> Result<(), String> {
    storage::save_state_json(&json)
}

#[tauri::command]
fn load_wallpaper_media() -> Result<Option<WallpaperMediaInfo>, String> {
    storage::load_wallpaper_media()
}

#[tauri::command]
async fn pick_wallpaper_media() -> Result<Option<WallpaperMediaInfo>, String> {
    tauri::async_runtime::spawn_blocking(storage::pick_wallpaper_media)
        .await
        .map_err(|e| format!("打开文件选择框失败: {}", e))?
}

#[tauri::command]
fn clear_custom_wallpaper() -> Result<(), String> {
    storage::clear_custom_wallpaper()
}

#[tauri::command]
fn quit_and_restore(app: tauri::AppHandle) {
    let _ = desktop::set_native_desktop_icons_visible(true);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if desktop::is_another_instance_running() {
        return;
    }

    tauri::Builder::default()
        .register_uri_scheme_protocol("fluentmedia", |_ctx, request| {
            storage::serve_wallpaper_media(&request)
        })
        .setup(|app| {
            tray::setup_tray(app)?;

            if let Some(win) = app.get_webview_window("main") {
                let _ = desktop::init_desktop_bottom_window(&win);
            }

            watcher::start_desktop_watcher(app.handle().clone());
            system_stats::start_system_stats_emitter(app.handle().clone());
            desktop::start_click_through_controller(app.handle().clone());

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Destroyed => {
                let _ = desktop::set_native_desktop_icons_visible(true);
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
                    let _ = window.emit("os-file-drag", p);
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            get_desktop_items,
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
        .run(tauri::generate_context!())
        .expect("error while running FluentDesk");
}
