//! Linux only: a window that never takes the focus, Star Citizen under Wine (its folders and
//! its process), the desktop's displays, starting at sign-in, and the app's own usage.
//!
//! On Wayland the console is a layer surface, the kind panels and docks are, with no keyboard
//! interactivity: the compositor puts it on the display it asks for and never gives it the focus.
//! GNOME has no layer surfaces, so there the console goes through X11, as a dock window that
//! takes no input focus.

use crate::fit::Rect;
use gtk::gdk;
use gtk::prelude::*;
use gtk_layer_shell::{Edge, KeyboardMode, Layer, LayerShell};
use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::WebviewWindow;

// ---- The game's folders ----

/// Folders where a Wine prefix often sits, one per folder inside: launchers make their own.
const PREFIX_SHELVES: &[&str] = &[
    "Games",
    "Games/umu",
    "Games/Heroic/Prefixes",
    "Games/Heroic/Prefixes/default",
    "Faugus",
    ".local/share/bottles/bottles",
    ".var/app/com.usebottles.bottles/data/bottles/bottles",
];
/// Steam's prefixes: compatdata/<app id>/pfx.
const STEAM_SHELVES: &[&str] = &[
    ".local/share/Steam/steamapps/compatdata",
    ".steam/steam/steamapps/compatdata",
    ".var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps/compatdata",
];

fn folders(dir: &Path) -> Vec<PathBuf> {
    let Ok(rd) = fs::read_dir(dir) else { return vec![] };
    let mut out: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    out.sort();
    out
}

/// The folders the Linux Users Group's helper was told about: each of its .conf files holds one
/// path, a prefix or the game's own folder.
fn lug_folders(config: &Path) -> Vec<PathBuf> {
    let Ok(rd) = fs::read_dir(config.join("starcitizen-lug")) else { return vec![] };
    rd.flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "conf"))
        .filter(|e| e.metadata().is_ok_and(|m| m.len() < 8192))
        .filter_map(|e| fs::read_to_string(e.path()).ok())
        .map(|s| PathBuf::from(s.trim()))
        .filter(|p| p.is_absolute() && p.is_dir())
        .collect()
}

/// Every folder that may hold Star Citizen's channels, from the usual Wine prefixes: `roots` are
/// the game's folders on a Windows drive.
fn game_roots(home: &Path, config: &Path, prefix: Option<PathBuf>, roots: &[&str]) -> Vec<PathBuf> {
    let lug = lug_folders(config);
    let mut prefixes: Vec<PathBuf> = prefix.into_iter().chain(lug.iter().cloned()).collect();
    prefixes.push(home.join(".wine"));
    prefixes.extend(PREFIX_SHELVES.iter().flat_map(|s| folders(&home.join(s))));
    prefixes.extend(STEAM_SHELVES.iter().flat_map(|s| folders(&home.join(s))).map(|p| p.join("pfx")));
    let mut seen = HashSet::new();
    lug.into_iter()
        .chain(prefixes.iter().flat_map(|p| {
            let drive = p.join("drive_c");
            roots.iter().map(move |r| drive.join(r.replace('\\', "/")))
        }))
        .filter(|p| p.is_dir() && seen.insert(p.clone()))
        .collect()
}

fn env_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute())
}

fn config_dir() -> Option<PathBuf> {
    env_dir("XDG_CONFIG_HOME").or_else(|| Some(env_dir("HOME")?.join(".config")))
}

/// The game's folders (…/StarCitizen) this player has.
pub fn installs(roots: &[&str]) -> Vec<PathBuf> {
    let (Some(home), Some(config)) = (env_dir("HOME"), config_dir()) else { return vec![] };
    game_roots(&home, &config, env_dir("WINEPREFIX"), roots)
}

// ---- The game's process ----

const PROC: &str = "/proc";

/// The game's own exe in a command line, as Wine writes it: C:\…\Bin64\StarCitizen.exe first, or
/// after the loader. The launcher and the anti-cheat's starter have other names.
fn game_arg(cmdline: &[u8]) -> Option<String> {
    cmdline
        .split(|b| *b == 0)
        .take(3)
        .map(|a| String::from_utf8_lossy(a).into_owned())
        .find(|a| a.rsplit(['\\', '/']).next().is_some_and(|n| n.eq_ignore_ascii_case("StarCitizen.exe")))
}

fn is_game(proc: &Path, pid: u32) -> bool {
    fs::read(proc.join(pid.to_string()).join("cmdline")).is_ok_and(|c| game_arg(&c).is_some())
}

