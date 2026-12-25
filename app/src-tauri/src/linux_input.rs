//! Key presses on Linux, and whether the game is in front to take them.
//!
//! Keys go through a virtual keyboard and mouse (/dev/uinput), which every desktop treats like the
//! real ones. Where that isn't allowed they go through X11's test extension, which reaches the
//! game because Wine runs on X11, but which KDE Plasma and GNOME ask the player about.

use crate::keys::{Key, WHEEL_DOWN, WHEEL_UP};
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::os::fd::AsRawFd;
use std::sync::{Mutex, OnceLock};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{Atom, AtomEnum, ConnectionExt as _, Window};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::rust_connection::RustConnection;

/// One thing a keyboard or mouse does, in the kernel's codes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Act {
    Key(u16, bool),
    Button(u16, bool),
    /// One notch of the wheel, away from you or not.
    Notch(bool),
}

const BTN_LEFT: u16 = 0x110;
/// Left, right, middle and the two at the side.
const BUTTONS: u16 = 5;

/// The kernel's code for a key. Its codes are the scan codes, apart from the extended keys and
/// those above F12.
fn code(k: Key) -> u16 {
    if !k.extended {
        return match k.scan {
            0x64..=0x6e => 183 + k.scan - 0x64,
            0x76 => 194,
            s => s,
        };
    }
    match k.scan {
        0x1c => 96,
        0x1d => 97,
        0x35 => 98,
        0x37 => 99,
        0x38 => 100,
        0x47..=0x49 => 102 + k.scan - 0x47,
        0x4b => 105,
        0x4d => 106,
        0x4f..=0x53 => 107 + k.scan - 0x4f,
        s => s,
    }
}

fn act(k: Key, up: bool) -> Option<Act> {
    match k.button {
        0 => Some(Act::Key(code(k), !up)),
        // The notch turns on the way down.
        WHEEL_UP | WHEEL_DOWN => (!up).then_some(Act::Notch(k.button == WHEEL_UP)),
        n => Some(Act::Button(BTN_LEFT + n as u16 - 1, !up)),
    }
}

// ---- The virtual keyboard and mouse ----

const EV_SYN: u16 = 0;
const EV_KEY: u16 = 1;
const EV_REL: u16 = 2;
const REL_X: u16 = 0;
const REL_Y: u16 = 1;
const REL_WHEEL: u16 = 8;
const REL_WHEEL_HI_RES: u16 = 11;

// linux/uinput.h
const UI_DEV_CREATE: libc::c_ulong = 0x5501;
const UI_DEV_SETUP: libc::c_ulong = 0x405c_5503;
const UI_SET_EVBIT: libc::c_ulong = 0x4004_5564;
const UI_SET_KEYBIT: libc::c_ulong = 0x4004_5565;
const UI_SET_RELBIT: libc::c_ulong = 0x4004_5566;

#[repr(C)]
struct Setup {
    bus: u16,
    vendor: u16,
    product: u16,
    version: u16,
    name: [u8; 80],
    effects: u32,
}

/// A keyboard and mouse of our own. They are gone when the file closes.
fn new_device() -> std::io::Result<File> {
    let f = OpenOptions::new().write(true).open("/dev/uinput")?;
    let ok = |r: libc::c_int| if r < 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) };
    let set = |what, n: u16| ok(unsafe { libc::ioctl(f.as_raw_fd(), what, libc::c_int::from(n)) });
    set(UI_SET_EVBIT, EV_KEY)?;
    set(UI_SET_EVBIT, EV_REL)?;
    for k in (1..=111).chain(183..=194).chain(BTN_LEFT..BTN_LEFT + BUTTONS) {
        set(UI_SET_KEYBIT, k)?;
    }
    // Without the two directions it wouldn't count as a mouse.
    for r in [REL_X, REL_Y, REL_WHEEL, REL_WHEEL_HI_RES] {
        set(UI_SET_RELBIT, r)?;
    }
    // BUS_VIRTUAL, and no maker's numbers.
    let mut s = Setup { bus: 6, vendor: 0, product: 0, version: 1, name: [0; 80], effects: 0 };
    let name = b"Edge Cockpit";
    s.name[..name.len()].copy_from_slice(name);
    ok(unsafe { libc::ioctl(f.as_raw_fd(), UI_DEV_SETUP, &s) })?;
    ok(unsafe { libc::ioctl(f.as_raw_fd(), UI_DEV_CREATE) })?;
    Ok(f)
}

/// What the kernel is told: type, code and value, all at once at the end.
fn kernel_events(acts: &[Act]) -> Vec<(u16, u16, i32)> {
    let mut out = vec![];
    for a in acts {
        match *a {
            Act::Key(c, down) | Act::Button(c, down) => out.push((EV_KEY, c, down.into())),
            Act::Notch(away) => {
                let n = if away { 1 } else { -1 };
                out.extend([(EV_REL, REL_WHEEL, n), (EV_REL, REL_WHEEL_HI_RES, 120 * n)]);
            }
        }
        out.push((EV_SYN, 0, 0));
    }
    out
}

