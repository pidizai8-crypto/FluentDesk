#![cfg(target_os = "macos")]

use super::{Candidate, Identity, Memory, Outcome, Report, Scan, MIB, MIN_BYTES};
use objc2::rc::Retained;
use objc2_app_kit::{NSApplicationActivationPolicy, NSRunningApplication, NSWorkspace};
use objc2_core_foundation::{CFDictionary, CFNumber, CFString};
use objc2_core_graphics::{
    kCGNullWindowID, kCGWindowAlpha, kCGWindowBounds, kCGWindowLayer, kCGWindowOwnerPID,
    CGWindowListCopyWindowInfo, CGWindowListOption,
};
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::mem::{size_of, MaybeUninit};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::System;

const MIN_AGE_SECS: u64 = 60;

// ==================== CoreAudio Read-Only Process Activity ====================

#[repr(C)]
#[derive(Clone, Copy)]
struct AudioObjectPropertyAddress {
    selector: u32,
    scope: u32,
    element: u32,
}

#[link(name = "CoreAudio", kind = "framework")]
extern "C" {
    fn AudioObjectGetPropertyDataSize(
        object_id: u32,
        address: *const AudioObjectPropertyAddress,
        qualifier_data_size: u32,
        qualifier_data: *const c_void,
        out_data_size: *mut u32,
    ) -> i32;

    fn AudioObjectGetPropertyData(
        object_id: u32,
        address: *const AudioObjectPropertyAddress,
        qualifier_data_size: u32,
        qualifier_data: *const c_void,
        io_data_size: *mut u32,
        out_data: *mut c_void,
    ) -> i32;
}

const AUDIO_SYSTEM_OBJECT: u32 = 1;
const PROP_PROCESS_OBJECT_LIST: u32 = u32::from_be_bytes(*b"prs#");
const PROP_PROCESS_PID: u32 = u32::from_be_bytes(*b"ppid");
const PROP_PROCESS_IS_RUNNING: u32 = u32::from_be_bytes(*b"pir?");
const PROP_PROCESS_IS_RUNNING_INPUT: u32 = u32::from_be_bytes(*b"piri");
const SCOPE_GLOBAL: u32 = u32::from_be_bytes(*b"glob");

fn active_audio_pids(protected: &mut HashSet<u32>) -> bool {
    let list_addr = AudioObjectPropertyAddress {
        selector: PROP_PROCESS_OBJECT_LIST,
        scope: SCOPE_GLOBAL,
        element: 0,
    };
    let mut byte_size: u32 = 0;
    let status = unsafe {
        AudioObjectGetPropertyDataSize(
            AUDIO_SYSTEM_OBJECT,
            &list_addr,
            0,
            std::ptr::null(),
            &mut byte_size,
        )
    };
    if status != 0 {
        return false;
    }
    let count = (byte_size as usize) / size_of::<u32>();
    if count == 0 {
        return true;
    }

    let mut objects = vec![0u32; count];
    let mut io_size = byte_size;
    let status = unsafe {
        AudioObjectGetPropertyData(
            AUDIO_SYSTEM_OBJECT,
            &list_addr,
            0,
            std::ptr::null(),
            &mut io_size,
            objects.as_mut_ptr().cast(),
        )
    };
    if status != 0 {
        return false;
    }

    let pid_addr = AudioObjectPropertyAddress {
        selector: PROP_PROCESS_PID,
        scope: SCOPE_GLOBAL,
        element: 0,
    };
    let running_addr = AudioObjectPropertyAddress {
        selector: PROP_PROCESS_IS_RUNNING,
        scope: SCOPE_GLOBAL,
        element: 0,
    };
    let input_addr = AudioObjectPropertyAddress {
        selector: PROP_PROCESS_IS_RUNNING_INPUT,
        scope: SCOPE_GLOBAL,
        element: 0,
    };

    for obj_id in objects {
        let mut running: u32 = 0;
        let mut sz = size_of::<u32>() as u32;
        let r1 = unsafe {
            AudioObjectGetPropertyData(
                obj_id,
                &running_addr,
                0,
                std::ptr::null(),
                &mut sz,
                (&mut running as *mut u32).cast(),
            )
        };
        let mut running_in: u32 = 0;
        let mut sz_in = size_of::<u32>() as u32;
        let r2 = unsafe {
            AudioObjectGetPropertyData(
                obj_id,
                &input_addr,
                0,
                std::ptr::null(),
                &mut sz_in,
                (&mut running_in as *mut u32).cast(),
            )
        };
        if (r1 == 0 && running != 0) || (r2 == 0 && running_in != 0) {
            let mut pid: i32 = 0;
            let mut pid_sz = size_of::<i32>() as u32;
            let rp = unsafe {
                AudioObjectGetPropertyData(
                    obj_id,
                    &pid_addr,
                    0,
                    std::ptr::null(),
                    &mut pid_sz,
                    (&mut pid as *mut i32).cast(),
                )
            };
            if rp == 0 && pid > 0 {
                protected.insert(pid as u32);
            }
        }
    }
    true
}

