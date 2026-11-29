//! Windows only: sending keys, keeping the game in front, elevation, seeing the game
//! start and stop, the Edge backlight and starting with Windows.
//!
//! The panel window is WS_EX_NOACTIVATE, so touching it never activates it. WebView2
//! can still move focus on its own, so a foreground hook hands the foreground straight
//! back to the window that had it (normally the game) whenever the panel gets it.

use crate::keys::Key;
use std::sync::atomic::{AtomicIsize, AtomicU32, Ordering};
use std::sync::OnceLock;
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND};
use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY,
    KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY,
};
use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
};
use windows::Win32::UI::Shell::{DefSubclassProc, IsUserAnAdmin, SetWindowSubclass, ShellExecuteW};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsWindow, SetForegroundWindow,
    SetWindowLongPtrW, SetWindowPos, ShowWindow, EVENT_SYSTEM_FOREGROUND, GWL_EXSTYLE, HWND_TOPMOST,
    SET_WINDOW_POS_FLAGS, SWP_FRAMECHANGED, SWP_NOACTIVATE, SW_HIDE, SW_SHOWNOACTIVATE, SW_SHOWNORMAL, WINEVENT_OUTOFCONTEXT,
    WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
};

static PANEL: AtomicIsize = AtomicIsize::new(0);
static LAST_OTHER: AtomicIsize = AtomicIsize::new(0);
static OUR_PID: AtomicU32 = AtomicU32::new(0);
/// The game process we already know about, and the last other process we checked.
static GAME_PID: AtomicU32 = AtomicU32::new(0);
static NOT_GAME: AtomicU32 = AtomicU32::new(0);
static ON_GAME: OnceLock<Box<dyn Fn(u32) + Send + Sync>> = OnceLock::new();

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn is_game(exe: &str) -> bool {
    exe.to_ascii_lowercase().ends_with("starcitizen.exe")
}

/// Calls `f` with the game's process id when a Star Citizen window comes to the front.
/// Driven by the foreground hook, so it costs nothing while nothing changes.
pub fn on_game_seen(f: impl Fn(u32) + Send + Sync + 'static) {
    let _ = ON_GAME.set(Box::new(f));
}

/// Forgets the game process, so its next window counts as a new start.
pub fn forget_game() {
    GAME_PID.store(0, Ordering::SeqCst);
}

pub fn knows_game(pid: u32) {
    GAME_PID.store(pid, Ordering::SeqCst);
}

fn hwnd(v: isize) -> HWND {
    HWND(v as *mut _)
}

fn pid_of(w: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(w, Some(&mut pid)) };
    pid
}

/// Makes the panel a top-most tool window that never activates, shows it without
/// taking focus, and starts the foreground hook. Call once, from the UI thread.
/// Returns where the console ended up.
pub fn setup_panel(raw: isize, x: i32, y: i32, w: i32, h: i32) -> crate::fit::Rect {
    PANEL.store(raw, Ordering::SeqCst);
    OUR_PID.store(std::process::id(), Ordering::SeqCst);
    let win = hwnd(raw);
    unsafe {
        let ex = GetWindowLongPtrW(win, GWL_EXSTYLE) as u32;
        let ex = (ex | WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0 | WS_EX_TOPMOST.0) & !WS_EX_APPWINDOW.0;
        SetWindowLongPtrW(win, GWL_EXSTYLE, ex as isize);
        let got = move_to(win, (x, y, w, h), SWP_NOACTIVATE | SWP_FRAMECHANGED);
        // No frame at all: Windows 11 rounds corners and draws a 1px border on top-level
        // windows, even borderless ones, unless told not to.
        let no_round = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(win, DWMWA_WINDOW_CORNER_PREFERENCE, &no_round as *const _ as *const _, std::mem::size_of_val(&no_round) as u32);
        let no_border: u32 = DWMWA_COLOR_NONE;
        let _ = DwmSetWindowAttribute(win, DWMWA_BORDER_COLOR, &no_border as *const _ as *const _, 4);
        // Mouse, pen and touch each ask the window whether a press should activate it.
        let _ = SetWindowSubclass(win, Some(no_activate), 1, 0);
        let _ = ShowWindow(win, SW_SHOWNOACTIVATE);
        let fg = GetForegroundWindow();
        if pid_of(fg) != std::process::id() {
            LAST_OTHER.store(fg.0 as isize, Ordering::SeqCst);
        }
        // Out of context hooks run on this thread's message loop (Tauri's).
        let _: HWINEVENTHOOK = SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            None,
            Some(on_foreground),
            0,
            0,
            WINEVENT_OUTOFCONTEXT,
        );
        got
    }
}