fn pids(proc: &Path) -> Vec<u32> {
    let Ok(rd) = fs::read_dir(proc) else { return vec![] };
    rd.flatten().filter_map(|e| e.file_name().to_str()?.parse().ok()).collect()
}

/// The running Star Citizen process, if there is one.
pub fn find_game() -> Option<u32> {
    let proc = Path::new(PROC);
    pids(proc).into_iter().find(|p| is_game(proc, *p))
}

/// True while this process is still the game.
pub fn alive(pid: u32) -> bool {
    is_game(Path::new(PROC), pid)
}

/// The Linux path of the exe the game runs from: the file mapped into it, or its Windows path
/// looked up in its prefix.
fn exe_in(proc: &Path, pid: u32) -> Option<PathBuf> {
    let dir = proc.join(pid.to_string());
    let mapped = fs::read_to_string(dir.join("maps")).ok().and_then(|m| {
        m.lines()
            .filter_map(|l| l.find('/').map(|at| &l[at..]))
            .find(|p| p.rsplit('/').next().is_some_and(|n| n.eq_ignore_ascii_case("StarCitizen.exe")))
            .map(PathBuf::from)
    });
    mapped.or_else(|| {
        let arg = game_arg(&fs::read(dir.join("cmdline")).ok()?)?;
        if arg.starts_with('/') {
            return Some(PathBuf::from(arg));
        }
        let (drive, rest) = arg.split_once(':')?;
        let env = fs::read(dir.join("environ")).ok()?;
        let prefix = env.split(|b| *b == 0).find_map(|v| v.strip_prefix(b"WINEPREFIX="))?;
        let drives = PathBuf::from(String::from_utf8_lossy(prefix).into_owned()).join("dosdevices");
        Some(drives.join(format!("{}:", drive.to_ascii_lowercase())).join(rest.replace('\\', "/").trim_start_matches('/')))
    })
}

/// The channel folder the running game uses. Looked up once for each start of the game: its list
/// of mapped files is long.
pub fn channel_of(pid: u32) -> Option<PathBuf> {
    static LAST: Mutex<Option<(u32, PathBuf)>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap();
    if let Some((_, c)) = last.as_ref().filter(|(p, _)| *p == pid) {
        return Some(c.clone());
    }
    let found = exe_in(Path::new(PROC), pid).and_then(|e| crate::game::channel_from_exe(&e.to_string_lossy()))?;
    *last = Some((pid, found.clone()));
    Some(found)
}

// ---- The app's own usage ----

/// Parent process and CPU ticks from /proc/<pid>/stat. The name in it may hold spaces and brackets.
fn stat(line: &str) -> Option<(u32, u64)> {
    let f: Vec<&str> = line.rsplit_once(')')?.1.split_whitespace().collect();
    Some((f.get(1)?.parse().ok()?, f.get(11)?.parse::<u64>().ok()? + f.get(12)?.parse::<u64>().ok()?))
}

/// Memory of a process in kB, its share of what it has in common with others.
fn pss(rollup: &str) -> Option<u64> {
    rollup.lines().find_map(|l| l.strip_prefix("Pss:"))?.split_whitespace().next()?.parse().ok()
}

/// CPU time (in 100 ns ticks) and memory (bytes) of this app and the web engine's processes
/// under it, summed. Only read while the performance overlay is open.
pub fn usage() -> (u64, u64) {
    let proc = Path::new(PROC);
    let read = |pid: u32, f: &str| fs::read_to_string(proc.join(pid.to_string()).join(f)).ok();
    let all: Vec<(u32, u32, u64)> = pids(proc).into_iter().filter_map(|p| stat(&read(p, "stat")?).map(|(up, t)| (p, up, t))).collect();
    let pairs: Vec<(u32, u32)> = all.iter().map(|(p, up, _)| (*p, *up)).collect();
    let tree = crate::family::family(std::process::id(), &pairs);
    // Linux counts CPU time in hundredths of a second for programs, whatever the kernel's own rate.
    let cpu = all.iter().filter(|(p, _, _)| tree.contains(p)).map(|(_, _, t)| t * 100_000).sum();
    let mem = tree.iter().filter_map(|p| pss(&read(*p, "smaps_rollup")?)).sum::<u64>() * 1024;
    (cpu, mem)
}

// ---- The window ----