// ==================== Mach Timebase & libproc Sampling ====================

#[repr(C)]
struct MachTimebaseInfo {
    numer: u32,
    denom: u32,
}

extern "C" {
    fn mach_timebase_info(info: *mut MachTimebaseInfo) -> i32;
}

fn mach_ticks_to_ns_ratio() -> (u64, u64) {
    static RATIO: std::sync::OnceLock<(u64, u64)> = std::sync::OnceLock::new();
    *RATIO.get_or_init(|| {
        let mut info = MachTimebaseInfo { numer: 1, denom: 1 };
        unsafe {
            if mach_timebase_info(&mut info) == 0 && info.denom > 0 {
                return (info.numer as u64, info.denom as u64);
            }
        }
        (1, 1)
    })
}

fn ticks_to_ns(ticks: u64) -> u64 {
    let (numer, denom) = mach_ticks_to_ns_ratio();
    ((ticks as u128).saturating_mul(numer as u128) / (denom as u128)) as u64
}

fn memory() -> Result<Memory, String> {
    let mut sys = System::new();
    sys.refresh_memory();
    let total = sys.total_memory();
    if total == 0 {
        return Err("读取系统内存失败".to_owned());
    }
    let available = sys.available_memory().min(total);
    Ok(Memory {
        total_bytes: total,
        available_bytes: available,
    })
}

#[derive(Clone, Copy)]
struct ProcBasic {
    ppid: u32,
    uid: u32,
    start_sec: u64,
}

fn read_proc_basic(pid: u32) -> Option<ProcBasic> {
    let mut info = MaybeUninit::<libc::proc_bsdinfo>::zeroed();
    let expected = size_of::<libc::proc_bsdinfo>() as libc::c_int;
    let ret = unsafe {
        libc::proc_pidinfo(
            pid as libc::c_int,
            libc::PROC_PIDTBSDINFO,
            0,
            info.as_mut_ptr().cast(),
            expected,
        )
    };
    if ret < expected {
        return None;
    }
    let info = unsafe { info.assume_init() };
    Some(ProcBasic {
        ppid: info.pbi_ppid,
        uid: info.pbi_uid,
        start_sec: info.pbi_start_tvsec,
    })
}

#[derive(Clone, Copy)]
struct UsageSample {
    created: u64,
    cpu_ns: u64,
    io_bytes: u64,
    footprint: u64,
}

fn read_usage(pid: u32, created: u64) -> Option<UsageSample> {
    let mut rusage = MaybeUninit::<libc::rusage_info_v4>::zeroed();
    let ret = unsafe {
        libc::proc_pid_rusage(
            pid as libc::c_int,
            libc::RUSAGE_INFO_V4,
            rusage.as_mut_ptr().cast(),
        )
    };
    if ret != 0 {
        return None;
    }
    let r = unsafe { rusage.assume_init() };
    let cpu_ticks = r.ri_user_time.saturating_add(r.ri_system_time);
    Some(UsageSample {
        created,
        cpu_ns: ticks_to_ns(cpu_ticks),
        io_bytes: r
            .ri_diskio_bytesread
            .saturating_add(r.ri_diskio_byteswritten),
        footprint: r.ri_phys_footprint,
    })
}

