# Game telemetry

Star Citizen shares your ship's and character's state with apps on the same PC through a local gRPC service, off by default. CIG documents it: [Game Telemetry](https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry/). Edge Cockpit reads it on 5.0 and later. Without it, the console runs from `Game.log` and your keys.

## Turning it on

Settings > Game link > Turn telemetry on adds two lines to each channel's `user.cfg`. Restart the RSI Launcher and the game afterwards.

```
server.game.telemetry.enabled=1
server.game.telemetry.trigger.actions.enabled=1
```

The game's own switches do the same: Options > Comms, FOIP, VR & Head Tracking, **Game Telemetry** and **Game Telemetry Actions**. The port is `grpc.client.server.port` in `user.cfg`, or 2942.

### The passphrase

The game takes no call without its passphrase, sent as `authorization: Bearer <passphrase>`. The console reads it for the running channel, first match wins:

1. `server.game.telemetry.passphrase` in `user.cfg`
2. `GameTelemetryPassphrase` in the newest `USER\Client\<n>\Profiles\default\attributes.xml`

It goes to the game on 127.0.0.1 and nowhere else: not to the screen, a phone, a recording or a log. A refused passphrase isn't sent again until it changes or the game restarts.

### What the status screen says

| Chip | Meaning |
|---|---|
| Telemetry linked | The game answers; it starts sharing once your character spawns |
| Telemetry live | State is arriving |
| Telemetry: passphrase needed | The game refused the passphrase or has none yet. Set Game Telemetry to Yes in Options |
| Telemetry: no answer | Turned on, but the game doesn't answer. Restart the RSI Launcher and the game |

## The service

`sc.game.telemetry.v1.GameTelemetryService`, plain HTTP/2 (h2c) on 127.0.0.1. The console speaks it with `h2` and hand-written `prost` messages (`app/src-tauri/src/telemetry.rs`), so it has no protoc step.

| RPC | Request | Response |
|---|---|---|
| `TelemetryStream` | empty | stream of frames, up to 20 a second |
| `ListTriggerableActions` | empty | `1: repeated { 1: action_name }`, 191 on 5.0 LIVE. Asked again every 5 s while it lists none (menu, loading), then every minute |
| `TriggerGameAction` | `1: action_name`, `2: hold_ms` (optional) | `1: status`, `2: message` |

gRPC errors that matter: 16 no or wrong passphrase (also ends a running stream when you make a new one), 14 no passphrase set yet, 8 too many calls.

`TriggerGameAction` status: 1 ok, 2 unknown action, 3 map inactive (not in this seat or mode), 4 rate limited, 5 failed, 6 hold not allowed, 7 filtered.

A press goes through the game when it is a tap, the game lists its action, and Settings > Game link > Send commands through the game is on. Any other status, no answer within 1.5 s, or a hold sends your key instead. Settings shows which path the last press took. A key with no keyboard bind still works when the game takes its action; its cap reads GAME.

## Fields the console reads

Proto3 leaves out zero and false, so a missing value can mean either. The console shows nothing for a value it can't tell apart from "not sent".

Frame: `3: vehicle`, `4: weapons`, `6: actor`, `8: turret`. Each section counts as stale 1.5 s after its last frame.

**vehicle** (`VehicleFrame 2: state`)

| Field | Use |
|---|---|
| `1 name`, `2 class_name` | which ship |
| `5 lights_enabled` | Lights |
| `6 doors` | `1 open_state` for Doors. `2 lock_state` doesn't follow the locks, so it isn't used |
| `7 annunciators` (`1 pwr` … `10 misl`) | the ten warning lights: 1 nominal, 2 off, 3/4 minor flashing/on, 5/6 major flashing/on |
| `8 flight.1 state` | `1 is_landed`; `2 gear`, `3 vtol`: 1 retracted, 2 deploying, 3 deployed, 4 retracting |
| `8 flight.2 settings` | `{1 enabled, 2 active}` for `1` coupled, `2` ESP, `3` gravity compensation, `4` G-safe, `5` cruise control, `7` speed limiter, `8` proximity assist, `10` stability, `16` wind compensation. `enabled` is the switch, `active` whether it is acting now: G-safe in a quantum jump is on and not acting. Lamps and switches follow `enabled`; the Systems page shows On, Standby or Off. Also `12`/`13` advanced HUD in SCM/NAV, `19` light amplification. |
| `8 flight.3 instruments` | `1 speed` (m/s), `2 hydrogen_fuel` and `3 quantum_fuel` (0–1), `10 heading` (°), `4 g_meter` (`1 current`, `2 max`), `5 boost` (`1 engaged`, `3 reserves` 0–1), `7 radar_altitude` (m), `8 vertical_speed_indicator` (m/s) |
| `9 power` | `1` power plants, `2` engines, `3` weapons, `8` shield generators |
| `10 shields` | `1 level` 0–1, `2 faces` 0–1 each in the order front, back, left, right: 1 (all round), 2 (front, back) or 4, by ship |
| `11 health` | hull, 0–1 |
| `12 master_mode` | `1 mode` (1 NAV, 2 SCM), `2 spooled` |
| `13 quantum_travel` | `1 state` (1 off, 2 idle, 3 aligning, 4 travelling, 5 cooling down), `2 spool_ratio`, `3 calibration_ratio`, `4 destination` (`1 id`, `2 display_name`; left out for a target with no name), `5 eta_seconds`, `6 remaining_distance_m` |