/// Shows the panel again after it was hidden, without taking focus.
pub fn show_no_activate() {
    let raw = PANEL.load(Ordering::SeqCst);
    if raw != 0 {
        unsafe {
            let _ = ShowWindow(hwnd(raw), SW_SHOWNOACTIVATE);
        }
    }
}

/// Hides the panel. Showing and hiding both go straight to Windows, so the window
/// library's own idea of visibility never fights them.
pub fn hide_panel() {
    let raw = PANEL.load(Ordering::SeqCst);
    if raw != 0 {
        unsafe {
            let _ = ShowWindow(hwnd(raw), SW_HIDE);
        }
    }
}

/// One display as Windows has it: GDI name (\\.\DISPLAY2), the monitor's own name,
/// its rectangle on the desktop, and whether a touch digitizer is mapped to it.
pub struct Display {
    pub id: String,
    pub name: String,
    pub rect: (i32, i32, i32, i32),
    pub primary: bool,
    pub touch: bool,
    /// The Windows scale, in percent.
    pub scale: u32,
}

/// Every active display. Touch comes from the pointer devices Windows knows, each of
/// which Windows maps to one display (Tablet PC Settings, Setup).
pub fn displays() -> Vec<Display> {
    use windows::Win32::Foundation::{LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW};
    use windows::Win32::UI::Controls::{POINTER_DEVICE_INFO, POINTER_DEVICE_TYPE_TOUCH};
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows::Win32::UI::Input::Pointer::GetPointerDevices;
    const MONITORINFOF_PRIMARY: u32 = 1;

    unsafe extern "system" fn each(m: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> windows::core::BOOL {
        let out = unsafe { &mut *(data.0 as *mut Vec<HMONITOR>) };
        out.push(m);
        true.into()
    }
    let mut mons: Vec<HMONITOR> = Vec::new();
    let mut touch: Vec<HMONITOR> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(each), LPARAM(&mut mons as *mut _ as isize));
        let mut n = 0u32;
        if GetPointerDevices(&mut n, None).is_ok() && n > 0 {
            let mut devs = vec![POINTER_DEVICE_INFO::default(); n as usize];
            if GetPointerDevices(&mut n, Some(devs.as_mut_ptr())).is_ok() {
                touch = devs.iter().take(n as usize).filter(|d| d.pointerDeviceType == POINTER_DEVICE_TYPE_TOUCH).map(|d| d.monitor).collect();
            }
        }
    }
    let names = friendly_names();
    mons.iter()
        .filter_map(|&m| unsafe {
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if !GetMonitorInfoW(m, &mut info as *mut _ as *mut MONITORINFO).as_bool() {
                return None;
            }
            let len = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
            let id = String::from_utf16_lossy(&info.szDevice[..len]);
            let r = info.monitorInfo.rcMonitor;
            let (mut dx, mut dy) = (96u32, 96u32);
            let _ = GetDpiForMonitor(m, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
            Some(Display {
                scale: (dx * 100 + 48) / 96,
                name: names.iter().find(|(g, _)| *g == id).map(|(_, f)| f.clone()).filter(|f| !f.is_empty()).unwrap_or_else(|| id.trim_start_matches(r"\\.\").to_string()),
                id,
                rect: (r.left, r.top, r.right - r.left, r.bottom - r.top),
                primary: info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
                touch: touch.contains(&m),
            })
        })
        .collect()
}

/// GDI display name to the monitor's own name ("XENEON EDGE"), from the display config.
fn friendly_names() -> Vec<(String, String)> {
    use windows::Win32::Devices::Display::{
        DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, QueryDisplayConfig, DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
        DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_PATH_INFO, DISPLAYCONFIG_SOURCE_DEVICE_NAME,
        DISPLAYCONFIG_TARGET_DEVICE_NAME, QDC_ONLY_ACTIVE_PATHS,
    };
    use windows::Win32::Foundation::ERROR_SUCCESS;
    let s = |w: &[u16]| String::from_utf16_lossy(&w[..w.iter().position(|&c| c == 0).unwrap_or(w.len())]);
    let mut out = Vec::new();
    unsafe {
        let (mut np, mut nm) = (0u32, 0u32);
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut np, &mut nm) != ERROR_SUCCESS {
            return out;
        }
        let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); np as usize];
        let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); nm as usize];
        if QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut np, paths.as_mut_ptr(), &mut nm, modes.as_mut_ptr(), None) != ERROR_SUCCESS {
            return out;
        }
        for p in paths.iter().take(np as usize) {
            let mut src = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
            src.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
            src.header.size = std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32;
            src.header.adapterId = p.sourceInfo.adapterId;
            src.header.id = p.sourceInfo.id;
            let mut tgt = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
            tgt.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME;
            tgt.header.size = std::mem::size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32;
            tgt.header.adapterId = p.targetInfo.adapterId;
            tgt.header.id = p.targetInfo.id;
            if DisplayConfigGetDeviceInfo(&mut src.header) == 0 && DisplayConfigGetDeviceInfo(&mut tgt.header) == 0 {
                out.push((s(&src.viewGdiDeviceName), s(&tgt.monitorFriendlyDeviceName)));
            }
        }
    }
    out
}