impl UsageSample {
    fn quiet_since(self, start: Self, elapsed: Duration) -> bool {
        let secs = elapsed.as_secs_f64();
        self.created == start.created
            && self.cpu_ns >= start.cpu_ns
            && self.io_bytes >= start.io_bytes
            && (self.cpu_ns - start.cpu_ns) as f64 <= secs * 1_000_000_000.0 * 0.02
            && (self.io_bytes - start.io_bytes) as f64 <= secs * 64.0 * 1024.0
    }
}

fn list_all_processes() -> HashMap<u32, ProcBasic> {
    let mut map = HashMap::new();
    let count_bytes = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
    if count_bytes <= 0 {
        return map;
    }
    let cap = (count_bytes as usize) + 128;
    let mut pids = vec![0i32; cap];
    let filled = unsafe {
        libc::proc_listallpids(
            pids.as_mut_ptr().cast(),
            (pids.len() * size_of::<i32>()) as libc::c_int,
        )
    };
    if filled <= 0 {
        return map;
    }
    for pid in pids.into_iter().take(filled as usize) {
        if pid <= 1 {
            continue;
        }
        let upid = pid as u32;
        if let Some(basic) = read_proc_basic(upid) {
            map.insert(upid, basic);
        }
    }
    map
}

// ==================== Visible On-Screen Windows ====================

fn cf_dict_get_i64(dict: &CFDictionary, key: &CFString) -> Option<i64> {
    let raw = unsafe { dict.value((key as *const CFString).cast()) };
    if raw.is_null() {
        return None;
    }
    let num = unsafe { &*(raw as *const CFNumber) };
    num.as_i64()
}

fn cf_dict_get_f64(dict: &CFDictionary, key: &CFString) -> Option<f64> {
    let raw = unsafe { dict.value((key as *const CFString).cast()) };
    if raw.is_null() {
        return None;
    }
    let num = unsafe { &*(raw as *const CFNumber) };
    num.as_f64()
}

fn onscreen_window_pids() -> HashSet<u32> {
    let mut pids = HashSet::new();
    let opts = CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements;
    let Some(list) = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) else {
        return pids;
    };

    let len = list.count();
    let key_layer = unsafe { kCGWindowLayer };
    let key_alpha = unsafe { kCGWindowAlpha };
    let key_pid = unsafe { kCGWindowOwnerPID };
    let key_bounds = unsafe { kCGWindowBounds };
    let key_w = CFString::from_str("Width");
    let key_h = CFString::from_str("Height");

    for i in 0..len {
        let raw = unsafe { list.value_at_index(i) };
        if raw.is_null() {
            continue;
        }
        let dict = unsafe { &*(raw as *const CFDictionary) };
        let layer = cf_dict_get_i64(dict, key_layer).unwrap_or(-1);
        if layer != 0 {
            continue;
        }
        let alpha = cf_dict_get_f64(dict, key_alpha).unwrap_or(1.0);
        if alpha <= 0.01 {
            continue;
        }
        let bounds_raw = unsafe { dict.value((key_bounds as *const CFString).cast()) };
        if !bounds_raw.is_null() {
            let bounds_dict = unsafe { &*(bounds_raw as *const CFDictionary) };
            let w = cf_dict_get_f64(bounds_dict, &key_w).unwrap_or(0.0);
            let h = cf_dict_get_f64(bounds_dict, &key_h).unwrap_or(0.0);
            if w < 10.0 || h < 10.0 {
                continue;
            }
        }
        if let Some(pid) = cf_dict_get_i64(dict, key_pid) {
            if pid > 0 {
                pids.insert(pid as u32);
            }
        }
    }
    pids
}

// ==================== GUI App Enumeration & Family Grouping ====================

