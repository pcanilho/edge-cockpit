// The link to the Rust side. Outside the app (a browser preview) it falls back to a
// stand-in that logs keys and can play a short demo of Game.log lines.

import { tr } from './lib/i18n.js';

const tauri = window.__TAURI__;

export const inApp = !!tauri;

let sent = null;
/** f(now) once each key has gone down, for the performance overlay. */
export const onKeySent = f => { sent = f; };

export async function sendKey(spec, mode, ms, anywhere) {
  if (!tauri) { (window.__keys ||= []).push({ spec, mode, t: performance.now() }); sent?.(performance.now()); return; }
  await tauri.core.invoke('key', { spec, mode, ms: ms ?? null, anywhere });
  // A tap answers after its key is back up: take the hold (as the app clamps it) off to time the press.
  sent?.(performance.now() - (mode === 'tap' ? Math.min(5000, Math.max(30, ms ?? 60)) : 0));
}
// Outside the app (UI tests, mocks) a page may supply its own readings.
export const perf = () => tauri ? tauri.core.invoke('perf') : window.xfdTestPerf ? Promise.resolve(window.xfdTestPerf) : Promise.reject(new Error(tr('common.onlyInApp')));

export async function wheel(clicks, anywhere, mods = null) {
  if (!tauri) { (window.__keys ||= []).push({ wheel: clicks, mods, t: performance.now() }); return; }
  return tauri.core.invoke('wheel', { clicks, mods, anywhere });
}

export const releaseKeys = () => tauri?.core.invoke('release_keys');
const demoOn = !!new URLSearchParams(location.search).get('demo');
export const gameInfo = () => tauri ? tauri.core.invoke('game_info') : Promise.resolve({ channel: demoOn ? 'LIVE' : null, elevated: false, focused: demoOn, running: demoOn, log: demoOn, game_elevated: null });
// The game's log backups (last `days`, not named in `skip`, at most `max`), filtered to the lines the console reads.
export const pastLogs = ({ skip = [], days = 30, max = 12 } = {}) => tauri ? tauri.core.invoke('past_logs', { skip, days, max })
  : Promise.resolve((window.xfdTestPastLogs ?? []).filter(l => !skip.includes(l.name)).slice(0, max));