fn write_events(f: &mut File, acts: &[Act]) -> std::io::Result<()> {
    for (type_, code, value) in kernel_events(acts) {
        let e = libc::input_event { time: libc::timeval { tv_sec: 0, tv_usec: 0 }, type_, code, value };
        // The kernel takes the struct as it lies in memory, which has no gaps.
        let raw = unsafe { std::slice::from_raw_parts((&raw const e).cast::<u8>(), size_of_val(&e)) };
        f.write_all(raw)?;
    }
    Ok(())
}

static DEVICE: OnceLock<Option<Mutex<File>>> = OnceLock::new();

/// The virtual keyboard and mouse, made on the first call. That happens at start, as a desktop
/// takes a moment to notice a new keyboard. None where the player may not make one.
pub fn device() -> Option<&'static Mutex<File>> {
    DEVICE.get_or_init(|| new_device().ok().map(Mutex::new)).as_ref()
}

// ---- X11 ----

struct X {
    conn: RustConnection,
    root: Window,
    active: Atom,
    pid: Atom,
}

static X11: Mutex<Option<X>> = Mutex::new(None);

fn connect() -> Option<X> {
    let (conn, screen) = x11rb::connect(None).ok()?;
    let root = conn.setup().roots.get(screen)?.root;
    let atom = |name: &[u8]| Some(conn.intern_atom(false, name).ok()?.reply().ok()?.atom);
    let (active, pid) = (atom(b"_NET_ACTIVE_WINDOW")?, atom(b"_NET_WM_PID")?);
    Some(X { conn, root, active, pid })
}

/// Asks the X11 server, over a new connection when it has none or the old one broke.
fn with_x<T>(f: impl Fn(&X) -> Option<T>) -> Option<T> {
    let mut x = X11.lock().unwrap();
    if let Some(r) = x.as_ref().and_then(&f) {
        return Some(r);
    }
    // A question about a window that just closed fails too, on a connection that is fine.
    if x.as_ref().is_some_and(|x| x.conn.get_input_focus().is_ok_and(|c| c.reply().is_ok())) {
        return None;
    }
    *x = connect();
    x.as_ref().and_then(&f)
}

/// The window in front, by its class and process. A Wayland window in front is none.
fn front() -> Option<(String, Option<u32>)> {
    with_x(|x| {
        let number = |w, what, kind: AtomEnum| x.conn.get_property(false, w, what, kind, 0, 1).ok()?.reply().ok()?.value32()?.next();
        let w = number(x.root, x.active, AtomEnum::WINDOW).filter(|w| *w != 0)?;
        let class = x.conn.get_property(false, w, AtomEnum::WM_CLASS, AtomEnum::STRING, 0, 64).ok()?.reply().ok()?.value;
        Some((String::from_utf8_lossy(&class).into_owned(), number(w, x.pid, AtomEnum::CARDINAL)))
    })
}

/// Wine names a window's class after its exe. Proton doesn't, and the process tells.
fn is_game_class(class: &str) -> bool {
    class.split('\0').any(|c| c.eq_ignore_ascii_case("starcitizen.exe"))
}

/// Whether the game is in front. A game that Wine runs on Wayland itself can't be told.
pub fn game_in_front() -> bool {
    front().is_some_and(|(class, pid)| is_game_class(&class) || pid.is_some_and(crate::linux::alive))
}

/// X11's request for each act: its event type and the key or button. Keys are 8 above the
/// kernel's codes; buttons count left, middle, right, the wheel, and from 8 the ones at the side.
fn x_events(acts: &[Act]) -> Vec<(u8, u8)> {
    const PRESS: u8 = 2;
    const BUTTON: u8 = 4;
    let mut out = vec![];
    for a in acts {
        match *a {
            Act::Key(c, down) => out.push((PRESS + u8::from(!down), c as u8 + 8)),
            Act::Button(c, down) => out.push((BUTTON + u8::from(!down), [1, 3, 2, 8, 9][(c - BTN_LEFT) as usize])),
            Act::Notch(away) => {
                let b = if away { 4 } else { 5 };
                out.extend([(BUTTON, b), (BUTTON + 1, b)]);
            }
        }
    }
    out
}

fn x_send(acts: &[Act]) -> bool {
    with_x(|x| {
        x.conn.xtest_get_version(2, 2).ok()?.reply().ok()?;
        for (kind, detail) in x_events(acts) {
            x.conn.xtest_fake_input(kind, detail, x11rb::CURRENT_TIME, x11rb::NONE, 0, 0, 0).ok()?;
        }
        x.conn.flush().ok()
    })
    .is_some()
}