fn excluded_bundle(bundle_id: &str) -> bool {
    let lower = bundle_id.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "com.fluentdesk.desktop"
            | "com.fluentdesk.app"
            | "com.fluentdesk.win11"
            | "com.apple.finder"
            | "com.apple.dock"
            | "com.apple.systemuiserver"
            | "com.apple.controlcenter"
            | "com.apple.notificationcenterui"
            | "com.apple.activitymonitor"
            | "com.apple.loginwindow"
            | "com.apple.spotlight"
            | "com.apple.windowmanager"
            | "com.apple.screensharing"
            | "com.teamviewer.teamviewer"
            | "com.philandro.anydesk"
            | "com.carriez.flutter_hbb"
            | "com.youqu.todesk.mac"
            | "com.microsoft.rdc.macos"
    ) || lower.starts_with("com.apple.security.")
}

struct AppInfo {
    root_pid: u32,
    created: u64,
    name: String,
    is_active: bool,
    is_hidden: bool,
    member_pids: Vec<(u32, u64)>,
}

fn collect_gui_apps(tree: &HashMap<u32, ProcBasic>, my_uid: u32) -> (Vec<AppInfo>, HashSet<u32>) {
    let workspace = NSWorkspace::sharedWorkspace();
    let running = workspace.runningApplications();
    let my_pid = std::process::id();

    let mut roots: HashMap<u32, AppInfo> = HashMap::new();
    let mut active_roots: HashSet<u32> = HashSet::new();
    active_roots.insert(my_pid);

    for idx in 0..running.len() {
        let app: Retained<NSRunningApplication> = running.objectAtIndex(idx);
        let pid = app.processIdentifier();
        if pid <= 1 {
            continue;
        }
        let upid = pid as u32;
        if upid == my_pid {
            continue;
        }
        if app.activationPolicy() != NSApplicationActivationPolicy::Regular {
            continue;
        }
        if app.isActive() {
            active_roots.insert(upid);
            continue;
        }
        if app.isTerminated() || !app.isFinishedLaunching() {
            continue;
        }
        let bundle = app
            .bundleIdentifier()
            .map(|s| s.to_string())
            .unwrap_or_default();
        if excluded_bundle(&bundle) {
            active_roots.insert(upid);
            continue;
        }
        let Some(basic) = tree.get(&upid) else {
            continue;
        };
        if basic.uid != my_uid {
            continue;
        }

        let name = app
            .localizedName()
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                if !bundle.is_empty() {
                    bundle.rsplit('.').next().unwrap_or(&bundle).to_owned()
                } else {
                    format!("PID {}", upid)
                }
            });

        roots.insert(
            upid,
            AppInfo {
                root_pid: upid,
                created: basic.start_sec,
                name,
                is_active: false,
                is_hidden: app.isHidden(),
                member_pids: vec![(upid, basic.start_sec)],
            },
        );
    }

    // Attach helper/child processes to their owning GUI app root.
    for (&pid, basic) in tree {
        if basic.uid != my_uid || roots.contains_key(&pid) {
            continue;
        }
        let mut cursor = basic.ppid;
        for _ in 0..24 {
            if cursor <= 1 {
                break;
            }
            if let Some(app_info) = roots.get_mut(&cursor) {
                app_info.member_pids.push((pid, basic.start_sec));
                break;
            }
            let Some(parent) = tree.get(&cursor) else {
                break;
            };
            cursor = parent.ppid;
        }
    }

    (roots.into_values().collect(), active_roots)
}

fn owner_root(tree: &HashMap<u32, ProcBasic>, root_set: &HashSet<u32>, mut pid: u32) -> Option<u32> {
    for _ in 0..24 {
        if root_set.contains(&pid) {
            return Some(pid);
        }
        let parent = tree.get(&pid)?.ppid;
        if parent <= 1 || parent == pid {
            break;
        }
        pid = parent;
    }
    None
}

struct ObservedApp {
    root_key: Identity,
    name: String,
    processes: usize,
    resident_bytes: u64,
    minimized: bool,
}

struct Observed {
    examined: usize,
    audio_checked: bool,
    apps: Vec<ObservedApp>,
}

