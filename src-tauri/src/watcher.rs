use crate::desktop::desktop_directories;
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::sync::mpsc::channel;
use std::thread;
use std::time::Duration;
use tauri::AppHandle;

pub fn start_desktop_watcher(app: AppHandle) {
    thread::spawn(move || {
        let (tx, rx) = channel::<notify::Result<Event>>();
        let Ok(mut watcher) = RecommendedWatcher::new(tx, Config::default()) else {
            return;
        };

        for (dir, _) in desktop_directories() {
            let _ = watcher.watch(&dir, RecursiveMode::NonRecursive);
        }

        // Drain bursts, then invalidate once. A change arriving immediately
        // after a refresh still starts a new batch and cannot leave stale icons.
        while let Ok(res) = rx.recv() {
            if res.is_ok() {
                thread::sleep(Duration::from_millis(220));
                while rx.try_recv().is_ok() {}
                crate::invalidate_desktop_items(&app);
            }
        }
    });
}