// ---- Sending ----

fn perform(acts: &[Act]) -> Result<(), String> {
    let sent = match device() {
        Some(d) => write_events(&mut d.lock().unwrap(), acts).is_ok(),
        None => x_send(acts),
    };
    if sent { Ok(()) } else { Err("blocked".into()) }
}

/// Sends key downs (in order) or key ups (in reverse).
pub fn send(keys: &[Key], up: bool) -> Result<(), String> {
    let mut acts: Vec<Act> = keys.iter().filter_map(|k| act(*k, up)).collect();
    if up {
        acts.reverse();
    }
    perform(&acts)
}

/// Turns the mouse wheel by `clicks` notches (positive is away from you).
pub fn wheel(clicks: i32) -> Result<(), String> {
    perform(&vec![Act::Notch(clicks > 0); clicks.unsigned_abs().min(20) as usize])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::{chord, key};

    fn codes(names: &str) -> Vec<u16> {
        names.split(' ').map(|n| code(key(n).unwrap())).collect()
    }

    #[test]
    fn keys_have_the_kernels_codes() {
        // linux/input-event-codes.h
        assert_eq!(codes("escape a m f1 f10 f11 f12 f13 f23 f24"), [1, 30, 50, 59, 68, 87, 88, 183, 193, 194]);
        assert_eq!(codes("lctrl lshift lalt rshift rctrl ralt"), [29, 42, 56, 54, 97, 100]);
        assert_eq!(codes("home up pgup left right end down pgdn insert delete"), [102, 103, 104, 105, 106, 107, 108, 109, 110, 111]);
        assert_eq!(codes("np_enter np_divide np_multiply np_5 print"), [96, 98, 55, 76, 99]);
    }

    #[test]
    fn a_chord_on_x11() {
        let acts = |up| chord("ralt+mouse2").unwrap().iter().filter_map(|k| act(*k, up)).collect::<Vec<_>>();
        assert_eq!(x_events(&acts(false)), [(2, 108), (4, 3)]);
        assert_eq!(x_events(&acts(true)), [(3, 108), (5, 3)]);
    }

    #[test]
    fn the_wheel_turns_on_the_way_down() {
        let w = key("mwheel_down").unwrap();
        assert_eq!(act(w, true), None);
        let down = [act(w, false).unwrap()];
        assert_eq!(kernel_events(&down), [(2, 8, -1), (2, 11, -120), (0, 0, 0)]);
        assert_eq!(x_events(&down), [(4, 5), (5, 5)]);
    }

    #[test]
    fn the_kernels_struct_has_no_gaps() {
        assert_eq!(size_of::<Setup>(), 92);
        assert_eq!(size_of::<libc::input_event>(), size_of::<libc::timeval>() + 8);
    }

    #[test]
    fn the_games_window() {
        assert!(is_game_class("starcitizen.exe\0starcitizen.exe\0"));
        assert!(!is_game_class("rsi launcher.exe\0rsi launcher.exe\0"));
    }

    /// Needs /dev/uinput and the right to read the device it makes: `sudo -E cargo test -- --ignored uinput`.
    #[test]
    #[ignore]
    fn uinput_types_what_it_is_told() {
        use std::io::Read;
        let mut dev = new_device().expect("/dev/uinput");
        std::thread::sleep(std::time::Duration::from_secs(1));
        let list = std::fs::read_to_string("/proc/bus/input/devices").unwrap();
        let ours = list.split("\n\n").find(|d| d.contains("Name=\"Edge Cockpit\"")).expect("the device");
        let handlers = ours.lines().find_map(|l| l.strip_prefix("H: Handlers=")).unwrap();
        assert!(handlers.contains("kbd") && handlers.contains("mouse"), "{handlers}");
        let event = handlers.split(' ').find(|h| h.starts_with("event")).unwrap();
        let mut read = File::open(format!("/dev/input/{event}")).unwrap();
        let acts: Vec<Act> = chord("ralt+n").unwrap().iter().filter_map(|k| act(*k, false)).chain([Act::Notch(true)]).collect();
        write_events(&mut dev, &acts).unwrap();
        let one = size_of::<libc::input_event>();
        let mut raw = vec![0; one * kernel_events(&acts).len()];
        read.read_exact(&mut raw).unwrap();
        let got: Vec<(u16, u16, i32)> = raw
            .chunks(one)
            .map(|e| {
                let e = &e[one - 8..];
                (u16::from_ne_bytes([e[0], e[1]]), u16::from_ne_bytes([e[2], e[3]]), i32::from_ne_bytes([e[4], e[5], e[6], e[7]]))
            })
            .collect();
        assert_eq!(got, kernel_events(&acts));
    }
}
