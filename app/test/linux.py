"""Runs the built app on a virtual Linux desktop, linked to CIG's mock game, and presses its keys.

    python3 app/test/linux.py <edge-cockpit> <mock-game> [--desktop sway|gnome] [--shots dir]

The desktop has no screen: a main display with another X11 window in front, standing in for the
game, and a 2560 x 720 one for the console. Sway stands for the desktops with layer surfaces (KDE
Plasma, Hyprland, COSMIC); GNOME has none, and runs as its own window manager, Mutter. The
player's home has a Wine prefix as the Linux Users Group's helper makes it. Fails when the console
takes the focus, comes up on the wrong display or size, doesn't find the game or its telemetry, or
a press doesn't reach the game.

Needs xterm, xwayland and WebKitWebDriver (webkit2gtk-driver); sway, grim and wayvnc, or mutter,
xdotool, imagemagick and python3-gi. The app must be built with `--features tauri/custom-protocol`,
or by `tauri build`.
"""

import argparse
import json
import os
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

GAME = "drive_c/Program Files/Roberts Space Industries/StarCitizen/LIVE"
PASSPHRASE = "test & passphrase"
LOG = Path(__file__).parent / "fixtures/game-4.10.filtered.log"
SWAY = """
output HEADLESS-1 mode --custom 1920x1080 position 0 0
output HEADLESS-2 mode --custom 2560x720 position 0 1080
focus_follows_mouse no
workspace 1 output HEADLESS-1
"""


def wait(f, seconds=5):
    """The first true answer of f, asked again until then."""
    end = time.monotonic() + seconds
    while not (got := f()) and time.monotonic() < end:
        time.sleep(0.2)
    return got


def until(what, f):
    """The same, for what the rest of the test can't do without."""
    return wait(f, 20) or sys.exit(f"FAIL never saw {what}")


class Mouse:
    """Just enough of a VNC client to press a mouse button on the console's display."""

    def __init__(self, port):
        self.s = socket.create_connection(("127.0.0.1", port), 5)
        self.read(12)
        self.s.sendall(b"RFB 003.008\n")
        self.read(self.read(1)[0])
        self.s.sendall(b"\x01")  # no password
        assert self.read(4) == bytes(4), "VNC refused"
        self.s.sendall(b"\x01")
        self.read(20)
        self.read(struct.unpack(">I", self.read(4))[0])

    def read(self, n):
        out = b""
        while len(out) < n:
            got = self.s.recv(n - len(out))
            assert got, "VNC closed"
            out += got
        return out

    def move(self, x, y, down=0):
        self.s.sendall(struct.pack(">BBHH", 5, down, x, y))
        time.sleep(0.15)

    def click(self, x, y):
        self.move(x - 8, y)
        self.move(x, y)
        self.move(x, y, 1)
        self.move(x, y)
        time.sleep(0.4)


class Page:
    """The console's page, through WebKitWebDriver, which also starts the app."""

    def __init__(self, port, app):
        self.url = f"http://127.0.0.1:{port}/session"
        caps = {"alwaysMatch": {"webkitgtk:browserOptions": {"binary": str(app)}}}
        self.url += "/" + self.post("", {"capabilities": caps})["sessionId"]

    def post(self, path, body):
        r = urllib.request.Request(self.url + path, json.dumps(body).encode(), {"content-type": "application/json"})
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(r, timeout=40) as a:
            return json.load(a)["value"]

    def run(self, js):
        return self.post("/execute/sync", {"script": js, "args": []})

    def ask(self, command, **args):
        """A command of the app's own, and its answer."""
        js = "const done = arguments[2]; window.__TAURI__.core.invoke(arguments[0], arguments[1]).then(done, e => done({ error: String(e) }));"
        return self.post("/execute/async", {"script": js, "args": [command, args]})

    def middle(self, selector):
        """Where to press an element, when nothing covers it."""
        return self.run(
            f"const e = [...document.querySelectorAll({json.dumps(selector)})].find(e => e.offsetParent);"
            "if (!e) return null; const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;"
            "return e.contains(document.elementFromPoint(x, y)) ? [Math.round(x), Math.round(y)] : null;"
        )


