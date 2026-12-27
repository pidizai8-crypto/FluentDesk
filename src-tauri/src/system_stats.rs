use serde::Serialize;
use std::thread;
use std::time::Duration;
use sysinfo::System;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStats {
    pub cpu_percent: u8,
    pub mem_percent: u8,
    pub mem_used_gb: f32,
    pub mem_total_gb: f32,
}

pub fn start_system_stats_emitter(app: AppHandle) {
    thread::spawn(move || {
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        thread::sleep(Duration::from_millis(400));

        loop {
            sys.refresh_cpu_usage();
            sys.refresh_memory();

            let cpu = sys.global_cpu_usage().clamp(0.0, 100.0).round() as u8;
            let total = sys.total_memory().max(1) as f64;
            let used = sys.used_memory() as f64;
            let mem_percent = ((used / total) * 100.0).clamp(0.0, 100.0).round() as u8;
            let gb = 1024.0 * 1024.0 * 1024.0;

            let stats = SystemStats {
                cpu_percent: cpu,
                mem_percent,
                mem_used_gb: ((used / gb) * 10.0).round() as f32 / 10.0,
                mem_total_gb: ((total / gb) * 10.0).round() as f32 / 10.0,
            };

            let _ = app.emit("system-stats", stats);
            thread::sleep(Duration::from_millis(2500));
        }
    });
}
