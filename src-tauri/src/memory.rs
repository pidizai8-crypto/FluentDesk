//! User-initiated working-set trimming. Only the scan that supplied the UI
//! choices can authorize a trim, and no raw PID is accepted from the webview.
#[cfg(windows)]
mod windows;
#[cfg(target_os = "macos")]
mod macos;

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const MIB: u64 = 1024 * 1024;
const MIN_BYTES: u64 = 48 * MIB;
const VALID_FOR: Duration = Duration::from_secs(90);
const COOLDOWN: Duration = Duration::from_secs(300);

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
struct Identity {
    pid: u32,
    created: u64,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct Memory {
    total_bytes: u64,
    available_bytes: u64,
}

impl Memory {
    fn pressure(self) -> bool {
        self.available_bytes <= self.total_bytes / 4
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Candidate {
    name: String,
    processes: usize,
    resident_bytes: u64,
    minimized: bool,
    recommended: bool,
    #[serde(skip)]
    targets: Vec<Identity>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    scan_id: u32,
    mode: &'static str,
    memory: Memory,
    pressure: bool,
    audio_checked: bool,
    examined: usize,
    apps: Vec<Candidate>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Outcome {
    name: String,
    trimmed: usize,
    skipped: usize,
    failed: usize,
    measured: usize,
    change_bytes: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    mode: &'static str,
    before: Memory,
    after: Option<Memory>,
    apps: Vec<Outcome>,
}

struct Plan {
    id: u32,
    time: Instant,
    audio_checked: bool,
    apps: Vec<Candidate>,
}

impl Plan {
    fn selection(&self, scan_id: u32, indices: &[usize]) -> Result<Vec<&Candidate>, String> {
        if self.id != scan_id || self.time.elapsed() > VALID_FOR {
            return Err("检测结果已过期，请重新检测".into());
        }
        if indices.is_empty() || indices.len() > self.apps.len() {
            return Err("请选择本次检测到的后台应用".into());
        }
        let mut seen = HashSet::new();
        indices
            .iter()
            .map(|&index| {
                self.apps
                    .get(index)
                    .filter(|_| seen.insert(index))
                    .ok_or_else(|| "所选应用已变化，请重新检测".to_owned())
            })
            .collect()
    }
}

#[derive(Default)]
struct Cleaner {
    sequence: u32,
    plans: HashMap<String, Plan>,
    recent: HashMap<Identity, Instant>,
}

// Bind each short-lived scan to its originating window and serialize native
// actions across screens without blocking the UI thread.
static CLEANER: std::sync::LazyLock<Mutex<Cleaner>> = std::sync::LazyLock::new(Default::default);

fn locked() -> Result<std::sync::MutexGuard<'static, Cleaner>, String> {
    CLEANER
        .try_lock()
        .map_err(|_| "正在检测或清理内存，请稍后重试".to_owned())
}

impl Cleaner {
    fn scan(&mut self, window: String) -> Result<Scan, String> {
        self.plans.retain(|_, plan| plan.time.elapsed() < VALID_FOR);
        self.plans.remove(&window);
        self.recent.retain(|_, when| when.elapsed() < COOLDOWN);
        #[cfg(windows)]
        let mut scan = windows::scan(&self.recent)?;
        #[cfg(target_os = "macos")]
        let mut scan = macos::scan(&self.recent)?;
        #[cfg(not(any(windows, target_os = "macos")))]
        let mut scan: Scan = return Err("当前平台暂不支持内存清理".into());
        self.sequence = self.sequence.wrapping_add(1);
        scan.scan_id = self.sequence;
        self.plans.insert(
            window,
            Plan {
                id: scan.scan_id,
                time: Instant::now(),
                audio_checked: scan.audio_checked,
                apps: scan.apps.clone(),
            },
        );
        Ok(scan)
    }

    fn clean(&mut self, label: &str, scan_id: u32, indices: &[usize]) -> Result<Report, String> {
        let plan = self.plans.get(label).ok_or("请重新检测后台应用")?;
        let selected = plan.selection(scan_id, indices)?;
        #[cfg(windows)]
        let report = windows::clean(&selected, plan.audio_checked, &mut self.recent)?;
        #[cfg(target_os = "macos")]
        let report = macos::clean(&selected, plan.audio_checked, &mut self.recent)?;
        #[cfg(not(any(windows, target_os = "macos")))]
        let report: Report = return Err("当前平台暂不支持内存清理".into());
        // An action consumes the scan, including any overlapping multi-screen results.
        self.plans.clear();
        Ok(report)
    }
}

#[tauri::command]
pub async fn scan_memory(window: tauri::WebviewWindow) -> Result<Scan, String> {
    let label = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || locked()?.scan(label))
        .await
        .map_err(|e| format!("内存检测失败：{e}"))?
}

#[tauri::command]
pub async fn clean_memory(
    window: tauri::WebviewWindow,
    scan_id: u32,
    indices: Vec<usize>,
) -> Result<Report, String> {
    let label = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || locked()?.clean(&label, scan_id, &indices))
        .await
        .map_err(|e| format!("内存清理失败：{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_invalid_or_expired_selections() {
        let mut plan = Plan {
            id: 1,
            time: Instant::now(),
            audio_checked: true,
            apps: vec![Candidate {
                name: "example".into(),
                processes: 1,
                resident_bytes: MIN_BYTES,
                minimized: true,
                recommended: true,
                targets: vec![Identity {
                    pid: 7,
                    created: 12,
                }],
            }],
        };
        assert!(plan.selection(1, &[]).is_err());
        assert!(plan.selection(1, &[7]).is_err());
        assert!(plan.selection(2, &[0]).is_err());
        assert_eq!(plan.selection(1, &[0]).unwrap()[0].targets[0].pid, 7);
        plan.time -= VALID_FOR;
        assert!(plan.selection(1, &[0]).is_err());
    }
}
