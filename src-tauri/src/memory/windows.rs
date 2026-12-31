use super::{Candidate, Identity, Memory, Outcome, Report, Scan, MIB, MIN_BYTES};
use ::windows::core::{Interface, PWSTR};
use ::windows::Win32::Foundation::{CloseHandle, BOOL, FILETIME, HANDLE, HWND, LPARAM, LUID, RECT};
use ::windows::Win32::Media::Audio::{
    eAll, AudioSessionStateActive, IAudioSessionControl2, IAudioSessionManager2,
    IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
};
use ::windows::Win32::Security::{
    GetTokenInformation, TokenStatistics, TOKEN_QUERY, TOKEN_STATISTICS,
};
use ::windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use ::windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use ::windows::Win32::System::ProcessStatus::{
    K32EmptyWorkingSet, K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
};
use ::windows::Win32::System::SystemInformation::{
    GetSystemTimeAsFileTime, GetWindowsDirectoryW, GlobalMemoryStatusEx, MEMORYSTATUSEX,
};
use ::windows::Win32::System::Threading::{
    GetCurrentProcess, GetProcessIoCounters, GetProcessTimes, IsProcessCritical, OpenProcess,
    OpenProcessToken, QueryFullProcessImageNameW, IO_COUNTERS, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
};
use ::windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId, IsIconic,
    IsWindowVisible,
};
use std::collections::{HashMap, HashSet};
use std::mem::size_of;
use std::time::{Duration, Instant};

const SECOND: u64 = 10_000_000; // Windows FILETIME ticks
const MIN_AGE: u64 = 60 * SECOND;

struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

fn memory() -> Result<Memory, String> {
    let mut info = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut info) }.map_err(|e| format!("读取系统内存失败：{e}"))?;
    Ok(Memory {
        total_bytes: info.ullTotalPhys,
        available_bytes: info.ullAvailPhys,
    })
}

fn filetime(t: FILETIME) -> u64 {
    (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime)
}

// AuthenticationId identifies the current logon, excluding services, other
// accounts, and other logon sessions of the same account.
fn logon(handle: HANDLE) -> Option<LUID> {
    let mut token = HANDLE::default();
    let mut stats = TOKEN_STATISTICS::default();
    let mut length = 0;
    unsafe {
        OpenProcessToken(handle, TOKEN_QUERY, &mut token).ok()?;
        let token = Handle(token);
        GetTokenInformation(
            token.0,
            TokenStatistics,
            Some((&mut stats as *mut TOKEN_STATISTICS).cast()),
            size_of::<TOKEN_STATISTICS>() as u32,
            &mut length,
        )
        .ok()?;
    }
    Some(stats.AuthenticationId)
}

fn resident(handle: HANDLE) -> Option<u64> {
    let mut counters = PROCESS_MEMORY_COUNTERS::default();
    let size = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    counters.cb = size;
    unsafe { K32GetProcessMemoryInfo(handle, &mut counters, size) }
        .as_bool()
        .then_some(counters.WorkingSetSize as u64)
}

#[derive(Clone, Copy)]
struct Sample {
    created: u64,
    cpu: u64,
    io: u64,
}

impl Sample {
    fn read(handle: HANDLE) -> Option<Self> {
        let mut start = FILETIME::default();
        let mut exit = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        let mut io = IO_COUNTERS::default();
        unsafe {
            GetProcessTimes(handle, &mut start, &mut exit, &mut kernel, &mut user).ok()?;
            GetProcessIoCounters(handle, &mut io).ok()?;
        }
        if filetime(exit) != 0 || filetime(start) == 0 {
            return None;
        }
        Some(Self {
            created: filetime(start),
            cpu: filetime(kernel) + filetime(user),
            io: io.ReadTransferCount.saturating_add(io.WriteTransferCount),
        })
    }

    fn quiet_since(self, start: Self, elapsed: Duration) -> bool {
        let seconds = elapsed.as_secs_f64();
        self.created == start.created
            && self.cpu >= start.cpu
            && self.io >= start.io
            && (self.cpu - start.cpu) as f64 <= seconds * SECOND as f64 * 0.02
            && (self.io - start.io) as f64 <= seconds * 64.0 * 1024.0
    }
}

struct Entry {
    name: String,
    parent: u32,
}

type Tree = HashMap<u32, Entry>;