def listens(port):
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) == 0


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Desktop:
    """What the desktops share: the player's home, and the programs started in it."""

    def __init__(self, home):
        self.home, self.started, self.run = home, [], home / "run"
        self.run.mkdir(mode=0o700)
        self.env = {k: v for k, v in os.environ.items() if k in ("PATH", "LANG")} | {
            "HOME": str(home), "XDG_RUNTIME_DIR": str(self.run), "XDG_CONFIG_HOME": str(home / ".config"), "XDG_SESSION_TYPE": "wayland",
            "LIBGL_ALWAYS_SOFTWARE": "1", "NO_AT_BRIDGE": "1", "TAURI_WEBVIEW_AUTOMATION": "true",
        }
        bus = self.start("bus", "dbus-daemon", "--session", "--nofork", "--print-address=1", stdout=subprocess.PIPE)
        self.env["DBUS_SESSION_BUS_ADDRESS"] = bus.stdout.readline().decode().strip()

    def start(self, name, *cmd, **kw):
        log = open(self.home / f"{name}.log", "wb")
        p = subprocess.Popen([str(c) for c in cmd], env=self.env, stderr=log, stdout=kw.pop("stdout", log), start_new_session=True, **kw)
        self.started.append(p)
        return p

    def ask(self, *cmd):
        return subprocess.run([str(c) for c in cmd], env=self.env, capture_output=True, timeout=20).stdout

    def in_front(self):
        """Another window, in front, as the game's would be."""
        self.start("game", "xterm", "-T", "GAME", "-e", "cat")
        until("the other window in front", lambda: self.focused() == "GAME")

    def stop(self):
        for p in reversed(self.started):
            try:
                os.killpg(p.pid, signal.SIGTERM)
                p.wait(5)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass


class Sway(Desktop):
    def __init__(self, home):
        super().__init__(home)
        self.env |= {"WLR_BACKENDS": "headless", "WLR_HEADLESS_OUTPUTS": "2", "WLR_LIBINPUT_NO_DEVICES": "1", "WLR_RENDERER": "pixman", "XDG_CURRENT_DESKTOP": "sway"}
        (home / "sway").write_text(SWAY)
        self.start("desktop", "sway", "--unsupported-gpu", "-c", home / "sway")
        self.env["SWAYSOCK"] = str(until("Sway", lambda: next(self.run.glob("sway-ipc.*.sock"), None)))
        self.env["WAYLAND_DISPLAY"] = until("a Wayland display", lambda: next((p.name for p in self.run.glob("wayland-?")), None))
        # Sway knows its own X11 display, and gives it to what it starts.
        self.sway(f"exec echo $DISPLAY > {home}/display")
        self.env["DISPLAY"] = until("X11", lambda: (home / "display").exists() and (home / "display").read_text().strip())
        self.in_front()

    def sway(self, *what):
        return json.loads(self.ask("swaymsg", "-r", *what) or "null")

    def focused(self):
        def walk(n):
            yield n
            for c in n.get("nodes", []) + n.get("floating_nodes", []):
                yield from walk(c)

        return next((n.get("name") for n in walk(self.sway("-t", "get_tree") or {}) if n.get("focused")), None)

    def drawn(self, where):
        """Whether a part of the desktop shows more than a plain colour."""
        dots = self.ask("grim", "-t", "ppm", "-g", where, "-").split(b"\n", 3)[3]
        return len({dots[i : i + 3] for i in range(0, len(dots) - 2, 3)}) > 500

    def corners(self, output):
        """The colours in the corners of a display."""
        size, _, dots = self.ask("grim", "-t", "ppm", "-o", output, "-").split(b"\n", 1)[1].split(b"\n", 2)
        w, h = map(int, size.split())
        return [dots[3 * i : 3 * i + 3].hex() for i in (0, w - 1, w * (h - 1), w * h - 1)]

    def filled(self, page):
        """Whether the console covers its display and no other: painted, its colour is in every corner."""
        page.run(
            "const d = document.createElement('div'); d.id = 'paint'; document.body.append(d);"
            "Object.assign(d.style, { position: 'fixed', inset: 0, zIndex: 99999, background: '#f0f' });"
        )
        painted = lambda: self.corners("HEADLESS-2") == ["ff00ff"] * 4
        ok = wait(painted) and "ff00ff" not in self.corners("HEADLESS-1")
        page.run("document.getElementById('paint').remove()")
        return ok, "paint not in its corners, or on the main display"

    def mouse(self):
        port = free_port()
        self.start("vnc", "wayvnc", "-o", "HEADLESS-2", "127.0.0.1", port)
        until("the mouse", lambda: listens(port))
        return Mouse(port)

    def shot(self, file):
        self.ask("grim", "-o", "HEADLESS-2", file)


