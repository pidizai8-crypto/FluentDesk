use crate::desktop::{
    get_native_desktop_icons_visible, set_native_desktop_icons_visible, set_window_z_layer,
};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(not(target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::tray::TrayIconBuilder;
use tauri::{App, Emitter, Manager};

fn open_settings(app: &tauri::AppHandle, action: &str) {
    if let Some(win) = crate::displays::preferred_window(app) {
        let _ = set_window_z_layer(&win, true);
        let _ = app.emit_to(win.label(), "tray-action", action);
    }
}

pub fn setup_tray(app: &App) -> tauri::Result<()> {
    let settings_item = MenuItem::with_id(app, "settings", "打开 FluentDesk 控制中心", true, None::<&str>)?;
    let memory_item = MenuItem::with_id(app, "memory", "内存清理…", true, None::<&str>)?;
    let organize_item = MenuItem::with_id(app, "organize", "一键智能整理桌面", true, None::<&str>)?;
    let toggle_fences = MenuItem::with_id(app, "toggle_fences", "隐藏 / 显示分区盒子", true, None::<&str>)?;
    let toggle_native = MenuItem::with_id(app, "toggle_native", "切换系统原生桌面图标", true, None::<&str>)?;
    let sink_item = MenuItem::with_id(app, "sink", "重置贴回桌面底层", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出并恢复原生图标", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &settings_item,
            &memory_item,
            &organize_item,
            &toggle_fences,
            &toggle_native,
            &sink_item,
            &sep,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .tooltip("FluentDesk · 灵境桌面（始终贴于桌面底层）")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "sink" => {
                for win in app.webview_windows().values() {
                    let _ = set_window_z_layer(win, false);
                }
            }
            "organize" => {
                if let Some(win) = crate::displays::preferred_window(app) {
                    let _ = app.emit_to(win.label(), "tray-action", "organize");
                }
            }
            "toggle_fences" => {
                let _ = app.emit("tray-action", "toggle-fences");
            }
            "toggle_native" => {
                let current = get_native_desktop_icons_visible();
                let next = !current;
                if let Ok(actual) = set_native_desktop_icons_visible(next) {
                    let _ = app.emit("native-icons-changed", actual);
                }
            }
            "settings" => open_settings(app, "open-settings"),
            "memory" => open_settings(app, "open-memory"),
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            #[cfg(not(target_os = "macos"))]
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                open_settings(app, "open-settings");
            }
            #[cfg(target_os = "macos")]
            let _ = (tray, event);
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}