fn processes() -> Result<Tree, String> {
    let mut tree = HashMap::new();
    let mut entry = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    unsafe {
        let snapshot = Handle(
            CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
                .map_err(|e| format!("读取后台进程失败：{e}"))?,
        );
        Process32FirstW(snapshot.0, &mut entry).map_err(|e| format!("读取后台进程失败：{e}"))?;
        loop {
            let len = entry
                .szExeFile
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(entry.szExeFile.len());
            tree.insert(
                entry.th32ProcessID,
                Entry {
                    name: String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase(),
                    parent: entry.th32ParentProcessID,
                },
            );
            if Process32NextW(snapshot.0, &mut entry).is_err() {
                break;
            }
        }
    }
    Ok(tree)
}

// Treat a browser or editor and its helpers as a family, but stop at launchers
// that are shared across many unrelated apps (notably Explorer).
fn family(tree: &Tree, mut pid: u32) -> u32 {
    for _ in 0..32 {
        let Some(current) = tree.get(&pid) else { break };
        let Some(parent) = tree.get(&current.parent) else {
            break;
        };
        if current.parent <= 4
            || matches!(
                parent.name.as_str(),
                "explorer.exe"
                    | "userinit.exe"
                    | "services.exe"
                    | "svchost.exe"
                    | "winlogon.exe"
                    | "cmd.exe"
                    | "pwsh.exe"
                    | "powershell.exe"
                    | "windowsterminal.exe"
                    | "conhost.exe"
                    | "runtimebroker.exe"
                    | "sihost.exe"
                    | "startmenuexperiencehost.exe"
            )
        {
            break;
        }
        pid = current.parent;
    }
    pid
}

#[derive(Default)]
struct Activity {
    protected: HashSet<u32>,
    minimized: HashSet<u32>,
    audio_checked: bool,
}

unsafe extern "system" fn classify_window(hwnd: HWND, data: LPARAM) -> BOOL {
    if IsWindowVisible(hwnd).as_bool() {
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let activity = &mut *(data.0 as *mut Activity);
        if IsIconic(hwnd).as_bool() {
            activity.minimized.insert(pid);
        } else {
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_err()
                || (rect.right > rect.left && rect.bottom > rect.top)
            {
                activity.protected.insert(pid);
            }
        }
    }
    BOOL(1)
}

// Read active playback and capture session metadata only. No audio stream is opened.
unsafe fn audio_pids(protected: &mut HashSet<u32>) -> ::windows::core::Result<()> {
    let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
    let devices = enumerator.EnumAudioEndpoints(eAll, DEVICE_STATE_ACTIVE)?;
    for i in 0..devices.GetCount()? {
        let device = devices.Item(i)?;
        let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None)?;
        let sessions = manager.GetSessionEnumerator()?;
        for j in 0..sessions.GetCount()? {
            let session = sessions.GetSession(j)?;
            if session.GetState()? == AudioSessionStateActive {
                protected.insert(session.cast::<IAudioSessionControl2>()?.GetProcessId()?);
            }
        }
    }
    Ok(())
}

fn foreground() -> u32 {
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
    }
    pid
}

impl Activity {
    fn read(tree: &Tree) -> Result<Self, String> {
        let mut result = Self::default();
        result.protected.insert(std::process::id());
        result.protected.insert(foreground());
        unsafe {
            EnumWindows(
                Some(classify_window),
                LPARAM((&mut result as *mut Self) as isize),
            )
            .map_err(|e| format!("读取窗口状态失败：{e}"))?;
            let init = CoInitializeEx(None, COINIT_MULTITHREADED);
            if init.is_ok() {
                result.audio_checked = audio_pids(&mut result.protected).is_ok();
                CoUninitialize();
            }
        }
        result.protected = result
            .protected
            .into_iter()
            .map(|pid| family(tree, pid))
            .collect();
        result.minimized = result
            .minimized
            .into_iter()
            .map(|pid| family(tree, pid))
            .collect();
        Ok(result)
    }
}

fn excluded(name: &str) -> bool {
    matches!(
        name,
        "fluentdesk.exe"
            | "msedgewebview2.exe"
            | "explorer.exe"
            | "dwm.exe"
            | "system"
            | "registry"
            | "memory compression"
            | "applicationframehost.exe"
            | "securityhealthsystray.exe"
            | "msmpeng.exe"
            | "taskmgr.exe"
            | "vmcompute.exe"
            | "vmmem"
            | "vmmemwsl"
            | "wslhost.exe"
            | "vmware-vmx.exe"
            | "virtualboxvm.exe"
            | "mstsc.exe"
            | "anydesk.exe"
            | "rustdesk.exe"
            | "teamviewer.exe"
            | "todesk.exe"
    ) || name.ends_with("service.exe")
}

