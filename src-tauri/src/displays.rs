use crate::{desktop, storage};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Serialize)]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Clone, Debug, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    pub id: String,
    pub primary: bool,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pixel_width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pixel_height: Option<u32>,
    pub logical_coords: bool,
    pub label: Option<String>,
    pub work: WorkArea,
    pub scale_percent: u32,
    #[cfg(windows)]
    #[serde(skip)]
    pub hwnd: isize,
    #[cfg(target_os = "macos")]
    #[serde(skip)]
    pub display_id: u32,
}

#[derive(Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayStatus {
    pub screens: Vec<Display>,
    fallback: bool,
}

impl DisplayStatus {
    pub fn primary_id(&self) -> Option<&str> {
        self.screens
            .iter()
            .find(|s| s.primary)
            .map(|s| s.id.as_str())
    }

    pub fn active(&self) -> impl Iterator<Item = &Display> {
        self.screens.iter().filter(|s| s.label.is_some())
    }

    pub fn for_window(&self, label: &str) -> Option<&Display> {
        self.screens
            .iter()
            .find(|s| s.label.as_deref() == Some(label))
    }

    pub fn preferred_label(&self) -> Option<&str> {
        let mut active = self.active();
        active
            .find(|s| s.primary)
            .or_else(|| self.active().next())?
            .label
            .as_deref()
    }
}

#[derive(Default)]
struct Preferences {
    selected: Vec<String>,
    next_label: u64,
}

#[derive(Default)]
pub struct DisplayManager {
    // Only the background reconciler / async commands take this lock. Never block
    // the UI thread while waiting for WebView2 to create a window.
    preferences: Mutex<Preferences>,
    status: RwLock<Arc<DisplayStatus>>,
}

pub fn status(app: &AppHandle) -> Arc<DisplayStatus> {
    app.state::<DisplayManager>().status.read().unwrap().clone()
}

pub fn preferred_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(status(app).preferred_label()?)
}

// A GDI name (DISPLAY1, ...) may be reused after undocking. Prefer the actual
// monitor interface path, falling back to the GDI name for virtual displays.
#[cfg(windows)]
fn monitor_id(name: &str) -> String {
    use windows::core::PCWSTR;
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayDevicesW, DISPLAY_DEVICEW, DISPLAY_DEVICE_ACTIVE,
    };
    use windows::Win32::UI::WindowsAndMessaging::EDD_GET_DEVICE_INTERFACE_NAME;
    let wide: Vec<_> = name.encode_utf16().chain(Some(0)).collect();
    let mut device = DISPLAY_DEVICEW {
        cb: std::mem::size_of::<DISPLAY_DEVICEW>() as u32,
        ..Default::default()
    };
    for index in 0.. {
        if !unsafe {
            EnumDisplayDevicesW(
                PCWSTR(wide.as_ptr()),
                index,
                &mut device,
                EDD_GET_DEVICE_INTERFACE_NAME,
            )
        }
        .as_bool()
        {
            break;
        }
        if device.StateFlags & DISPLAY_DEVICE_ACTIVE != 0 && device.DeviceID[0] != 0 {
            let len = device
                .DeviceID
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(device.DeviceID.len());
            return String::from_utf16_lossy(&device.DeviceID[..len]);
        }
    }
    name.to_owned()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn monitor_id(name: &str) -> String {
    name.to_owned()
}

#[cfg(target_os = "macos")]
fn enumerate(app: &AppHandle) -> Result<Vec<Display>, String> {
    crate::desktop_macos::enumerate_displays(app)
}

#[cfg(not(target_os = "macos"))]
fn enumerate(app: &AppHandle) -> Result<Vec<Display>, String> {
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let mut screens = Vec::new();
    for monitor in monitors {
        let Some(name) = monitor.name() else { continue };
        let pos = monitor.position();
        let size = monitor.size();
        let work = monitor.work_area();
        if work.size.width == 0 || work.size.height == 0 {
            continue;
        }
        let mut id = monitor_id(name);
        if screens.iter().any(|s: &Display| s.id == id) {
            id = name.clone();
        }
        screens.push(Display {
            id,
            // Windows defines the primary monitor's top-left as the virtual origin.
            primary: pos.x == 0 && pos.y == 0,
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            scale_percent: (monitor.scale_factor() * 100.0).round() as u32,
            work: WorkArea {
                x: work.position.x,
                y: work.position.y,
                width: work.size.width as i32,
                height: work.size.height as i32,
            },
            ..Default::default()
        });
    }
    if !screens.iter().any(|s| s.primary) {
        return Err("暂时无法读取显示屏，请稍后重试".into());
    }
    screens.sort_by_key(|s| (s.x, s.y));
    Ok(screens)
}

fn resolve(
    screens: &[Display],
    selected: &[String],
    explicit: bool,
) -> Result<(Vec<String>, bool), String> {
    let ids: Vec<_> = screens
        .iter()
        .filter(|s| selected.contains(&s.id))
        .map(|s| s.id.clone())
        .collect();
    if explicit && (ids.is_empty() || ids.len() != selected.len()) {
        return Err("请至少选择一块当前已连接的显示屏".into());
    }
    if !ids.is_empty() {
        return Ok((ids, false));
    }
    let primary = screens.iter().find(|s| s.primary).ok_or("未找到主屏幕")?;
    Ok((vec![primary.id.clone()], !selected.is_empty()))
}

fn create_window(app: &AppHandle, prefs: &mut Preferences) -> Result<WebviewWindow, String> {
    if prefs.next_label == 0 {
        prefs.next_label += 1;
        if let Some(main) = app.get_webview_window("main") {
            return Ok(main);
        }
    }
    let mut config = app.config().app.windows[0].clone();
    config.label = format!("screen-{}", prefs.next_label);
    prefs.next_label += 1;
    WebviewWindowBuilder::from_config(app, &config)
        .and_then(|builder| builder.build())
        .map_err(|e| format!("创建桌面窗口失败：{e}"))
}