/// Opens Windows' own "which screen is the touchscreen" setup (Tablet PC Settings, Setup).
pub fn fix_touch() -> bool {
    let op = wide("open");
    let exe = wide("MultiDigiMon.exe");
    let args = wide("-touch");
    unsafe {
        let r = ShellExecuteW(None, PCWSTR(op.as_ptr()), PCWSTR(exe.as_ptr()), PCWSTR(args.as_ptr()), PCWSTR::null(), SW_SHOWNORMAL);
        r.0 as isize > 32
    }
}

static ON_DISPLAYS: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

/// Calls `f` whenever displays are added, removed or change resolution (WM_DISPLAYCHANGE).
pub fn on_display_change(f: impl Fn() + Send + Sync + 'static) {
    let _ = ON_DISPLAYS.set(Box::new(f));
}

/// Re-applies size and top-most, for when the display layout changes. Returns where the
/// console ended up, or None before the console exists.
pub fn place(x: i32, y: i32, w: i32, h: i32) -> Option<crate::fit::Rect> {
    let raw = PANEL.load(Ordering::SeqCst);
    (raw != 0).then(|| move_to(hwnd(raw), (x, y, w, h), SWP_NOACTIVATE))
}

/// Moves the panel, top-most, to exactly `r`, also when that means another display scale
/// (see fit.rs).
fn move_to(win: HWND, r: crate::fit::Rect, flags: SET_WINDOW_POS_FLAGS) -> crate::fit::Rect {
    crate::fit::settle(r, |(x, y, w, h)| unsafe {
        let _ = SetWindowPos(win, Some(HWND_TOPMOST), x, y, w, h, flags);
        let mut got = windows::Win32::Foundation::RECT::default();
        let _ = GetWindowRect(win, &mut got);
        (got.left, got.top, got.right - got.left, got.bottom - got.top)
    })
}

const WM_MOUSEACTIVATE: u32 = 0x0021;
const WM_DISPLAYCHANGE: u32 = 0x007E;
const WM_POINTERACTIVATE: u32 = 0x024B;
const MA_NOACTIVATE: isize = 3;
const PA_NOACTIVATE: isize = 3;

unsafe extern "system" fn no_activate(w: HWND, msg: u32, wp: WPARAM, lp: LPARAM, _id: usize, _data: usize) -> LRESULT {
    match msg {
        WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE),
        WM_POINTERACTIVATE => LRESULT(PA_NOACTIVATE),
        WM_DISPLAYCHANGE => {
            if let Some(f) = ON_DISPLAYS.get() {
                f();
            }
            unsafe { DefSubclassProc(w, msg, wp, lp) }
        }
        _ => unsafe { DefSubclassProc(w, msg, wp, lp) },
    }
}

unsafe extern "system" fn on_foreground(
    _hook: HWINEVENTHOOK,
    _event: u32,
    w: HWND,
    _id_object: i32,
    _id_child: i32,
    _thread: u32,
    _time: u32,
) {
    if w.0.is_null() {
        return;
    }
    if pid_of(w) == OUR_PID.load(Ordering::SeqCst) {
        // We got the foreground (WebView2 moved focus): give it back.
        let prev = hwnd(LAST_OTHER.load(Ordering::SeqCst));
        if !prev.0.is_null() && unsafe { IsWindow(Some(prev)) }.as_bool() {
            let _ = unsafe { SetForegroundWindow(prev) };
        }
    } else {
        LAST_OTHER.store(w.0 as isize, Ordering::SeqCst);
        let pid = pid_of(w);
        if pid != GAME_PID.load(Ordering::SeqCst) && pid != NOT_GAME.load(Ordering::SeqCst) {
            if exe_of_pid(pid).is_some_and(|e| is_game(&e)) {
                GAME_PID.store(pid, Ordering::SeqCst);
                if let Some(f) = ON_GAME.get() {
                    f(pid);
                }
            } else {
                NOT_GAME.store(pid, Ordering::SeqCst);
            }
        }
    }
}