/// Before GTK starts: GNOME has no layer surfaces, and a plain Wayland window can neither pick
/// its display nor refuse the focus. An X11 window can do both.
pub fn pick_backend() {
    let has = |k: &str| std::env::var_os(k).is_some_and(|v| !v.is_empty());
    let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
    if needs_x11(&desktop, has("GDK_BACKEND"), has("DISPLAY")) {
        // Nothing else runs yet, so no other thread can be reading the environment.
        std::env::set_var("GDK_BACKEND", "x11");
    }
}

fn needs_x11(desktop: &str, chosen: bool, x11: bool) -> bool {
    !chosen && x11 && desktop.split(':').any(|d| d.eq_ignore_ascii_case("GNOME"))
}

/// Runs `f` on the UI thread, where GTK lives, and waits for its answer. None when the app is closing.
fn on_ui<T: Send + 'static>(w: &WebviewWindow, f: impl FnOnce(&WebviewWindow) -> T + Send + 'static) -> Option<T> {
    if gtk::is_initialized_main_thread() {
        return Some(f(w));
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let w2 = w.clone();
    w.run_on_main_thread(move || drop(tx.send(f(&w2)))).ok()?;
    rx.recv_timeout(Duration::from_secs(3)).ok()
}

/// One display as the desktop has it.
#[derive(Clone, Debug, PartialEq)]
pub struct Display {
    /// The monitor's name, numbered when two share it.
    pub id: String,
    pub name: String,
    pub rect: Rect,
    pub primary: bool,
    pub scale: u32,
}

/// Names for `ids`, in order, with the second of a kind numbered: two of the same monitor, or
/// monitors that give no name.
fn numbered(names: &[String]) -> Vec<String> {
    names
        .iter()
        .enumerate()
        .map(|(i, n)| match names[..i].iter().filter(|m| *m == n).count() {
            0 => n.clone(),
            c => format!("{n} ({})", c + 1),
        })
        .collect()
}

fn monitors() -> Vec<(gdk::Monitor, Display)> {
    let Some(d) = gdk::Display::default() else { return vec![] };
    let mons: Vec<gdk::Monitor> = (0..d.n_monitors()).filter_map(|i| d.monitor(i)).collect();
    let names: Vec<String> = mons
        .iter()
        .map(|m| m.model().map(|s| s.trim().to_string()).filter(|s| !s.is_empty() && s != "Unknown").unwrap_or_else(|| "Display".into()))
        .collect();
    // Wayland names no main display. The one at the top left stands in for it.
    let main = d.primary_monitor().and_then(|p| mons.iter().position(|m| *m == p)).unwrap_or_else(|| {
        let at = |m: &gdk::Monitor| (m.geometry().x().abs() + m.geometry().y().abs(), m.geometry().x());
        (0..mons.len()).min_by_key(|i| at(&mons[*i])).unwrap_or(0)
    });
    let ids = numbered(&names);
    mons.into_iter()
        .zip(ids)
        .enumerate()
        .map(|(i, (m, id))| {
            let (g, s) = (m.geometry(), m.scale_factor());
            let rect = (g.x() * s, g.y() * s, g.width() * s, g.height() * s);
            (m, Display { name: id.clone(), id, rect, primary: i == main, scale: s as u32 * 100 })
        })
        .collect()
}

/// Every display.
pub fn displays(w: &WebviewWindow) -> Vec<Display> {
    on_ui(w, |_| monitors().into_iter().map(|(_, d)| d).collect()).unwrap_or_default()
}

/// Makes the console a window that never takes the focus. Call once, on the UI thread, before
/// it first shows.
pub fn setup_panel(w: &WebviewWindow) -> tauri::Result<()> {
    let g = w.gtk_window()?;
    unfocusable(&g, "edge-cockpit");
    if g.is_layer_window() {
        for e in SIDES {
            g.set_anchor(e, true);
        }
    }
    let (h, seen) = (w.clone(), std::cell::Cell::new((0, 0)));
    // The compositor sizes a layer surface after it is placed, so the console's size is known then.
    g.connect_size_allocate(move |g, a| {
        let s = g.scale_factor();
        let got = (a.width() * s, a.height() * s);
        if seen.replace(got) != got {
            crate::resized(&h, got);
        }
    });
    Ok(())
}

const SIDES: [Edge; 4] = [Edge::Left, Edge::Top, Edge::Right, Edge::Bottom];

/// Turns a window that doesn't show yet into one the focus never goes to.
fn unfocusable(g: &gtk::ApplicationWindow, name: &str) {
    g.hide();
    // Both a layer surface and a window's type are settled when GTK makes the window itself.
    g.unrealize();
    g.set_accept_focus(false);
    g.set_focus_on_map(false);
    if gtk_layer_shell::is_supported() {
        g.init_layer_shell();
        g.set_namespace(name);
        g.set_layer(Layer::Top);
        g.set_keyboard_mode(KeyboardMode::None);
        // The whole display, a desktop panel's space included.
        g.set_exclusive_zone(-1);
    } else {
        g.set_type_hint(gdk::WindowTypeHint::Dock);
        g.set_keep_above(true);
        g.stick();
    }
}

/// Puts the console on the display at `r`, filling it.
pub fn place(w: &WebviewWindow, r: Rect) {
    on_ui(w, move |w| {
        let Ok(g) = w.gtk_window() else { return };
        let Some((m, d)) = monitors().into_iter().find(|(_, d)| d.rect == r) else { return };
        if g.is_layer_window() {
            for e in SIDES {
                g.set_anchor(e, true);
                g.set_layer_shell_margin(e, 0);
            }
            g.set_size_request(-1, -1);
            if g.monitor().as_ref() != Some(&m) {
                g.set_monitor(&m);
            }
            return;
        }
        let s = (d.scale / 100).max(1) as i32;
        g.set_resizable(true);
        g.resize(r.2 / s, r.3 / s);
        g.move_(r.0 / s, r.1 / s);
    });
}

/// With no display to fill, a window of `size` in the top left corner of the main one.
pub fn place_window(w: &WebviewWindow, size: (i32, i32)) {
    const GAP: i32 = 40;
    on_ui(w, move |w| {
        let Ok(g) = w.gtk_window() else { return };
        g.set_resizable(true);
        if g.is_layer_window() {
            for e in SIDES {
                g.set_anchor(e, matches!(e, Edge::Left | Edge::Top));
                g.set_layer_shell_margin(e, GAP);
            }
            // The one it was on may be gone.
            if let Some((m, _)) = monitors().into_iter().find(|(_, d)| d.primary) {
                g.set_monitor(&m);
            }
            // A layer surface held on two sides is as large as it asks to be.
            g.set_size_request(size.0, size.1);
        } else {
            g.move_(GAP, GAP);
        }
        g.resize(size.0, size.1);
    });
}

/// Shows or hides the console.
pub fn show(w: &WebviewWindow, on: bool) {
    on_ui(w, move |w| {
        if let Ok(g) = w.gtk_window() {
            if on { g.show_all() } else { g.hide() }
        }
    });
}

/// Shows the console again after the desktop closed it, as it does to a layer surface whose
/// display is gone.
pub fn reopen(w: &WebviewWindow) {
    on_ui(w, move |w| {
        let Ok(g) = w.gtk_window() else { return };
        g.hide();
        // Made anew, or a page that shrinks at the same time stays black.
        g.unrealize();
        g.show_all();
    });
}

/// Shows a small window in the middle of the display at `r`, without taking the focus.
pub fn show_label(w: &WebviewWindow, r: Rect, size: (i32, i32)) {
    on_ui(w, move |w| {
        let Ok(g) = w.gtk_window() else { return };
        let Some((m, d)) = monitors().into_iter().find(|(_, d)| d.rect == r) else { return };
        let s = (d.scale / 100).max(1) as i32;
        unfocusable(&g, "edge-cockpit-label");
        g.set_size_request(size.0 / s, size.1 / s);
        if g.is_layer_window() {
            // No side to hold on to: the compositor centres it.
            g.set_monitor(&m);
            g.set_layer(Layer::Overlay);
        } else {
            g.move_((r.0 + (r.2 - size.0) / 2) / s, (r.1 + (r.3 - size.1) / 2) / s);
        }
        g.show_all();
    });
}

/// Calls `f` on the UI thread whenever displays are added, removed or change size.
pub fn on_display_change(f: impl Fn() + 'static) {
    if let Some(s) = gdk::Screen::default() {
        let f = std::rc::Rc::new(f);
        let f2 = f.clone();
        s.connect_monitors_changed(move |_| f());
        s.connect_size_changed(move |_| f2());
    }
}

// ---- The desktop ----

/// What an AppImage sets for itself, which would make another program load the wrong libraries.
const APPIMAGE_ENV: &[&str] = &[
    "LD_LIBRARY_PATH", "LD_PRELOAD", "GTK_PATH", "GTK_EXE_PREFIX", "GTK_DATA_PREFIX", "GTK_IM_MODULE_FILE", "GDK_PIXBUF_MODULE_FILE",
    "GIO_EXTRA_MODULES", "GSETTINGS_SCHEMA_DIR", "GST_PLUGIN_SYSTEM_PATH", "GST_PLUGIN_SYSTEM_PATH_1_0", "PYTHONHOME", "PYTHONPATH",
    "QT_PLUGIN_PATH", "PERLLIB", "GDK_BACKEND",
];

/// Opens a folder or a web address in the player's own program for it.
pub fn open(what: &str) -> bool {
    let mut c = std::process::Command::new("xdg-open");
    c.arg(what);
    if std::env::var_os("APPIMAGE").is_some() {
        for k in APPIMAGE_ENV {
            c.env_remove(k);
        }
    }
    let Ok(mut child) = c.spawn() else { return false };
    // Waited for on its own thread, so it leaves no finished process behind.
    std::thread::spawn(move || child.wait());
    true
}

/// Quotes a path for a desktop file's Exec line.
fn exec_quoted(p: &str) -> String {
    let mut out = String::from("\"");
    for c in p.chars() {
        match c {
            // The backslash is escaped twice: once for the quotes, once for the file.
            '"' | '`' | '$' => out.extend(["\\\\", &c.to_string()]),
            '\\' => out.push_str("\\\\\\\\"),
            '%' => out.push_str("%%"),
            _ => out.push(c),
        }
    }
    out + "\""
}

fn autostart_entry(exe: &str) -> String {
    format!("[Desktop Entry]\nType=Application\nName=Edge Cockpit\nExec={} --background\nIcon=edge-cockpit\nTerminal=false\n", exec_quoted(exe))
}

/// Starts the app hidden at sign-in (~/.config/autostart), or stops doing so.
pub fn set_autostart(on: bool) -> bool {
    let Some(file) = config_dir().map(|d| d.join("autostart/edge-cockpit.desktop")) else { return false };
    if !on {
        return !file.exists() || fs::remove_file(file).is_ok();
    }
    // An AppImage runs from a folder that is gone once it closes: its own file is what to start.
    let exe: Option<OsString> = std::env::var_os("APPIMAGE").or_else(|| Some(std::env::current_exe().ok()?.into_os_string()));
    let Some(entry) = exe.map(|e| autostart_entry(&e.to_string_lossy())) else { return false };
    if fs::read_to_string(&file).ok().as_deref() == Some(entry.as_str()) {
        return true;
    }
    file.parent().is_some_and(|d| fs::create_dir_all(d).is_ok()) && fs::write(&file, entry).is_ok()
}

fn pretty_name(os_release: &str) -> Option<String> {
    Some(os_release.lines().find_map(|l| l.strip_prefix("PRETTY_NAME="))?.trim_matches('"').to_string())
}

/// The distribution, desktop and session, for bug reports: "CachyOS, KDE, wayland".
pub fn version() -> String {
    let name = fs::read_to_string("/etc/os-release").ok().and_then(|s| pretty_name(&s)).unwrap_or_else(|| "Linux".into());
    let of = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    [Some(name), of("XDG_CURRENT_DESKTOP"), of("XDG_SESSION_TYPE")].into_iter().flatten().collect::<Vec<_>>().join(", ")
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROOTS: &[&str] = &[r"Program Files\Roberts Space Industries\StarCitizen", r"Games\StarCitizen"];
    const IN_PREFIX: &str = "drive_c/Program Files/Roberts Space Industries/StarCitizen";

    struct Home(PathBuf);
    impl Home {
        fn new(name: &str) -> Home {
            let p = std::env::temp_dir().join(format!("ec-linux-{}-{name}", std::process::id()));
            fs::create_dir_all(&p).unwrap();
            Home(p)
        }
        fn game(&self, prefix: &str) -> PathBuf {
            let p = self.0.join(prefix).join(IN_PREFIX);
            fs::create_dir_all(&p).unwrap();
            p
        }
        fn found(&self, prefix: Option<&str>) -> Vec<PathBuf> {
            game_roots(&self.0, &self.0.join(".config"), prefix.map(|p| self.0.join(p)), ROOTS)
        }
    }
    impl Drop for Home {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn finds_the_game_in_the_usual_prefixes() {
        let h = Home::new("prefixes");
        assert!(h.found(None).is_empty());
        let want: HashSet<PathBuf> =
            ["Games/star-citizen", "Games/umu/umu-starcitizen", ".wine", ".local/share/Steam/steamapps/compatdata/123/pfx", ".local/share/bottles/bottles/sc"]
                .iter()
                .map(|p| h.game(p))
                .collect();
        fs::create_dir_all(h.0.join("Games/another/drive_c")).unwrap();
        let got = h.found(None);
        assert_eq!(got.len(), want.len());
        assert_eq!(got.into_iter().collect::<HashSet<_>>(), want);
    }

    #[test]
    fn the_prefix_in_the_environment_and_the_helpers_folders_count() {
        let h = Home::new("chosen");
        let (env, lug) = (h.game("disk/a"), h.game("disk/b"));
        let conf = h.0.join(".config/starcitizen-lug");
        fs::create_dir_all(&conf).unwrap();
        // The helper keeps the prefix in one file and the game's folder in another.
        fs::write(conf.join("wine.conf"), format!("{}\n", h.0.join("disk/b").display())).unwrap();
        fs::write(conf.join("game.conf"), lug.to_string_lossy().as_bytes()).unwrap();
        fs::write(conf.join("firstrun.conf"), "false").unwrap();
        let got = h.found(Some("disk/a"));
        assert!(got.contains(&env));
        assert_eq!(got.iter().filter(|p| **p == lug).count(), 1);
    }

    #[test]
    fn the_games_process_and_its_folder() {
        let h = Home::new("proc");
        let put = |pid: u32, file: &str, text: &str| {
            fs::create_dir_all(h.0.join(pid.to_string())).unwrap();
            fs::write(h.0.join(pid.to_string()).join(file), text).unwrap();
        };
        let exe = r"C:\Program Files\Roberts Space Industries\StarCitizen\PTU\Bin64\StarCitizen.exe";
        put(10, "cmdline", "C:\\RSI Launcher\\RSI Launcher.exe\0--game=StarCitizen.exe\0");
        put(11, "cmdline", "C:\\x\\StarCitizen_Launcher.exe\0");
        put(12, "cmdline", &format!("{exe}\0-no_login_dialog\0"));
        put(12, "environ", "HOME=/home/p\0WINEPREFIX=/home/p/Games/star-citizen\0");
        assert!(!is_game(&h.0, 10) && !is_game(&h.0, 11) && is_game(&h.0, 12) && !is_game(&h.0, 13));
        assert_eq!(
            exe_in(&h.0, 12),
            Some("/home/p/Games/star-citizen/dosdevices/c:/Program Files/Roberts Space Industries/StarCitizen/PTU/Bin64/StarCitizen.exe".into())
        );
        // The file itself is better: it needs no guess about the prefix.
        put(12, "maps", "7f00-7f01 r--p 00000000 00:2a 1   /usr/lib/ntdll.so\n140000000-140001000 r--p 00000000 00:2a 9   /mnt/games/Star Citizen/LIVE/Bin64/StarCitizen.exe\n");
        assert_eq!(exe_in(&h.0, 12), Some("/mnt/games/Star Citizen/LIVE/Bin64/StarCitizen.exe".into()));
    }

    #[test]
    fn reads_usage() {
        assert_eq!(stat("42 (Web Content (x) y) S 7 42 42 0 -1 4194560 1 2 3 4 150 50 0 0 20 0"), Some((7, 200)));
        assert_eq!(pss("5581-7ffd ---p 00000000 00:00 0 [rollup]\nRss:  900 kB\nPss:   640 kB\n"), Some(640));
        let (cpu, mem) = usage();
        assert!(mem > 0 && cpu < u64::MAX);
    }

    #[test]
    fn displays_of_one_name_are_told_apart() {
        let n = |s: &[&str]| numbered(&s.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(n(&["XENEON EDGE", "Display", "Display"]), ["XENEON EDGE", "Display", "Display (2)"]);
    }

    #[test]
    fn gnome_goes_through_x11() {
        assert!(needs_x11("ubuntu:GNOME", false, true));
        assert!(!needs_x11("ubuntu:GNOME", true, true), "the player's own choice stands");
        assert!(!needs_x11("GNOME", false, false), "no X11 to go through");
        assert!(!needs_x11("KDE", false, true));
    }

    #[test]
    fn autostart_entry_survives_odd_paths() {
        assert!(autostart_entry("/opt/Edge Cockpit.AppImage").contains("\nExec=\"/opt/Edge Cockpit.AppImage\" --background\n"));
        assert_eq!(exec_quoted("/a$b%c"), "\"/a\\\\$b%%c\"");
        assert_eq!(pretty_name("NAME=x\nPRETTY_NAME=\"Arch Linux\"\n").as_deref(), Some("Arch Linux"));
    }
}