class Gnome(Desktop):
    def __init__(self, home):
        super().__init__(home)
        self.env["XDG_CURRENT_DESKTOP"] = "GNOME"
        there = set(Path("/tmp/.X11-unix").glob("X*"))
        self.start("desktop", "mutter", "--headless", "--wayland", "--virtual-monitor", "1920x1080", "--virtual-monitor", "2560x720")
        self.env["WAYLAND_DISPLAY"] = until("a Wayland display", lambda: next((p.name for p in self.run.glob("wayland-?")), None))
        x = until("X11", lambda: sorted(set(Path("/tmp/.X11-unix").glob("X*")) - there))
        self.env["DISPLAY"] = ":" + x[0].name[1:]
        self.env["XAUTHORITY"] = str(until("the X11 key", lambda: next(self.run.glob(".mutter-Xwaylandauth*"), None)))
        self.in_front()

    def focused(self):
        return self.ask("xdotool", "getactivewindow", "getwindowname").decode().strip()

    def window(self):
        return self.ask("xdotool", "search", "--name", "^Edge Cockpit$").decode().split()[-1]

    def filled(self, page):
        at = self.ask("xdotool", "getwindowgeometry", "--shell", self.window()).decode().split()
        return {"X=1920", "Y=0", "WIDTH=2560", "HEIGHT=720"} <= set(at), at

    def mouse(self):
        return GnomeMouse(self.env["DBUS_SESSION_BUS_ADDRESS"], (1920, 0))

    def shot(self, file):
        self.ask("import", "-window", self.window(), file)


class GnomeMouse:
    """Mutter's own remote control, as GNOME's screen sharing uses it."""

    def __init__(self, bus, origin):
        from gi.repository import Gio, GLib

        flags = Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION
        self.bus, self.var, self.origin = Gio.DBusConnection.new_for_address_sync(bus, flags, None, None), GLib.Variant, origin
        name = "org.gnome.Mutter.RemoteDesktop"
        call = lambda path, iface, method, args=None: self.bus.call_sync(name, path, iface, method, args, None, 0, 5000, None)
        (session,) = call("/org/gnome/Mutter/RemoteDesktop", name, "CreateSession").unpack()
        self.tell = lambda method, *args: call(session, f"{name}.Session", method, self.var(*args) if args else None)
        self.tell("Start")
        # It only moves the pointer from where it is, so start from a corner of the main display.
        self.at = (0, 0)
        self.move(-9999, -9999)

    def move(self, dx, dy):
        self.tell("NotifyPointerMotionRelative", "(dd)", (dx, dy))
        time.sleep(0.2)

    def click(self, x, y):
        to = (self.origin[0] + x, self.origin[1] + y)
        self.move(to[0] - self.at[0], to[1] - self.at[1])
        self.at = to
        for down in (True, False):
            self.tell("NotifyPointerButton", "(ib)", (0x110, down))
            time.sleep(0.15)
        time.sleep(0.4)


def player(home, port):
    """The game's files as Wine and the game leave them."""
    game = home / "Games/star-citizen" / GAME
    profile = game / "user/client/0/Profiles/default"
    profile.mkdir(parents=True)
    (game / "user.cfg").write_text(f"grpc.client.server.port={port}\n")
    (profile / "attributes.xml").write_text(
        f'<Attributes>\n <Attr name="GameTelemetryPassphrase" value="{PASSPHRASE.replace("&", "&amp;")}"/>\n</Attributes>\n'
    )
    shutil.copy(LOG, game / "Game.log")
    return game