/// The running Star Citizen process, found with one process snapshot (used once at start).
pub fn find_game() -> Option<u32> {
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut found = None;
        if Process32FirstW(snap, &mut e).is_ok() {
            loop {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                if String::from_utf16_lossy(&e.szExeFile[..len]).eq_ignore_ascii_case("StarCitizen.exe") {
                    found = Some(e.th32ProcessID);
                    break;
                }
                if Process32NextW(snap, &mut e).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
        found
    }
}

/// CPU time (in 100 ns ticks) and working set (bytes) of this app and the WebView2
/// processes under it, summed. Only read while the performance overlay is open.
pub fn usage() -> (u64, u64) {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    let ours = std::process::id();
    let mut pairs = Vec::new();
    unsafe {
        if let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            if Process32FirstW(snap, &mut e).is_ok() {
                loop {
                    pairs.push((e.th32ProcessID, e.th32ParentProcessID));
                    if Process32NextW(snap, &mut e).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
    }
    let tree = crate::family::family(ours, &pairs);
    let ticks = |t: FILETIME| (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime);
    let (mut cpu, mut mem) = (0u64, 0u64);
    for pid in tree {
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { continue };
            let (mut c, mut x, mut k, mut u) = Default::default();
            if GetProcessTimes(h, &mut c, &mut x, &mut k, &mut u).is_ok() {
                cpu += ticks(k) + ticks(u);
            }
            let mut m = PROCESS_MEMORY_COUNTERS { cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32, ..Default::default() };
            if GetProcessMemoryInfo(h, &mut m, m.cb).is_ok() {
                mem += m.WorkingSetSize as u64;
            }
            let _ = CloseHandle(h);
        }
    }
    (cpu, mem)
}

/// Blocks until the process exits. False if Windows would not let us wait on it.
pub fn wait_exit(pid: u32) -> bool {
    use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE};
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) else { return false };
        WaitForSingleObject(h, INFINITE);
        let _ = CloseHandle(h);
        true
    }
}

/// True while a process with this id is still running.
pub fn alive(pid: u32) -> bool {
    use windows::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    const STILL_ACTIVE: u32 = 259;
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return false };
        let mut code = 0u32;
        let ok = GetExitCodeProcess(h, &mut code).is_ok();
        let _ = CloseHandle(h);
        ok && code == STILL_ACTIVE
    }
}

/// Reads the backlight (VCP 0x10) of the display under the rectangle over DDC/CI and,
/// with `level`, sets it. Returns the level it had, or None when the display does not
/// answer DDC/CI.
pub fn backlight(x: i32, y: i32, w: i32, h: i32, level: Option<u32>) -> Option<u32> {
    use windows::Win32::Devices::Display::{
        DestroyPhysicalMonitors, GetNumberOfPhysicalMonitorsFromHMONITOR, GetPhysicalMonitorsFromHMONITOR,
        GetVCPFeatureAndVCPFeatureReply, SetVCPFeature, PHYSICAL_MONITOR,
    };
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTONULL};
    unsafe {
        let mon = MonitorFromPoint(POINT { x: x + w / 2, y: y + h / 2 }, MONITOR_DEFAULTTONULL);
        if mon.is_invalid() {
            return None;
        }
        let mut n = 0u32;
        GetNumberOfPhysicalMonitorsFromHMONITOR(mon, &mut n).ok()?;
        if n == 0 {
            return None;
        }
        let mut mons = vec![PHYSICAL_MONITOR::default(); n as usize];
        GetPhysicalMonitorsFromHMONITOR(mon, &mut mons).ok()?;
        let pm = mons[0].hPhysicalMonitor;
        let (mut cur, mut max) = (0u32, 0u32);
        let mut ok = GetVCPFeatureAndVCPFeatureReply(pm, 0x10, None, &mut cur, Some(&mut max)) != 0;
        if let Some(l) = level {
            ok = SetVCPFeature(pm, 0x10, l) != 0;
        }
        let _ = DestroyPhysicalMonitors(&mons);
        ok.then_some(cur)
    }
}

