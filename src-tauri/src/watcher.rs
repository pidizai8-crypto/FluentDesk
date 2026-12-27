use crate::desktop::desktop_directories;
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::sync::mpsc::channel;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub fn start_desktop_watcher(app: AppHandle) {
    thread::spawn(move || {
        let (tx, rx) = channel::<notify::Result<Event>>();
        let Ok(mut watcher) = RecommendedWatcher::new(tx, Config::default()) else {
            return;
        };

        for (dir, _) in desktop_directories() {
            let _ = watcher.watch(&dir, RecursiveMode::NonRecursive);
        }

        let mut last_emit = Instant::now() - Duration::from_secs(10);
        let debounce = Duration::from_millis(380);

        while let Ok(res) = rx.recv() {
            if res.is_ok() {
                let now = Instant::now();
                if now.duration_since(last_emit) >= debounce {
                    last_emit = now;
                    thread::sleep(Duration::from_millis(220));
                    while rx.try_recv().is_ok() {}
                    let _ = app.emit("desktop-changed", ());
                }
            }
        }
    });
}