// The Log page's history, kept by the app (outside it, a page may supply its own).
export const historyLoad = () => tauri ? tauri.core.invoke('history_load') : Promise.resolve(window.xfdTestHistory ?? null);
export const historySave = json => tauri ? tauri.core.invoke('history_save', { json }) : Promise.resolve(void (window.xfdTestHistory = json));
export const userShips = () => tauri ? tauri.core.invoke('user_ships') : Promise.resolve(null);
// Outside the app (UI tests, mocks) a page may supply its own actionmaps.xml.
export const readBinds = () => tauri ? tauri.core.invoke('read_binds') : Promise.resolve(window.xfdTestBinds ?? null);
export const installBinds = () => tauri ? tauri.core.invoke('install_binds') : Promise.reject(new Error(tr('common.onlyInApp')));
const onlyInApp = () => Promise.reject(new Error(tr('common.onlyInApp')));
export const saveProfile = json => tauri ? tauri.core.invoke('save_profile', { json }) : onlyInApp();
export const loadProfile = () => tauri ? tauri.core.invoke('load_profile') : Promise.resolve(null);
export const savePageFile = (name, json) => tauri ? tauri.core.invoke('save_page', { name, json }) : onlyInApp();
export const pageFiles = () => tauri ? tauri.core.invoke('page_files') : Promise.resolve(window.xfdTestPageFiles ?? []);
export const saveUserShips = json => tauri ? tauri.core.invoke('save_user_ships', { json }) : onlyInApp();
export const installProfileBinds = (xml, backup = false) => tauri ? tauri.core.invoke('install_profile_binds', { xml, backup }) : onlyInApp();
// Copies of the player's binds, kept by the app. Outside the app a page may supply its own.
export const bindsBackups = () => tauri ? tauri.core.invoke('binds_backups') : Promise.resolve(window.xfdTestBackups ?? null);
export const readBindsBackup = file => tauri ? tauri.core.invoke('read_binds_backup', { file }) : Promise.resolve(window.xfdTestBackupXml ?? null);
export const dismissBindsLoss = () => tauri ? tauri.core.invoke('dismiss_binds_loss') : Promise.resolve(window.xfdTestBackups && (window.xfdTestBackups.lost = false));
export const runAsAdmin = () => tauri?.core.invoke('run_as_admin');
export const getPrefs = () => tauri ? tauri.core.invoke('get_prefs') : Promise.resolve({ autostart: true, screen_off: true, backlight: null, version: '0.4.0' });
export const setPref = (name, value) => tauri?.core.invoke('set_pref', { name, value });
export const wakeScreen = () => tauri?.core.invoke('wake_screen');
export const sleepScreen = () => tauri?.core.invoke('sleep_screen');
export const checkUpdate = () => tauri ? tauri.core.invoke('check_update') : Promise.resolve(null);
export const installUpdate = () => tauri.core.invoke('install_update');
// Outside the app (UI tests, mocks) a page may supply its own displays.
export const displays = () => tauri ? tauri.core.invoke('displays') : Promise.resolve(window.xfdTestDisplays ?? { list: [], picked: null, current: null, touch_ok: true });
export const setDisplay = id => tauri ? tauri.core.invoke('set_display', { id }) : Promise.resolve(window.xfdTestDisplays && Object.assign(window.xfdTestDisplays, { picked: id, phones_only: false }));
// Phones and tablets only: the console leaves this PC's screens once a device is paired.
export const setPhonesOnly = on => tauri ? tauri.core.invoke('set_phones_only', { on }) : Promise.resolve(window.xfdTestDisplays && (window.xfdTestDisplays.phones_only = on));
// Settings or the welcome screen closed; true when the console left this PC's screen.
export const settle = () => tauri ? tauri.core.invoke('settle') : Promise.resolve(window.xfdTestDisplays ? (window.xfdTestDisplays.settled = !!(window.xfdTestDisplays.phones_only && window.xfdTestDisplays.phones_ready)) : false);
// Moves the console onto its screen again; true when it now fills it.
export const refit = () => tauri ? tauri.core.invoke('refit') : Promise.resolve(window.xfdTestDisplays ? (window.xfdTestDisplays.fit = null, true) : true);
export const identifyScreens = () => tauri ? tauri.core.invoke('identify_screens') : onlyInApp();
// Night mode's backlight: a level in percent, or null for the day level. Resolves to whether
// the screen answered (null: nothing to change).
export const nightBacklight = level => tauri ? tauri.core.invoke('night_backlight', { level }) : Promise.resolve(window.xfdTestBacklight ?? null);
export const fixTouch = () => tauri ? tauri.core.invoke('fix_touch') : onlyInApp();
/** f() when displays are added, removed or change resolution. */
/** f() when the game rewrites actionmaps.xml (a bind changed, or another control profile). */
export const onBinds = f => tauri?.event.listen('binds', () => f());
export const onDisplays = f => tauri?.event.listen('displays', () => f());
/** onTray('settings' | 'setup' | 'update') when that tray item is picked. */
export const onTray = f => tauri?.event.listen('tray', e => f(e.payload));
/** onAutostart(on) when Start with Windows is ticked in the tray. */
export const onAutostart = f => tauri?.event.listen('autostart', e => f(e.payload));
/** onScreen(dark) when the screen goes off or wakes. */
export const onScreen = f => tauri?.event.listen('screen', e => f(e.payload));
export const screenDark = () => tauri ? tauri.core.invoke('screen_dark') : Promise.resolve(false);
/** Opens a new GitHub issue for the app in the browser, with a title and body filled in. */
// Windows and WebView2 versions, and the report file (Documents\\Edge Cockpit\\report.txt).
export const reportInfo = () => tauri ? tauri.core.invoke('report_info') : Promise.resolve({ os: 'Browser', webview: navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] || '?' });
export const saveReport = text => tauri ? tauri.core.invoke('save_report', { text }) : Promise.resolve((window.xfdReport = text, 'Documents\\Edge Cockpit\\report.txt'));
export const reportIssue = (title, body) => tauri ? tauri.core.invoke('report_issue', { title, body }) : Promise.resolve(window.xfdReported = { title, body });
// The Verse page's prices and server status. Outside the app (UI tests, previews) a page may supply its own.
export const worldPrices = () => tauri ? tauri.core.invoke('world_prices') : window.xfdTestWorld?.prices ? Promise.resolve(window.xfdTestWorld.prices) : onlyInApp();
export const worldChart = () => tauri ? tauri.core.invoke('world_chart') : window.xfdTestWorld?.chart ? Promise.resolve(window.xfdTestWorld.chart) : onlyInApp();
export const worldStatus = () => tauri ? tauri.core.invoke('world_status') : window.xfdTestWorld?.status ? Promise.resolve(window.xfdTestWorld.status) : onlyInApp();
// Phones as extra screens. Console state one screen changes (switches set, the page) goes to the others.
export const share = s => tauri?.core.invoke('share', { s }).catch(() => {});
/** f(s) with state another screen changed. */
export const onShared = f => tauri?.event.listen('shared', e => f(e.payload || {}));
export const phonesView = () => tauri ? tauri.core.invoke('phones_view') : Promise.resolve(window.xfdTestPhones ?? null);
export const phonesEnable = on => tauri ? tauri.core.invoke('phones_enable', { on }) : Promise.resolve(window.xfdTestPhones && (window.xfdTestPhones.enabled = on));
export const phonesSet = (id, plate, mode) => tauri ? tauri.core.invoke('phones_set', { id, plate, mode }) : Promise.resolve();
export const phonesForget = id => tauri ? tauri.core.invoke('phones_forget', { id }) : Promise.resolve();
/** f() when phones pair, connect, drop or change plate. */
export const onPhones = f => tauri?.event.listen('phones', () => f());
/** On a phone: this phone's own plate and mode changed. */
export const phoneSet = (plate, mode) => tauri ? tauri.core.invoke('phone_set', { plate, mode }) : Promise.resolve();
export const onPhoneConfig = f => tauri?.event.listen('phone-config', e => f(e.payload));
// The game link: Star Citizen's own telemetry. Outside the app a page may supply its own.
/** f(update) for each change of the game link: { link, port, actions, live }. */
export const onTelemetry = f => tauri?.event.listen('telemetry', e => f(e.payload));
export const telemetryNow = () => tauri ? tauri.core.invoke('telemetry_now') : Promise.resolve(window.xfdTestTelemetry ?? null);
/** Runs an action through the game: 'ok', or why not ('no-link', 'unknown', 'filtered'…). */
export const gameAction = action => tauri ? tauri.core.invoke('game_action', { action, holdMs: null }) : Promise.resolve(window.xfdTestAction ? window.xfdTestAction(action) : 'no-link');
export const telemetrySetup = () => tauri ? tauri.core.invoke('telemetry_setup') : Promise.resolve(window.xfdTestTelemetrySetup ?? []);
export const telemetryEnable = on => tauri ? tauri.core.invoke('telemetry_enable', { on }) : Promise.resolve(window.xfdTestTelemetrySetup = [{ name: 'LIVE', on, actions: on }]);
/** Starts (true) or stops and saves (false) a recording of the game link; resolves to the file when saved. */
export const telemetryRecord = on => tauri ? tauri.core.invoke('telemetry_record', { on }) : Promise.resolve(on ? null : 'Documents\\Edge Cockpit\\telemetry.sctl');
export const quit = () => tauri ? tauri.core.invoke('quit') : window.close();