/// Whether the app runs from its MSIX package (the Microsoft Store copy). Windows then keeps
/// HKCU writes inside the package and the Store does the updates.
pub fn packaged() -> bool {
    static PACKAGED: OnceLock<bool> = OnceLock::new();
    *PACKAGED.get_or_init(|| {
        use windows::Win32::Foundation::APPMODEL_ERROR_NO_PACKAGE;
        use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
        let mut len = 0u32;
        unsafe { GetCurrentPackageFullName(&mut len, None) != APPMODEL_ERROR_NO_PACKAGE }
    })
}

/// The startup task the package declares (msix/AppxManifest.xml).
const STARTUP_TASK: &str = "EdgeCockpit";

/// Whether Windows started the packaged app at sign-in. A startup task passes no arguments,
/// so this stands in for --background.
pub fn started_at_signin() -> bool {
    use windows::ApplicationModel::Activation::ActivationKind;
    use windows::ApplicationModel::AppInstance;
    packaged()
        && in_winrt(|| AppInstance::GetActivatedEventArgs().and_then(|a| a.Kind()).is_ok_and(|k| k == ActivationKind::StartupTask))
}

/// Runs WinRT calls on their own multithreaded thread, so blocking on them never stalls the UI thread.
fn in_winrt<T: Send + Default + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    std::thread::spawn(move || {
        use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
        let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
        f()
    })
    .join()
    .unwrap_or_default()
}

/// The packaged app's startup task on or off. Off in Settings > Apps > Startup stays off.
fn set_startup_task(on: bool) -> bool {
    use windows::core::HSTRING;
    use windows::ApplicationModel::{StartupTask, StartupTaskState};
    in_winrt(move || {
        let Ok(task) = StartupTask::GetAsync(&HSTRING::from(STARTUP_TASK)).and_then(|op| op.join()) else { return false };
        if on {
            task.RequestEnableAsync()
                .and_then(|op| op.join())
                .is_ok_and(|s| s == StartupTaskState::Enabled || s == StartupTaskState::EnabledByPolicy)
        } else {
            task.Disable().is_ok()
        }
    })
}

/// Starts the app hidden at sign-in (HKCU Run, or the package's startup task), or stops doing so.
pub fn set_autostart(on: bool) -> bool {
    if packaged() {
        return set_startup_task(on);
    }
    use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    use windows::Win32::System::Registry::{RegDeleteKeyValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};
    let key = wide(r"Software\Microsoft\Windows\CurrentVersion\Run");
    let name = wide("Edge Cockpit");
    unsafe {
        if on {
            let Ok(exe) = std::env::current_exe() else { return false };
            let val = wide(&format!("\"{}\" --background", exe.to_string_lossy()));
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                PCWSTR(key.as_ptr()),
                PCWSTR(name.as_ptr()),
                REG_SZ.0,
                Some(val.as_ptr() as *const _),
                (val.len() * 2) as u32,
            )
            .is_ok()
        } else {
            let r = RegDeleteKeyValueW(HKEY_CURRENT_USER, PCWSTR(key.as_ptr()), PCWSTR(name.as_ptr()));
            r.is_ok() || r == ERROR_FILE_NOT_FOUND
        }
    }
}

/// A variable in the user's environment (HKCU\\Environment), as setx writes it.
pub fn user_env(name: &str) -> Option<String> {
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let key = wide("Environment");
    let val = wide(name);
    let mut buf = [0u16; 256];
    let mut len = (buf.len() * 2) as u32;
    unsafe {
        RegGetValueW(HKEY_CURRENT_USER, PCWSTR(key.as_ptr()), PCWSTR(val.as_ptr()), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as *mut _), Some(&mut len)).ok().ok()?;
    }
    let n = (len as usize / 2).saturating_sub(1).min(buf.len());
    Some(String::from_utf16_lossy(&buf[..n]))
}