struct Process {
    key: Identity,
    root: u32,
    path: String,
    handle: Handle,
    sample: Sample,
}

fn inspect(
    pid: u32,
    root: u32,
    owner: LUID,
    system_dir: &str,
    now: u64,
    trim: bool,
) -> Option<Process> {
    let mut rights = PROCESS_QUERY_LIMITED_INFORMATION;
    if trim {
        rights |= PROCESS_SET_QUOTA;
    }
    let handle = Handle(unsafe { OpenProcess(rights, false, pid) }.ok()?);
    let mut critical = BOOL(0);
    unsafe { IsProcessCritical(handle.0, &mut critical) }.ok()?;
    if critical.as_bool() || logon(handle.0)? != owner {
        return None;
    }

    let mut chars = [0u16; 1024];
    let mut size = chars.len() as u32;
    unsafe {
        QueryFullProcessImageNameW(
            handle.0,
            PROCESS_NAME_WIN32,
            PWSTR(chars.as_mut_ptr()),
            &mut size,
        )
    }
    .ok()?;
    let path = String::from_utf16_lossy(&chars[..size as usize]);
    let lower = path.to_ascii_lowercase();
    if lower.starts_with(system_dir)
        || lower.contains(r"\windows defender")
        || lower.contains(r"\windowsapps\microsoftwindows.")
        || lower.contains(r"\windowsapps\microsoft.windows.")
    {
        return None;
    }
    let sample = Sample::read(handle.0)?;
    if now.saturating_sub(sample.created) < MIN_AGE {
        return None;
    }
    Some(Process {
        key: Identity {
            pid,
            created: sample.created,
        },
        root,
        path,
        handle,
        sample,
    })
}

struct Observed {
    tree: Tree,
    activity: Activity,
    eligible: Vec<(Process, u64)>,
}