fn observe(selection: Option<&HashSet<Identity>>) -> Result<Observed, String> {
    let my_uid = unsafe { libc::getuid() };
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let tree = list_all_processes();
    let examined = tree.len();
    let (gui_apps, mut protected_roots) = collect_gui_apps(&tree, my_uid);
    let root_set: HashSet<u32> = gui_apps.iter().map(|a| a.root_pid).collect();

    // Protect any app with a visible normal window or active audio session.
    for pid in onscreen_window_pids() {
        if let Some(r) = owner_root(&tree, &root_set, pid) {
            protected_roots.insert(r);
        }
    }
    let mut audio_pids = HashSet::new();
    let mut audio_checked = active_audio_pids(&mut audio_pids);
    for pid in audio_pids {
        if let Some(r) = owner_root(&tree, &root_set, pid) {
            protected_roots.insert(r);
        }
    }

    struct Monitored {
        info: AppInfo,
        samples: HashMap<u32, UsageSample>,
    }

    let mut monitored: Vec<Monitored> = Vec::new();
    for app in gui_apps {
        if app.is_active || protected_roots.contains(&app.root_pid) {
            continue;
        }
        let root_key = Identity {
            pid: app.root_pid,
            created: app.created,
        };
        if let Some(sel) = selection {
            if !sel.contains(&root_key) {
                continue;
            }
        } else if now_secs.saturating_sub(app.created) < MIN_AGE_SECS {
            continue;
        }

        let mut samples = HashMap::new();
        for &(pid, created) in &app.member_pids {
            if let Some(s) = read_usage(pid, created) {
                samples.insert(pid, s);
            }
        }
        if !samples.is_empty() {
            monitored.push(Monitored {
                info: app,
                samples,
            });
        }
    }

    let intervals = if selection.is_some() { 1 } else { 2 };
    for _ in 0..intervals {
        if monitored.is_empty() {
            break;
        }
        let start = Instant::now();
        std::thread::sleep(Duration::from_millis(850));
        let elapsed = start.elapsed();

        monitored.retain_mut(|m| {
            let mut still_quiet = true;
            for (&pid, prev) in &mut m.samples {
                match read_usage(pid, prev.created) {
                    Some(next) if next.quiet_since(*prev, elapsed) => {
                        *prev = next;
                    }
                    Some(_) => {
                        still_quiet = false;
                        break;
                    }
                    None => {}
                }
            }
            still_quiet
        });
    }

    // Re-check active/visible/audio state after sampling window.
    let latest_tree = list_all_processes();
    let (_, mut end_protected) = collect_gui_apps(&latest_tree, my_uid);
    for pid in onscreen_window_pids() {
        if let Some(r) = owner_root(&latest_tree, &root_set, pid) {
            end_protected.insert(r);
        }
    }
    let mut end_audio_pids = HashSet::new();
    audio_checked &= active_audio_pids(&mut end_audio_pids);
    for pid in end_audio_pids {
        if let Some(r) = owner_root(&latest_tree, &root_set, pid) {
            end_protected.insert(r);
        }
    }

    let mut apps = Vec::new();
    for m in monitored {
        if end_protected.contains(&m.info.root_pid) || !latest_tree.contains_key(&m.info.root_pid)
        {
            continue;
        }
        let mut total_bytes = 0u64;
        let mut alive_procs = 0usize;
        for &(pid, created) in &m.info.member_pids {
            if let Some(s) = read_usage(pid, created) {
                total_bytes = total_bytes.saturating_add(s.footprint);
                alive_procs += 1;
            }
        }
        if total_bytes < MIN_BYTES || alive_procs == 0 {
            continue;
        }
        apps.push(ObservedApp {
            root_key: Identity {
                pid: m.info.root_pid,
                created: m.info.created,
            },
            name: m.info.name,
            processes: alive_procs,
            resident_bytes: total_bytes,
            minimized: m.info.is_hidden,
        });
    }

    Ok(Observed {
        examined,
        audio_checked,
        apps,
    })
}

pub(super) fn scan(recent: &HashMap<Identity, Instant>) -> Result<Scan, String> {
    let observed = observe(None)?;
    let mem = memory()?;
    let mut apps: Vec<Candidate> = observed
        .apps
        .into_iter()
        .filter(|a| !recent.contains_key(&a.root_key))
        .map(|a| {
            let recommended = observed.audio_checked
                && mem.pressure()
                && (a.minimized || a.resident_bytes >= 128 * MIB);
            Candidate {
                name: a.name,
                processes: a.processes,
                resident_bytes: a.resident_bytes,
                minimized: a.minimized,
                recommended,
                targets: vec![a.root_key],
            }
        })
        .collect();

    apps.sort_by_key(|a| std::cmp::Reverse((a.recommended, a.resident_bytes)));
    Ok(Scan {
        scan_id: 0,
        mode: "quit",
        memory: mem,
        pressure: mem.pressure(),
        audio_checked: observed.audio_checked,
        examined: observed.examined,
        apps,
    })
}