fn initialize(win: &WebviewWindow, work: WorkArea) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        desktop::init_desktop_bottom_window(win, work)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        let window = win.clone();
        win.run_on_main_thread(move || {
            let _ = tx.send(desktop::init_desktop_bottom_window(&window, work));
        })
        .map_err(|e| e.to_string())?;
        rx.recv().map_err(|_| "无法初始化桌面窗口".to_owned())?
    }
}

fn refresh(app: &AppHandle, request: Option<Vec<String>>) -> Result<DisplayStatus, String> {
    let manager = app.state::<DisplayManager>();
    let mut prefs = manager.preferences.lock().unwrap();
    let old = status(app);
    let mut screens = enumerate(app)?;
    let selected = request.as_ref().unwrap_or(&prefs.selected);
    let (active, fallback) = resolve(&screens, selected, request.is_some())?;
    let mut created = Vec::new();

    // Prepare replacements before removing anything. Each window keeps the same
    // display throughout its life, including after a primary display change.
    let prepare = (|| -> Result<(), String> {
        for screen in screens.iter_mut().filter(|s| active.contains(&s.id)) {
            if let Some(previous) = old.active().find(|s| s.id == screen.id) {
                if app
                    .get_webview_window(previous.label.as_ref().unwrap())
                    .is_some()
                {
                    screen.label = previous.label.clone();
                    #[cfg(windows)]
                    {
                        screen.hwnd = previous.hwnd;
                    }
                    continue;
                }
            }
            let win = create_window(app, &mut prefs)?;
            screen.label = Some(win.label().to_owned());
            created.push(win.clone());
            #[cfg(windows)]
            {
                screen.hwnd = win.hwnd().map_err(|e| e.to_string())?.0 as isize;
            }
            initialize(&win, screen.work)?;
        }
        if let Some(ids) = request {
            storage::save_display_selection(&ids)?;
            prefs.selected = ids;
        }
        Ok(())
    })();
    if let Err(err) = prepare {
        for win in created {
            let _ = win.destroy();
        }
        return Err(err);
    }

    let next = DisplayStatus { screens, fallback };
    if *old != next {
        *manager.status.write().unwrap() = Arc::new(next.clone());
        for screen in next.active() {
            let label = screen.label.as_deref().unwrap();
            let Some(win) = app.get_webview_window(label) else {
                continue;
            };
            let area = screen.work;
            if old.for_window(label).is_some_and(|s| s.work != area) {
                app.run_on_main_thread(move || {
                    desktop::fit_work_area(&win, area);
                })
                .map_err(|e| e.to_string())?;
            }
        }
        for label in old.active().filter_map(|s| s.label.as_deref()) {
            if next.for_window(label).is_none() {
                if let Some(win) = app.get_webview_window(label) {
                    let _ = win.destroy();
                }
            }
        }
        let _ = app.emit("displays-changed", &next);
    }
    Ok(next)
}

static DISPLAYS_DIRTY: AtomicBool = AtomicBool::new(false);

pub fn notify_change() {
    DISPLAYS_DIRTY.store(true, Ordering::Relaxed);
}

pub fn start(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    crate::desktop_macos::install_display_observer(app);
    let selected = storage::load_display_selection();
    app.state::<DisplayManager>()
        .preferences
        .lock()
        .unwrap()
        .selected = selected;
    refresh(app, None)?;
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last = std::time::Instant::now();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(500));
            // Coalesce display / DPI / taskbar notifications. Keep a slow fallback
            // for drivers that miss WM_DISPLAYCHANGE after waking from sleep.
            if DISPLAYS_DIRTY.swap(false, Ordering::Relaxed) || last.elapsed().as_secs() >= 30 {
                if refresh(&app, None).is_ok() {
                    last = std::time::Instant::now();
                } else {
                    notify_change();
                }
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn get_displays(app: AppHandle) -> Result<DisplayStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let manager = app.state::<DisplayManager>();
        let _guard = manager.preferences.lock().unwrap();
        (*status(&app)).clone()
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_displays(app: AppHandle, ids: Vec<String>) -> Result<DisplayStatus, String> {
    tauri::async_runtime::spawn_blocking(move || refresh(&app, Some(ids)))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn screen(id: &str, primary: bool) -> Display {
        Display {
            id: id.into(),
            primary,
            ..Default::default()
        }
    }

    #[test]
    fn default_subset_and_hotplug() {
        let screens = [
            screen("left", false),
            screen("main", true),
            screen("right", false),
        ];
        assert_eq!(
            resolve(&screens, &[], false).unwrap(),
            (vec!["main".to_owned()], false)
        );
        let ids = vec!["left".to_owned(), "right".to_owned()];
        assert_eq!(resolve(&screens, &ids, true).unwrap(), (ids.clone(), false));
        assert_eq!(
            resolve(&screens[1..], &ids, false).unwrap(),
            (vec!["right".to_owned()], false)
        );
        assert_eq!(
            resolve(&screens[1..2], &ids, false).unwrap(),
            (vec!["main".to_owned()], true)
        );
        assert_eq!(resolve(&screens, &ids, false).unwrap(), (ids, false));
    }

    #[test]
    fn reject_empty_stale_or_duplicate_selection() {
        let screens = [screen("main", true)];
        for ids in [
            vec![],
            vec!["missing".into()],
            vec!["main".into(), "main".into()],
        ] {
            assert!(resolve(&screens, &ids, true).is_err());
        }
    }
}
