# Linux (beta)

Same console, same keybinds, same telemetry as on Windows. Every change is tested on virtual Sway and GNOME desktops, with CIG's mock game and a Windows program in Wine. Nobody has tested it with the real game yet: [tell us how it goes](https://github.com/pcanilho/edge-cockpit/issues/new?template=bug.yml).

## Install

From the [latest release](https://github.com/pcanilho/edge-cockpit/releases/latest), for x86-64:

| | |
|---|---|
| Fedora, Nobara | `sudo dnf install ./Edge-Cockpit-<version>-x86_64.rpm` |
| Ubuntu 24.04, Debian 13, Mint 22 or newer | `sudo apt install ./Edge-Cockpit-<version>-amd64.deb` |
| Arch, Bazzite and others | `Edge-Cockpit-<version>-x86_64.AppImage`: allow it to run, then start it. Needs glibc 2.39 |

Each updates itself.

The console finds the game in prefixes made by the Linux Users Group helper, Lutris, Heroic, Faugus, umu, Bottles and Steam. Anywhere else, start the game once and it finds it from there.

## Key presses

Keys go through a virtual keyboard, only while the game is in front. The .deb and .rpm allow that with a udev rule, for whoever is signed in at the PC. So does Steam's own package on many systems.

With the AppImage and no such rule, keys go through X11 instead. KDE Plasma and GNOME can ask to allow remote control each time. To use the virtual keyboard:

```sh
echo 'KERNEL=="uinput", SUBSYSTEM=="misc", TAG+="uaccess", OPTIONS+="static_node=uinput"' | sudo tee /etc/udev/rules.d/60-edge-cockpit.rules
echo uinput | sudo tee /etc/modules-load.d/edge-cockpit.conf
```

Then restart the PC. **Settings > General > Setup check** says which way keys go.

## The screen

On KDE Plasma, Hyprland, Sway and COSMIC the console is a layer over its display. On GNOME it is an X11 window. Neither takes the focus from the game.

If touches land on another display, map the touchscreen to the console's: on KDE Plasma in System Settings > Touchscreen, on Hyprland and Sway in their config.

## Not on Linux yet

- Decode signature.
- Spoken callouts, unless the system has a voice the web view can use.
- Turning the Edge's backlight down: the console shows black instead.
- Keys to a game that Wine runs on Wayland itself, or inside Gamescope. The console can't tell that it is in front. Actions the game takes through telemetry still work.