/** onBatch({ lines, live, reset }) for each batch of Game.log lines. Resolves once it listens; in a preview, once the demo has played. */
export function onGameLog(onBatch) {
  if (tauri) return tauri.event.listen('game-log', e => onBatch(e.payload)).then(() => tauri.core.invoke('ui_ready'));
  const demo = new URLSearchParams(location.search).get('demo');
  if (demo) return new Promise(done => setTimeout(() => { onBatch({ lines: DEMO[demo] || DEMO.ship, live: true, reset: true }); done(); }, 50));
}

// A session for the Log page, with the game log's own time stamps.
const T = (hm, rest) => `<2026-11-17T${hm}:00.000Z> ${rest}`;
const LOG_DEMO = [
  T('18:05', '[Notice] <Join PU> address[10.0.0.1] port[64090] shard[pub_euw1b_13165946_031] locationId[1]'),
  T('18:05', '<AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid 2001 - accountId 1 - name Argoneth - state STATE_CURRENT'),
  T('18:06', '<Context Establisher Done>'),
  T('18:40', 'Added notification "Refinery Work Orders have been Completed at Levski: " [4]'),
  T('19:02', '[Notice] | NOT AUTH | DRAK_Cutlass_Black_771690342710[771690342710]|CSCItemNavigation::GetStarmapRouteSegmentData|'),
  T('19:12', '<Changing Solar System> Solar system changed: Client entity Argoneth [2001] is changing system from Stanton to Nyx'),
  T('19:44', "<Vehicle Destruction> CVehicle::OnAdvanceDestroyLevel: Vehicle 'DRAK_Cutlass_Black_771690342710' [771690342710] in zone 'space' driven by 'Argoneth' [2001] advanced from destroy level 0 to 2 caused by 'Kaboos_Raider' [3]"),
  T('19:44', "<Actor Death> CActor::Kill: 'Argoneth' [2001] in zone 'space' killed by 'Kaboos_Raider' [3] using 'KLWE_LaserRepeater_S3_4411' [Class unknown] with damage type 'Ballistic'"),
  T('19:44', "<[ActorState] Dead> [ACTOR STATE][SSCActorStateCVars::LogActorState] Player 'Argoneth' [2001] ejected from zone 'DRAK_Cutlass_Black_771690342710' [771690342710] to zone 'space' due to destroyed vehicle. Actor 'Argoneth' [2001]"),
  T('19:52', `<Corpse> Player 'Argoneth' <local client>: DoesLocationContainHospital: Searching landing zone location "Orison" for the closest hospital.`),
  T('19:52', '<Recv Unbind Batch Add Player> playerGEID=2001'),
  T('20:05', '[Notice] | NOT AUTH | AEGS_Sabre_Firebird_932943782879[932943782879]|CSCItemNavigation::GetStarmapRouteSegmentData|'),
  T('20:06', '[Notice] | NOT AUTH | AEGS_Sabre_Firebird_932943782879[932943782879]|CSCItemNavigation::CalculateRoute|Projected Start Location is Nyx I for route to destination Keeger'),
  T('20:09', '[Notice] | NOT AUTH | AEGS_Sabre_Firebird_932943782879[932943782879]|CSCItemNavigation::OnQuantumDriveArrived|'),
  T('20:10', '<Actor stall> Actor stall detected, Player: Argoneth, Type: downstream, Length: 3.2.'),
];