// Two short observations during a scan. Repeat with fresh handles just for the
// selected families before applying. All handles stay on this worker thread.
fn observe(selection: Option<&HashSet<Identity>>) -> Result<Observed, String> {
    let tree = processes()?;
    let mut activity = Activity::read(&tree)?;
    let owner = logon(unsafe { GetCurrentProcess() }).ok_or("无法确认当前登录用户")?;
    let now = filetime(unsafe { GetSystemTimeAsFileTime() });
    let mut dir = [0u16; 512];
    let len = unsafe { GetWindowsDirectoryW(Some(&mut dir)) } as usize;
    if len == 0 || len >= dir.len() {
        return Err("无法识别系统目录".into());
    }
    let system_dir = String::from_utf16_lossy(&dir[..len]).to_ascii_lowercase() + r"\";
    let selected_roots = selection.map(|ids| {
        ids.iter()
            .map(|id| family(&tree, id.pid))
            .collect::<HashSet<_>>()
    });
    let mut monitored = Vec::new();
    for (&pid, entry) in &tree {
        let root = family(&tree, pid);
        if pid <= 4
            || excluded(&entry.name)
            || activity.protected.contains(&root)
            || selected_roots
                .as_ref()
                .is_some_and(|roots| !roots.contains(&root))
            || tree.get(&root).is_some_and(|p| excluded(&p.name))
        {
            continue;
        }
        let trim = selection.is_some_and(|ids| ids.iter().any(|id| id.pid == pid));
        if let Some(proc) = inspect(pid, root, owner, &system_dir, now, trim) {
            monitored.push(proc);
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
        for proc in &mut monitored {
            match Sample::read(proc.handle.0) {
                Some(next) if next.quiet_since(proc.sample, elapsed) => proc.sample = next,
                _ => {
                    activity.protected.insert(proc.root);
                }
            }
        }
        monitored.retain(|p| !activity.protected.contains(&p.root));
    }
    let latest = processes()?;
    let end = Activity::read(&latest)?;
    activity.audio_checked &= end.audio_checked;
    let mut eligible = Vec::new();
    for proc in monitored {
        if selection.is_some_and(|ids| !ids.contains(&proc.key)) {
            continue;
        }
        let root = family(&latest, proc.key.pid);
        if root != proc.root || !latest.contains_key(&proc.key.pid) || end.protected.contains(&root)
        {
            continue;
        }
        if let Some(bytes) = resident(proc.handle.0).filter(|&b| b >= MIN_BYTES) {
            eligible.push((proc, bytes));
        }
    }
    activity
        .minimized
        .retain(|root| end.minimized.contains(root));
    Ok(Observed {
        tree: latest,
        activity,
        eligible,
    })
}

pub(super) fn scan(recent: &HashMap<Identity, Instant>) -> Result<Scan, String> {
    let observed = observe(None)?;
    let mut apps = HashMap::new();
    for (proc, bytes) in observed.eligible {
        if recent.contains_key(&proc.key) {
            continue;
        }
        let app = apps
            .entry(proc.path.to_lowercase())
            .or_insert_with(|| Candidate {
                name: proc
                    .path
                    .rsplit('\\')
                    .next()
                    .unwrap_or(&proc.path)
                    .to_owned(),
                processes: 0,
                resident_bytes: 0,
                targets: Vec::new(),
                minimized: true,
                recommended: false,
            });
        app.minimized &= observed.activity.minimized.contains(&proc.root);
        app.resident_bytes += bytes;
        app.processes += 1;
        app.targets.push(proc.key);
    }
    let mut apps: Vec<_> = apps.into_values().collect();
    let memory = memory()?;
    for app in &mut apps {
        app.recommended = observed.activity.audio_checked
            && memory.pressure()
            && (app.minimized || app.resident_bytes >= 128 * MIB);
    }
    apps.sort_by_key(|a| std::cmp::Reverse((a.recommended, a.resident_bytes)));
    Ok(Scan {
        scan_id: 0,
        mode: "trim",
        memory,
        pressure: memory.pressure(),
        audio_checked: observed.activity.audio_checked,
        examined: observed.tree.len(),
        apps,
    })
}

pub(super) fn clean(
    selected: &[&Candidate],
    audio_checked: bool,
    recent: &mut HashMap<Identity, Instant>,
) -> Result<Report, String> {
    let targets: HashSet<_> = selected
        .iter()
        .flat_map(|app| app.targets.iter().copied())
        .collect();
    let observed = observe(Some(&targets))?;
    if !observed.activity.audio_checked && audio_checked {
        return Err("音频状态发生变化，请重新检测后再清理".into());
    }
    let mut ready: HashMap<_, _> = observed
        .eligible
        .into_iter()
        .map(|(p, bytes)| (p.key, (p, bytes)))
        .collect();
    let before = memory()?;
    let mut apps = Vec::new();
    let mut pending = Vec::new();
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
            let Some((proc, bytes)) = ready.remove(key) else {
                result.skipped += 1;
                continue;
            };
            if proc.root == family(&observed.tree, foreground())
                || Sample::read(proc.handle.0).is_none()
            {
                result.skipped += 1;
                continue;
            }
            // The exact handle sampled above is also used to trim and measure.
            if unsafe { K32EmptyWorkingSet(proc.handle.0) }.as_bool() {
                recent.insert(*key, Instant::now());
                pending.push((apps.len(), proc, bytes));
                result.trimmed += 1;
            } else {
                result.failed += 1;
            }
        }
        apps.push(result);
    }
    if !pending.is_empty() {
        std::thread::sleep(Duration::from_millis(450));
    }
    for (index, proc, bytes) in pending {
        if let Some(after) =
            resident(proc.handle.0).filter(|_| Sample::read(proc.handle.0).is_some())
        {
            apps[index].measured += 1;
            apps[index].change_bytes += after as i64 - bytes as i64;
        }
    }
    Ok(Report {
        mode: "trim",
        before,
        after: memory().ok(),
        apps,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skip_io_spikes_and_replaced_processes_even_if_cpu_is_idle() {
        let first = Sample {
            created: 12,
            cpu: 0,
            io: 0,
        };
        let elapsed = Duration::from_millis(850);
        assert!(first.quiet_since(first, elapsed));
        for next in [
            Sample {
                io: 2 * MIB,
                ..first
            },
            Sample {
                created: 13,
                ..first
            },
            Sample {
                cpu: SECOND / 3,
                ..first
            },
        ] {
            assert!(!next.quiet_since(first, elapsed));
        }
    }

    #[test]
    fn visible_app_protects_its_helpers_but_not_unrelated_siblings() {
        let tree = [
            (21, "explorer.exe", 0),
            (42, "browser.exe", 21),
            (57, "renderer.exe", 42),
            (58, "audio.exe", 57),
            (64, "notes.exe", 21),
        ]
        .into_iter()
        .map(|(id, name, parent)| {
            (
                id,
                Entry {
                    name: name.into(),
                    parent,
                },
            )
        })
        .collect();
        assert_eq!(family(&tree, 58), family(&tree, 42));
        assert_ne!(family(&tree, 64), family(&tree, 42));
    }
}