def main():
    a = argparse.ArgumentParser()
    a.add_argument("app", type=lambda p: Path(p).resolve())
    a.add_argument("mock", type=lambda p: Path(p).resolve())
    a.add_argument("--shots", type=Path)
    a.add_argument("--desktop", choices=["sway", "gnome"], default="sway")
    a = a.parse_args()
    home = Path(tempfile.mkdtemp(prefix="ec-linux-"))
    checks = []

    def check(what, ok, more=""):
        checks.append(ok)
        print(("ok   " if ok else "FAIL ") + what + (f": {more}" if not ok and more != "" else ""))

    desk = {"sway": Sway, "gnome": Gnome}[a.desktop](home)
    try:
        calls = open(home / "calls", "w+")
        desk.start("mock", a.mock, PASSPHRASE, stdout=calls)
        said = lambda: (home / "calls").read_text().split()
        game = player(home, until("the mock game", said)[0])
        driver = free_port()
        desk.start("driver", "WebKitWebDriver", f"--port={driver}")
        until("WebKitWebDriver", lambda: listens(driver))
        page = Page(driver, a.app)
        until("the console's page", lambda: page.run("return !!window.xfd"))
        until("the console at its size", lambda: page.run("return innerWidth === 2560 && innerHeight === 720"))
        check("starting leaves the focus alone", desk.focused() == "GAME", desk.focused())

        info = until("the game's folder", lambda: (i := page.ask("game_info"))["channel"] and i)
        check("the game is found in its Wine prefix", info["channel"] == str(game) and info["log"], info)
        live = until("telemetry", lambda: (t := page.ask("telemetry_now")) and t["link"] == "live" and t)
        check("telemetry is live, with the game's actions", "v_lights_on" in live["actions"])
        binds = game / "user/client/0/controls/mappings/layout_edge_cockpit_exported.xml"
        check("the keybind profile is where the game looks", binds.is_file() and not [p.name for p in game.iterdir() if "\\" in p.name])
        d = page.ask("displays")
        check("Settings has both displays apart", len({x["id"] for x in d["list"]}) == 2 and d["fit"] == {"want": [2560, 720], "got": [2560, 720]}, d)
        entry = home / ".config/autostart/edge-cockpit.desktop"
        page.ask("set_pref", name="autostart", value=True)
        on = entry.is_file()
        page.ask("set_pref", name="autostart", value=False)
        check("starting at sign-in goes on and off", on and not entry.exists())

        # A console set up before: no welcome screen, setup check or session recap over the keys.
        page.run(
            "for (const [k, v] of Object.entries({ 'setup-done': true, welcome: false, 'legend-seen': true, recap: false, sound: false }))"
            "localStorage.setItem('xfd-' + k, JSON.stringify(v)); location.reload();"
        )
        until("the console again", lambda: page.run("return !!window.xfd && document.readyState === 'complete'"))
        until("telemetry again", lambda: page.ask("telemetry_now")["link"] == "live")
        time.sleep(1)
        page.run("window.xfd.show('flight')")
        check("the console fills its display, and only that one", *desk.filled(page))
        mouse = desk.mouse()
        before = len(said())
        for key in ['.a[data-state*="lights"]', '.b[data-state*="lights"]', '[data-k="Flight ready"]']:
            mouse.click(*until(f"the key {key}", lambda: page.middle(key)))
        want = ["v_lights_on", "v_lights_off", "v_flightready"]
        check("presses reach the game", wait(lambda: said()[before:] == want), said()[before:])
        check("pressing leaves the focus alone", desk.focused() == "GAME", desk.focused())
        if a.desktop == "sway":
            size = lambda: page.run("return [innerWidth, innerHeight]")
            desk.sway("output HEADLESS-2 disable")
            check("without its display it is a small window on the main one", wait(lambda: size() == [1280, 360]), size())
            check("and shows its keys", wait(lambda: desk.drawn("60,60 1200x320")))
            desk.sway("output HEADLESS-2 enable")
            check("it goes back when the display does", wait(lambda: size() == [2560, 720]), size())
            check("both without the focus", desk.focused() == "GAME", desk.focused())
    finally:
        if a.shots:
            a.shots.mkdir(parents=True, exist_ok=True)
            desk.shot(a.shots / f"console-{a.desktop}.png")
            for f in home.glob("*.log"):
                shutil.copy(f, a.shots / f"{a.desktop}-{f.name}")
        desk.stop()
        shutil.rmtree(home, ignore_errors=True)
    sys.exit(0 if all(checks) else 1)


if __name__ == "__main__":
    main()