/// Sets (or, with None, removes) a variable in the user's environment and tells running
/// programs, as setx does. The RSI Launcher passes it on to the game once it restarts.
pub fn set_user_env(name: &str, value: Option<&str>) -> bool {
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, LPARAM, WPARAM};
    use windows::Win32::System::Registry::{RegDeleteKeyValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};
    use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE};
    let key = wide("Environment");
    let n = wide(name);
    let ok = unsafe {
        match value {
            Some(v) => {
                let v = wide(v);
                RegSetKeyValueW(HKEY_CURRENT_USER, PCWSTR(key.as_ptr()), PCWSTR(n.as_ptr()), REG_SZ.0, Some(v.as_ptr() as *const _), (v.len() * 2) as u32).is_ok()
            }
            None => {
                let r = RegDeleteKeyValueW(HKEY_CURRENT_USER, PCWSTR(key.as_ptr()), PCWSTR(n.as_ptr()));
                r.is_ok() || r == ERROR_FILE_NOT_FOUND
            }
        }
    };
    if ok {
        unsafe {
            let _ = SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, WPARAM(0), LPARAM(key.as_ptr() as isize), SMTO_ABORTIFHUNG, 2000, None);
        }
    }
    ok
}

/// Whether the user environment can be written for other programs: a packaged app on
/// Windows 10 writes it into its own copy (the manifest's exception needs Windows 11).
pub fn user_env_shared() -> bool {
    !packaged() || nt_version_value("CurrentBuildNumber").and_then(|b| b.parse::<u32>().ok()).is_some_and(|b| b >= 22000)
}

/// The exe name of the window in front, e.g. "StarCitizen.exe".
pub fn foreground_exe() -> Option<String> {
    unsafe {
        let w = GetForegroundWindow();
        if w.0.is_null() {
            return None;
        }
        exe_of_pid(pid_of(w))
    }
}

fn exe_of_pid(pid: u32) -> Option<String> {
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(h);
        ok.then(|| String::from_utf16_lossy(&buf[..len as usize]))
    }
}

/// When the panel took the foreground anyway, hand it back before sending keys,
/// since SendInput types into whatever is in front.
pub fn restore_game_focus() {
    unsafe {
        let fg = GetForegroundWindow();
        if !fg.0.is_null() && pid_of(fg) == std::process::id() {
            let prev = hwnd(LAST_OTHER.load(Ordering::SeqCst));
            if !prev.0.is_null() {
                let _ = SetForegroundWindow(prev);
            }
        }
    }
}

fn event(k: Key, up: bool) -> INPUT {
    let mut flags = KEYEVENTF_SCANCODE;
    if k.extended {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    if up {
        flags |= KEYEVENTF_KEYUP;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: VIRTUAL_KEY(0), wScan: k.scan, dwFlags: KEYBD_EVENT_FLAGS(flags.0), time: 0, dwExtraInfo: 0 },
        },
    }
}

/// Sends key downs (in order) or key ups (in reverse). Fails when Windows blocks the
/// input, which happens when the game runs as administrator and the panel does not.
pub fn send(keys: &[Key], up: bool) -> Result<(), String> {
    let mut inputs: Vec<INPUT> = keys.iter().map(|k| event(*k, up)).collect();
    if up {
        inputs.reverse();
    }
    let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize == inputs.len() {
        Ok(())
    } else {
        Err("blocked".into())
    }
}

/// Turns the mouse wheel by `clicks` notches (positive is away from you). Star Citizen
/// reads the wheel for the speed limiter, mining laser power and beam spacing.
pub fn wheel(clicks: i32) -> Result<(), String> {
    let n = clicks.unsigned_abs().min(20) as usize;
    let step = if clicks > 0 { 120 } else { -120 };
    let one = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: step as _, dwFlags: MOUSEEVENTF_WHEEL, time: 0, dwExtraInfo: 0 } },
    };
    let inputs = vec![one; n];
    let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize == inputs.len() {
        Ok(())
    } else {
        Err("blocked".into())
    }
}

pub fn is_elevated() -> bool {
    unsafe { IsUserAnAdmin() }.as_bool()
}

/// Starts this exe again as administrator (Windows asks first). True if it started.
pub fn relaunch_elevated() -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let file = wide(&exe.to_string_lossy());
    let verb = wide("runas");
    let args = wide("--elevated");
    let r = unsafe {
        ShellExecuteW(None, PCWSTR(verb.as_ptr()), PCWSTR(file.as_ptr()), PCWSTR(args.as_ptr()), PCWSTR::null(), SW_SHOWNORMAL)
    };
    r.0 as isize > 32
}