**weapons**: `1 settings` (`4` staggered fire, `8` gimbals locked); `4 weapons` (`1 name`: item class plus `_<instance id>`; `2 is_powered`, `3 ready_to_fire`) for guns ready, and only the active group is listed; `2 preset_index` (from 0) for the lit gun group; `5 countermeasures` (`1 type`: 1 decoy, 2 noise; `2 amount`). The game sends no maximum.

**turret** (frame `8`): `1 light_amplification`.

**actor**: `1 vitals` (`1` health, `2` oxygen, `3` hunger, `4` thirst, `5` body temperature as `{1 current, 2 max}`; `7 heart_rate`, `8 gravity`); `2 state` (`1 locomotion`: 1 on foot, 2 EVA, 3 seated; `2 crew_role`: 1 pilot, 2 gunner, 3 crew; `3 seat_name`; `5 operator_mode`: lights the operator mode keys, Scan mode and Missile mode, and opens a mining ship's page; `6 location`: `1 hierarchy` from system to place, `2 jurisdiction`, `3 armistice_zone`; `7 tracked_contract`: `1 revision`, `2 details` with `2 title`, `3 giver_name`, `4 current_objective`, `5` and `6` objectives done and in all, `7 ends_at_unix_ms`. The game sends the details once per revision, so the console keeps them); `3 environment` (`1 external_temperature`, `3 breathable_atmosphere`). Vitals show only on foot or in EVA.

A change of law counts once it has held for a second, because `Game.log` says it too. Thrusters is not shown as a warning while the quantum drive travels or cools down: the game lights it then.

Readings that mean "none":

- Radar altitude with no ground below: the largest float, or about 5.9e10 m. The console takes 250 km and up as none.
- Radar altitude in flight with the gear down is the height under the gear. Landed, or with the gear up or raising, it is taken from higher in the hull (4.5 m on an Avenger Titan). `ui/lib/steady.js` measures the jump on each ship and takes it off.
- A system switched on shows a major warning until it has started (Shields on a Titan: 7.5 s), and Proximity shows one for an instant at lift-off. The lamps show both; Master caution and warning don't count them.
- `external_temperature` of -273.15.
- `quantum_fuel` is left out with the engines off, and on ships with no quantum drive.

Not sent, so never shown: port locks, flashlight, auto precision, missile count, ammo, power assignment, wear, death and respawn. Wheeled ground vehicles send no `vehicle` at all, and a ship's state arrives about five seconds after you sit down.

`v_toggle_all_doorlocks` answers ok and locks nothing, so Door locks always sends your key.

**Rock and scan signatures** show only on the HUD: neither the stream nor `Game.log` has them. The **Decode signature** key reads the number off the screen, once per tap (see the README).

## Recordings

Settings > Game link > Record telemetry saves up to ten minutes of the stream to `Documents\Edge Cockpit\telemetry-<time>.sctl`:

1. One line of JSON: `{"app":"edge-cockpit","format":1,"service":…,"actions":[…],"presses":[[ms,action,result]…],"frames":N}`.
2. Then per frame: milliseconds since the start (u32, big-endian), length (u32, big-endian), and the `TelemetryStream` message bytes.

The passphrase is never in it.

Frames the tests run against, in `app/test/fixtures/`: `telemetry-5.0.json` (5.0 LIVE and PTU, credited in the file) and `telemetry-prospector.json` (5.0 PTU, our own recording).

## Tests against the official SDK

`app/src-tauri/contract` runs the console's own link against the mock game in CIG's SDK, with no game installed. Every pull request checks that:

- each field the console reads has the same name, number and type in the official schema
- the passphrase is read from the profile, sent once when refused, and picked up again after Regenerate
- commands and all seven answers arrive, and the link survives bad frames, silence and a dropped stream

```
cd app/src-tauri/contract && cargo test   # needs protoc
```

The SDK is pinned to the tag in its `Cargo.toml` and fetched for the test only. Every Monday the same tests run against the newest tag, so a game patch that changes the schema shows up there first.

The mock can't show what a real ship sends and when, or where the game saves the passphrase. That takes the game.

## References

- [Star Citizen SDK](https://github.com/cig-oss/starcitizen-sdk), the official schema, and its [developer terms](https://developers.robertsspaceindustries.com/). Its licence isn't GPL compatible, so nothing is copied from it: field numbers are interop facts, and the messages here are our own.
- [starglance](https://github.com/bradqui/starglance) (MIT): the 5.0 LIVE captures.