pub(super) fn clean(
    selected: &[&Candidate],
    audio_checked: bool,
    recent: &mut HashMap<Identity, Instant>,
) -> Result<Report, String> {
    let targets: HashSet<Identity> = selected
        .iter()
        .flat_map(|app| app.targets.iter().copied())
        .collect();
    let observed = observe(Some(&targets))?;
    if !observed.audio_checked && audio_checked {
        return Err("音频状态发生变化，请重新检测后再清理".into());
    }

    let mut ready: HashMap<Identity, ObservedApp> = observed
        .apps
        .into_iter()
        .map(|a| (a.root_key, a))
        .collect();

    let before = memory()?;
    let mut outcomes = Vec::with_capacity(selected.len());
    let mut pending: Vec<(usize, Identity, u64, Retained<NSRunningApplication>)> = Vec::new();

    for app in selected {
        let mut result = Outcome {
            name: app.name.clone(),
            trimmed: 0,
            skipped: 0,
            failed: 0,
            measured: 0,
            change_bytes: 0,
        };
        for key in &app.targets {
            let Some(obs) = ready.remove(key) else {
                result.skipped += 1;
                continue;
            };
            let Some(running_app) =
                NSRunningApplication::runningApplicationWithProcessIdentifier(key.pid as i32)
            else {
                result.skipped += 1;
                continue;
            };
            if running_app.isActive() || running_app.isTerminated() {
                result.skipped += 1;
                continue;
            }
            // Graceful termination (equivalent to Cmd+Q; preserves unsaved work prompts).
            if running_app.terminate() {
                pending.push((outcomes.len(), *key, obs.resident_bytes, running_app));
            } else {
                result.failed += 1;
            }
        }
        outcomes.push(result);
    }

    if !pending.is_empty() {
        let deadline = Instant::now() + Duration::from_millis(1400);
        while Instant::now() < deadline {
            if pending.iter().all(|(_, _, _, app)| app.isTerminated()) {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }

        for (idx, key, before_bytes, running_app) in pending {
            if running_app.isTerminated() {
                recent.insert(key, Instant::now());
                outcomes[idx].trimmed += 1;
                outcomes[idx].measured += 1;
                outcomes[idx].change_bytes -= before_bytes as i64;
            } else {
                // App may have prompted to save unsaved changes; treat as skipped rather than force-killing.
                outcomes[idx].skipped += 1;
            }
        }
    }

    Ok(Report {
        mode: "quit",
        before,
        after: memory().ok(),
        apps: outcomes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_sample_detects_cpu_io_or_pid_reuse() {
        let first = UsageSample {
            created: 1000,
            cpu_ns: 0,
            io_bytes: 0,
            footprint: 64 * MIB,
        };
        let elapsed = Duration::from_millis(850);
        assert!(first.quiet_since(first, elapsed));
        assert!(!UsageSample {
            io_bytes: 2 * MIB,
            ..first
        }
        .quiet_since(first, elapsed));
        assert!(!UsageSample {
            created: 1001,
            ..first
        }
        .quiet_since(first, elapsed));
        assert!(!UsageSample {
            cpu_ns: 200_000_000,
            ..first
        }
        .quiet_since(first, elapsed));
    }

    #[test]
    fn macos_memory_process_window_and_audio_probes_succeed() {
        let mem = memory().expect("should read system memory");
        assert!(mem.total_bytes > 0);
        assert!(mem.available_bytes <= mem.total_bytes);

        let procs = list_all_processes();
        assert!(procs.contains_key(&std::process::id()));

        let _wins = onscreen_window_pids();
        let mut audio = HashSet::new();
        let _checked = active_audio_pids(&mut audio);
    }
}