/// Opens a web page in the default browser.
pub fn open_url(url: &str) -> bool {
    let file = wide(url);
    let verb = wide("open");
    let r = unsafe { ShellExecuteW(None, PCWSTR(verb.as_ptr()), PCWSTR(file.as_ptr()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    r.0 as isize > 32
}

/// True when the window in front runs as administrator. Windows silently drops keys
/// sent to it from a normal process, so the panel says so instead.
pub fn foreground_elevated() -> bool {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows::Win32::System::Threading::{OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return false;
        }
        let Ok(proc_) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid_of(fg)) else { return false };
        let mut token = HANDLE::default();
        let mut elevated = false;
        if OpenProcessToken(proc_, TOKEN_QUERY, &mut token).is_ok() {
            let mut e = TOKEN_ELEVATION::default();
            let mut len = 0u32;
            if GetTokenInformation(token, TokenElevation, Some(&mut e as *mut _ as *mut _), std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut len).is_ok() {
                elevated = e.TokenIsElevated != 0;
            }
            let _ = CloseHandle(token);
        }
        let _ = CloseHandle(proc_);
        elevated
    }
}

/// A string value under HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion.
fn nt_version_value(name: &str) -> Option<String> {
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, REG_DWORD, REG_VALUE_TYPE, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
    let key = wide(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
    let val = wide(name);
    let mut buf = [0u16; 128];
    let mut len = (buf.len() * 2) as u32;
    let mut kind = REG_VALUE_TYPE::default();
    unsafe {
        RegGetValueW(HKEY_LOCAL_MACHINE, PCWSTR(key.as_ptr()), PCWSTR(val.as_ptr()), RRF_RT_REG_SZ | RRF_RT_REG_DWORD, Some(&mut kind as *mut _), Some(buf.as_mut_ptr() as *mut _), Some(&mut len as *mut _)).ok().ok()?;
    }
    if kind == REG_DWORD {
        return Some(u32::from_le_bytes([buf[0] as u8, (buf[0] >> 8) as u8, buf[1] as u8, (buf[1] >> 8) as u8]).to_string());
    }
    let n = (len as usize / 2).min(buf.len());
    Some(String::from_utf16_lossy(&buf[..n]).trim_end_matches('\0').to_string())
}

/// Windows as a bug report wants it: "Windows 11 24H2 (build 26100.2314)".
pub fn windows_version() -> String {
    let build = nt_version_value("CurrentBuildNumber").unwrap_or_default();
    // ProductName still says Windows 10 on 11; the build tells them apart.
    let name = if build.parse::<u32>().is_ok_and(|b| b >= 22000) { "Windows 11" } else { "Windows 10" };
    let release = nt_version_value("DisplayVersion").unwrap_or_default();
    let ubr = nt_version_value("UBR").map(|u| format!(".{u}")).unwrap_or_default();
    format!("{name} {release} (build {build}{ubr})").replace("  ", " ")
}

/// The game window when it is the one in front (or was, just before the panel took the
/// foreground), for the one-tap signature read.
fn game_window() -> Option<HWND> {
    let game = GAME_PID.load(Ordering::SeqCst);
    unsafe {
        let mut w = GetForegroundWindow();
        if !w.0.is_null() && pid_of(w) == std::process::id() {
            w = hwnd(LAST_OTHER.load(Ordering::SeqCst));
        }
        if w.0.is_null() || !IsWindow(Some(w)).as_bool() {
            return None;
        }
        let pid = pid_of(w);
        (pid != 0 && (pid == game || exe_of_pid(pid).is_some_and(|e| is_game(&e)))).then_some(w)
    }
}

/// One copy of the scan strip from the screen where the game window is (only that strip,
/// a few hundred kilobytes; the game is not touched or paused). (picture, game height).
pub fn grab_scan_strip() -> Option<(crate::scan::Img, i32, i32)> {
    use windows::Win32::Foundation::{POINT, RECT};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, ClientToScreen, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetClientRect;
    let w = game_window()?;
    unsafe {
        let mut rc = RECT::default();
        GetClientRect(w, &mut rc).ok()?;
        let (cw, ch) = (rc.right - rc.left, rc.bottom - rc.top);
        if cw < 320 || ch < 240 {
            return None;
        }
        let mut origin = POINT::default();
        let _ = ClientToScreen(w, &mut origin);
        let (x, y, sw, sh) = crate::scan::band(cw, ch);
        let screen = GetDC(None);
        let mem = CreateCompatibleDC(Some(screen));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: sw,
                biHeight: -sh, // top-down rows
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let out = match CreateDIBSection(Some(mem), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(bmp) if !bits.is_null() => {
                let old = SelectObject(mem, bmp.into());
                let ok = BitBlt(mem, 0, 0, sw, sh, Some(screen), origin.x + x, origin.y + y, SRCCOPY).is_ok();
                let img = ok.then(|| {
                    let raw = std::slice::from_raw_parts(bits as *const u8, (sw * sh * 4) as usize);
                    let px = raw.as_chunks::<4>().0.iter().map(|p| [p[2], p[1], p[0]]).collect();
                    crate::scan::Img { w: sw as usize, h: sh as usize, px }
                });
                SelectObject(mem, old);
                let _ = DeleteObject(bmp.into());
                img
            }
            _ => None,
        };
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);
        out.map(|i| (i, cw, ch))
    }
}

/// The lines of text in a picture, read by the text recognition built into Windows (the one
/// Snipping Tool uses; nothing to download). Each line's vertical middle and its text; none
/// when Windows has no recogniser for the user's languages or English.
pub fn read_text(g: &crate::scan::Gray) -> Vec<crate::scan::Line> {
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Security::Cryptography::CryptographicBuffer;
    let run = || -> windows::core::Result<Vec<crate::scan::Line>> {
        // One engine per thread, kept: making one costs more than a read.
        thread_local!(static ENGINE: std::cell::OnceCell<Option<OcrEngine>> = const { std::cell::OnceCell::new() });
        let engine = ENGINE
            .with(|e| {
                e.get_or_init(|| {
                    OcrEngine::TryCreateFromUserProfileLanguages()
                        .or_else(|_| OcrEngine::TryCreateFromLanguage(&Language::CreateLanguage(&"en-US".into())?))
                        .ok()
                })
                .clone()
            })
            .ok_or_else(windows::core::Error::empty)?;
        let bgra: Vec<u8> = g.px.iter().flat_map(|&v| [v, v, v, 255]).collect();
        let buf = CryptographicBuffer::CreateFromByteArray(&bgra)?;
        let bmp = SoftwareBitmap::CreateCopyFromBuffer(&buf, BitmapPixelFormat::Bgra8, g.w as i32, g.h as i32)?;
        let mut out = Vec::new();
        for line in engine.RecognizeAsync(&bmp)?.join()?.Lines()? {
            let (mut text, mut top, mut bottom) = (String::new(), f32::MAX, 0f32);
            for word in line.Words()? {
                text.push_str(&word.Text()?.to_string_lossy());
                let r = word.BoundingRect()?;
                top = top.min(r.Y);
                bottom = bottom.max(r.Y + r.Height);
            }
            out.push(((top + bottom) / 2.0, text));
        }
        Ok(out)
    };
    run().unwrap_or_default()
}

// TEMPORARY (removed before merge): reads real screenshots with Windows' recogniser.
#[cfg(test)]
mod scan_eval {
    #[test]
    #[ignore]
    fn scan_eval() {
        let dir = std::env::var("SCAN_FIXTURES").unwrap();
        let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "band")).collect();
        names.sort();
        let (mut right, mut wrong, mut total) = (0, 0, 0);
        for p in names {
            let b = std::fs::read(&p).unwrap();
            let u = |i: usize| u32::from_le_bytes(b[i..i + 4].try_into().unwrap()) as usize;
            let (w, h, cw, ch) = (u(0), u(4), u(8), u(12));
            let px = b[16..].chunks(3).map(|c| [c[0], c[1], c[2]]).collect();
            let img = crate::scan::Img { w, h, px };
            let truth: u32 = p.file_stem().unwrap().to_string_lossy().split('_').nth(1).unwrap().parse().unwrap_or(0);
            let t = std::time::Instant::now();
            let show = |g: &crate::scan::Gray| {
                let t = std::time::Instant::now();
                let l = super::read_text(g);
                println!("    look {}x{} {:.0} ms {:?}", g.w, g.h, t.elapsed().as_secs_f32() * 1000.0, l);
                l
            };
            let o = crate::scan::read_band(&img, cw as i32, ch as i32, &show, |v| !crate::scan::fits(v).is_empty());
            let ms = t.elapsed().as_secs_f32() * 1000.0;
            let verdict = match o {
                crate::scan::Outcome::Value { value, .. } if value == truth => { right += 1; "RIGHT" }
                crate::scan::Outcome::Value { .. } => { wrong += 1; "WRONG" }
                _ => "-",
            };
            if truth > 0 { total += 1; }
            println!("{} truth {truth} -> {o:?} {verdict} ({ms:.0} ms)", p.display());
        }
        println!("RESULT right {right} of {total}, wrong {wrong}");
    }
}