const DEMO = {
  ship: [
    'Branch: sc-alpha-5.0.0',
    '<AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid 2001 - accountId 1 - name pilot - state STATE_CURRENT',
    '<Context Establisher Done>',
    'Added notification "Entered Stanton Jurisdiction: " [1]',
    'Added notification "Contract Accepted: Eliminate All Hostiles <EM4>[BP]</EM4> <EM4>[2,500 Rep]</EM4>: " [2]',
    'Added notification "New Objective: Destroy the hostile ships near Yela (3/6): " [3]',
    'MissionObjectiveMarker_754[754] - Paired with NavPoint: MISSION_QT_Yela_928306496062[928306496062]',
    "CVehicleMovementBase::SetDriver: Local client node [1] granted control token for 'AEGS_Gladius_123456' [123456]",
    'Player has selected point ArcCorp_Mining_Area_045 as their destination',
    "<Actor Death> CActor::Kill: 'PU_Pilot_Enemy_77' [77] in zone 'space' killed by 'pilot' [2001] using 'AEGS_Gladius_123456' [Class unknown]",
  ],
  foot: ['<Context Establisher Done>', 'Entering Armistice Zone'],
  log: LOG_DEMO,
  nyx: ['<AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid 2001 - accountId 1 - name Argoneth - state STATE_CURRENT',
    '<Context Establisher Done>', 'Added notification "Entered Ungoverned Jurisdiction: " [1]',
    '<RequestLocationInventory> Player[Argoneth] requested inventory for Location[AsteroidClusterBase_Nyx_Social_Keeger_001]'],
  armistice: ['<Context Establisher Done>', "CVehicleMovementBase::SetDriver: Local client node [1] granted control token for 'DRAK_Cutlass_Black_1' [1]", 'Entering Armistice Zone',
    'Added notification "Entered Stanton Jurisdiction: " [1]'],
  alert: ['<Context Establisher Done>', "CVehicleMovementBase::SetDriver: Local client node [1] granted control token for 'ANVL_Hornet_F7C_Mk2_1' [1]",
    'Added notification "Entered Pyro Jurisdiction: " [1]', 'Added notification "CrimeStat Rating Increased: " [2] SHUDEvent', 'Player has selected point Ruin_Station as their destination'],
  downed: ['<Context Establisher Done>', 'Emergency Services are en route'],
  disabled: ['<Context Establisher Done>', "CVehicleMovementBase::SetDriver: Local client node [1] granted control token for 'ANVL_Hornet_F7C_Mk2_1' [1]",
    "<Vehicle Destruction> CVehicle::OnAdvanceDestroyLevel: Vehicle 'ANVL_Hornet_F7C_Mk2_1' [1] in zone 'space' driven by 'pilot' [2] advanced from destroy level 0 to 1 caused by 'PU_Pilot_Enemy_77' [77]"],
  hangar: ['<AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid 2001 - accountId 1 - name Argoneth - state STATE_CURRENT',
    '<Context Establisher Done>', 'Entering Armistice Zone', '<RequestLocationInventory> Player[Argoneth] requested inventory for Location[AsteroidClusterBase_Nyx_Social_Keeger_001]',
    "<x> [Notice] <CEntityComponentShipListProvider::SetVehicleSpawningInformations> SetVehicleSpawningInformations - VehicleEntityId: [1], LandingArea: Argoneth's",
    '<x> XL Hangar [Team_GameServices][ASOP]',
    '<x> [Notice] <CSCLoadingPlatformManager::OnLoadingPlatformStateChanged> [Loading Platform] Loading Platform Manager [LoadingPlatformManager_ShipElevator_HangarXLTop_Nyx] Platform state changed to RaisingPlatform [Team_CoreGameplayFeatures][Cargo]',
    '<x> [Notice] <CSCLoadingPlatformManager::OnLoadingPlatformStateChanged> [Loading Platform] Loading Platform Manager [LoadingPlatformManager_ShipElevator_HangarXLTop_Nyx] Platform state changed to OpenIdle [Team_CoreGameplayFeatures][Cargo]'],
};
