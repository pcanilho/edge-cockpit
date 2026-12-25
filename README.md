<p align="center"><img src="docs/banner.png" alt="Edge Cockpit"></p>

<p align="center">
  <a href="../../releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/pcanilho/edge-cockpit?label=release&color=5cc8e6"></a>
  <a href="../../actions/workflows/check.yml"><img alt="Checks" src="https://img.shields.io/github/actions/workflow/status/pcanilho/edge-cockpit/check.yml?branch=main&label=checks"></a>
  <a href="../../actions/workflows/security.yml"><img alt="Security" src="https://img.shields.io/github/actions/workflow/status/pcanilho/edge-cockpit/security.yml?branch=main&label=security"></a>
  <a href="../../actions/workflows/codeql.yml"><img alt="CodeQL" src="https://img.shields.io/github/actions/workflow/status/pcanilho/edge-cockpit/codeql.yml?branch=main&label=CodeQL"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/pcanilho/edge-cockpit"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/pcanilho/edge-cockpit/badge"></a>
  <a href="https://www.bestpractices.dev/projects/16854"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/16854/badge"></a>
  <a href="../../releases/latest"><img alt="VirusTotal" src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fpcanilho%2Fedge-cockpit%2Fbadges%2Fvirustotal.json"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/pcanilho/edge-cockpit?color=ffb547"></a>
</p>

<p align="center"><a href="https://apps.microsoft.com/detail/9N40T11TSHC1"><img src="docs/ms-store-badge.svg" alt="Download from the Microsoft Store" width="161" height="44"></a></p>

A touch cockpit for Star Citizen. Presses your own keybinds without taking focus from the game, and follows `Game.log` and the game's telemetry live. Tour and live demo: [edge-cockpit.com](https://edge-cockpit.com).

Unofficial fan project, not affiliated with Cloud Imperium Games.

![The console](docs/panel.png)

## Install

From the [Microsoft Store](https://apps.microsoft.com/detail/9N40T11TSHC1) (updates itself), or:

1. Run `Edge-Cockpit-<version>-setup.exe` from the [latest release](../../releases/latest). SmartScreen warns because the exe isn't code signed: **More info** > **Run anyway**. [Verify a download](SECURITY.md#verifying-a-download).
2. In game: **Options > Keybindings > Advanced Controls Customization > Control Profiles**, pick **edge-cockpit**, tick **Keyboard**. It only binds actions nobody bound; it never replaces a bind.

The welcome screen does the rest: screen, ship pages, telemetry, phone pairing.

**Linux (beta)**: AppImage, .deb or .rpm from the [latest release](../../releases/latest). Tested on virtual desktops, not yet with the real game. [docs/linux.md](docs/linux.md).

## What it does

- **Ship pages** per role (fighter, mining, salvage, cargo and more), plus On foot, MFD, Map with a 3D system chart, Log and Verse (market, timers, server status). [Change a ship's role](docs/ships.md).
- **Page builder**: your own pages, switches, sliders and key sequences, shareable as files.
- **Follows the game**: opens the right page, shows your ship, location, mission and alerts. Nothing is guessed: switches stay unlit until the game or you set them.
- **Telemetry** (Star Citizen 5.0): live switch states, warning lights, instrument pages, a takeoff check, spoken callouts and a 3D model of your ship. [docs/telemetry.md](docs/telemetry.md).
- **Decode signature**: reads the scan number off the game window on a tap and names the mineral. Cloud Imperium hasn't said whether reading the screen is allowed, so it only runs when you tap it.
- **Phones and tablets** join as extra screens over your network, or run the console on their own. No app to install.
- English, Português, Français, Deutsch, Español.

| | |
| --- | --- |
| ![Mining](docs/panel-mining.png) | ![Telemetry pages](docs/panel-gauges.png) |
| ![Log](docs/panel-log.png) | ![Page editor](docs/panel-editor.png) |

## Devices

Built for the Corsair Xeneon Edge (2560 x 720). Other touchscreens work with **Settings > Screen** (plates, Fit or Actual size). Other sizes: [device request](../../issues/new?template=device.yml).

## If keys do nothing

**Settings > General > Setup check** shows what's off. Keys reach the game only while it's in front, and if the game runs as administrator, so must the console.

## Privacy

Nothing is sent about you. It downloads ship images and models from FleetYards, gun stats from the Star Citizen Wiki, prices and places from UEX, server status from RSI and updates from GitHub.

## Feedback

[Bug report](../../issues/new?template=bug.yml) · [Feature request](../../issues/new?template=feature.yml) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Sponsor](https://github.com/sponsors/pcanilho)

## Development

Tauri 2: Rust in `app/src-tauri`, plain HTML/CSS/JS in `app/ui`. Every key comes from `layouts/star-citizen.json`.

```sh
cd app
npm ci
npm test            # unit tests
npm run test:ui     # every page (Playwright)
npm run dev         # run it
```

Release: add the version to [CHANGELOG.md](CHANGELOG.md) and `tauri.conf.json`, then run the **App** workflow with **release** ticked.

## Credits

Ship roles: [Star Citizen Wiki API](https://api.star-citizen.wiki). Prices: [UEX](https://uexcorp.space). Ship renders: [FleetYards.net](https://fleetyards.net), fetched at runtime. Signature table: [SC Signature](https://github.com/loggood22/sc-signature), MIT ([notice](app/src-tauri/data/README.md)). Star Citizen, its ships and logos belong to Cloud Imperium Games.

## License

Copyright (c) 2026 pcanilho. [GPL-3.0-or-later](LICENSE). Releases up to 0.11.6 were MIT.
