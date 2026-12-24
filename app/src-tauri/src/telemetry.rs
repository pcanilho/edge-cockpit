//! Star Citizen's game link: a local gRPC service (`sc.game.telemetry.v1.GameTelemetryService`)
//! the game hosts on 127.0.0.1 once the player turns it on. It streams the ship, weapons and
//! character about 20 times a second and takes actions by name. Every call carries the
//! passphrase the game made, read from the player's own profile or `user.cfg`. It goes only to
//! the game: never to the UI, a phone, a recording or a message.
//!
//! The messages below are our own description of the fields the console reads (docs/telemetry.md
//! lists them); the tests in ../contract check them against CIG's published schema. Fields the
//! console doesn't read are skipped when decoding. The service has no reflection or TLS, and
//! the console only talks to it on the loopback address.

use bytes::{Buf, BufMut, Bytes, BytesMut};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const DEFAULT_PORT: u16 = 2942;
const SERVICE: &str = "sc.game.telemetry.v1.GameTelemetryService";
/// A section of the stream that stops arriving is gone (you left the seat, or the game paused it).
const STALE: Duration = Duration::from_millis(1500);
/// The UI gets at most this many updates a second, and only when something changed.
const EMIT_EVERY: Duration = Duration::from_millis(100);
/// How often an unchanged reading goes out again.
const BEAT: Duration = Duration::from_secs(1);

#[allow(clippy::derive_partial_eq_without_eq)]
pub mod pb {
    use serde::Serialize;

    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Availability {
        #[prost(bool, tag = "1")]
        pub enabled: bool,
        #[prost(bool, tag = "2")]
        pub active: bool,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Gauge {
        #[prost(float, tag = "1")]
        pub current: f32,
        #[prost(float, tag = "2")]
        pub max: f32,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct DoorState {
        /// 1 opened, 2 closed.
        #[prost(int32, tag = "1")]
        pub open_state: i32,
        /// 1 unlocked, 2 locked.
        #[prost(int32, tag = "2")]
        pub lock_state: i32,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct FlightSettings {
        #[prost(message, optional, tag = "1")]
        pub ifcs_coupled: Option<Availability>,
        #[prost(message, optional, tag = "2")]
        pub ifcs_esp: Option<Availability>,
        #[prost(message, optional, tag = "3")]
        pub ifcs_gravity_compensation: Option<Availability>,
        #[prost(message, optional, tag = "4")]
        pub ifcs_g_safe: Option<Availability>,
        #[prost(message, optional, tag = "5")]
        pub ifcs_cruise_mode: Option<Availability>,
        #[prost(message, optional, tag = "7")]
        pub ifcs_speed_limiter: Option<Availability>,
        #[prost(message, optional, tag = "8")]
        pub ifcs_proximity_assist: Option<Availability>,
        #[prost(message, optional, tag = "10")]
        pub ifcs_stability: Option<Availability>,
        #[prost(bool, tag = "12")]
        pub advanced_hud_enabled_scm: bool,
        #[prost(bool, tag = "13")]
        pub advanced_hud_enabled_nav: bool,
        #[prost(message, optional, tag = "16")]
        pub ifcs_wind_compensation: Option<Availability>,
        #[prost(bool, tag = "19")]
        pub flight_light_amplification: bool,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct FlightState {
        #[prost(bool, tag = "1")]
        pub is_landed: bool,
        /// 1 retracted, 2 deploying, 3 deployed, 4 retracting.
        #[prost(int32, optional, tag = "2")]
        pub gear: Option<i32>,
        #[prost(int32, optional, tag = "3")]
        pub vtol: Option<i32>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Boost {
        #[prost(bool, tag = "1")]
        pub engaged: bool,
        #[prost(float, tag = "3")]
        pub reserves: f32,
        #[prost(bool, tag = "4")]
        pub critical: bool,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Instruments {
        #[prost(float, tag = "1")]
        pub speed: f32,
        /// 0 to 1. Not every ship sends it.
        #[prost(float, optional, tag = "2")]
        pub hydrogen_fuel: Option<f32>,
        /// 0 to 1. Not sent while the ship has none or its engines are off.
        #[prost(float, optional, tag = "3")]
        pub quantum_fuel: Option<f32>,
        /// Current G and the peak the game recorded.
        #[prost(message, optional, tag = "4")]
        pub g_meter: Option<Gauge>,
        #[prost(message, optional, tag = "5")]
        pub boost: Option<Boost>,
        /// The largest float when no ground is in range.
        #[prost(float, tag = "7")]
        pub radar_altitude: f32,
        #[prost(float, tag = "8")]
        pub vertical_speed_indicator: f32,
        /// Degrees.
        #[prost(float, optional, tag = "10")]
        pub heading: Option<f32>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Flight {
        #[prost(message, optional, tag = "1")]
        pub state: Option<FlightState>,
        #[prost(message, optional, tag = "2")]
        pub settings: Option<FlightSettings>,
        #[prost(message, optional, tag = "3")]
        pub instruments: Option<Instruments>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Power {
        #[prost(bool, tag = "1")]
        pub powerplants: bool,
        #[prost(bool, tag = "2")]
        pub engines: bool,
        #[prost(bool, tag = "3")]
        pub weapons: bool,
        #[prost(bool, tag = "4")]
        pub coolers: bool,
        #[prost(bool, tag = "5")]
        pub life_support: bool,
        #[prost(bool, tag = "6")]
        pub gravity_generators: bool,
        #[prost(bool, tag = "7")]
        pub sensors: bool,
        #[prost(bool, tag = "8")]
        pub shield_generators: bool,
        #[prost(bool, tag = "9")]
        pub shield_emitters: bool,
    }
    /// Warning lights. 1 nominal, 2 off, 3 minor flashing, 4 minor on, 5 major flashing, 6 major on.
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Annunciators {
        #[prost(int32, tag = "1")]
        pub pwr: i32,
        #[prost(int32, tag = "2")]
        pub wpn: i32,
        #[prost(int32, tag = "3")]
        pub thr: i32,
        #[prost(int32, tag = "4")]
        pub shld: i32,
        #[prost(int32, tag = "5")]
        pub cool: i32,
        #[prost(int32, tag = "6")]
        pub qdrv: i32,
        #[prost(int32, tag = "7")]
        pub radr: i32,
        #[prost(int32, tag = "8")]
        pub prox: i32,
        #[prost(int32, tag = "9")]
        pub hit: i32,
        #[prost(int32, tag = "10")]
        pub misl: i32,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Shields {
        #[prost(float, tag = "1")]
        pub level: f32,
        /// 0 to 1 each, in the order front, back, left, right: 1 (all round), 2 or 4 of them.
        #[prost(float, repeated, tag = "2")]
        pub faces: Vec<f32>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct MasterMode {
        /// 1 NAV, 2 SCM, 3 stealth.
        #[prost(int32, tag = "1")]
        pub mode: i32,
        #[prost(bool, tag = "2")]
        pub spooled: bool,
    }
    /// A place or a jurisdiction: the game's own id, and the name the player sees.
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Named {
        #[prost(string, tag = "1")]
        pub id: String,
        #[prost(string, tag = "2")]
        pub display_name: String,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct QuantumTravel {
        /// 1 off, 2 idle, 3 aligning, 4 travelling, 5 cooling down.
        #[prost(int32, tag = "1")]
        pub state: i32,
        #[prost(float, tag = "2")]
        pub spool_ratio: f32,
        #[prost(float, tag = "3")]
        pub calibration_ratio: f32,
        /// Absent for a target without a name.
        #[prost(message, optional, tag = "4")]
        pub destination: Option<Named>,
        /// Only while travelling.
        #[prost(float, optional, tag = "5")]
        pub eta_seconds: Option<f32>,
        #[prost(double, optional, tag = "6")]
        pub remaining_distance_m: Option<f64>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Vehicle {
        #[prost(string, tag = "1")]
        pub name: String,
        #[prost(string, tag = "2")]
        pub class_name: String,
        #[prost(bool, tag = "5")]
        pub lights_enabled: bool,
        #[prost(message, optional, tag = "6")]
        pub doors: Option<DoorState>,
        #[prost(message, optional, tag = "7")]
        pub annunciators: Option<Annunciators>,
        #[prost(message, optional, tag = "8")]
        pub flight: Option<Flight>,
        #[prost(message, optional, tag = "9")]
        pub power: Option<Power>,
        #[prost(message, optional, tag = "10")]
        pub shields: Option<Shields>,
        /// 0 to 1. Absent when the game has no health for this vehicle.
        #[prost(float, optional, tag = "11")]
        pub health: Option<f32>,
        #[prost(message, optional, tag = "12")]
        pub master_mode: Option<MasterMode>,
        #[prost(message, optional, tag = "13")]
        pub quantum_travel: Option<QuantumTravel>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct VehicleFrame {
        #[prost(message, optional, tag = "2")]
        pub state: Option<Vehicle>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct WeaponsSettings {
        #[prost(bool, tag = "4")]
        pub staggered_fire: bool,
        #[prost(bool, tag = "8")]
        pub gimbals_locked: bool,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Weapon {
        /// The item's class name, e.g. "KLWE_LaserRepeater_S1".
        #[prost(string, tag = "1")]
        pub name: String,
        #[prost(bool, tag = "2")]
        pub is_powered: bool,
        #[prost(bool, tag = "3")]
        pub ready_to_fire: bool,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Countermeasure {
        /// 1 decoy, 2 noise.
        #[prost(int32, tag = "1")]
        pub r#type: i32,
        #[prost(uint32, tag = "2")]
        pub amount: u32,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct WeaponsFrame {
        #[prost(message, optional, tag = "1")]
        pub settings: Option<WeaponsSettings>,
        /// The gun group in use, from 0.
        #[prost(uint32, tag = "2")]
        pub preset_index: u32,
        #[prost(message, repeated, tag = "4")]
        pub weapons: Vec<Weapon>,
        #[prost(message, repeated, tag = "5")]
        pub countermeasures: Vec<Countermeasure>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Vitals {
        #[prost(message, optional, tag = "1")]
        pub health: Option<Gauge>,
        #[prost(message, optional, tag = "2")]
        pub oxygen: Option<Gauge>,
        #[prost(message, optional, tag = "3")]
        pub hunger: Option<Gauge>,
        #[prost(message, optional, tag = "4")]
        pub thirst: Option<Gauge>,
        #[prost(message, optional, tag = "5")]
        pub body_temperature: Option<Gauge>,
        #[prost(float, tag = "7")]
        pub heart_rate: f32,
        #[prost(float, tag = "8")]
        pub gravity: f32,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Environment {
        #[prost(float, tag = "1")]
        pub external_temperature: f32,
        #[prost(bool, tag = "3")]
        pub breathable_atmosphere: bool,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Location {
        /// Outermost first: system, star, planet, moon, then the place.
        #[prost(message, repeated, tag = "1")]
        pub hierarchy: Vec<Named>,
        #[prost(message, optional, tag = "2")]
        pub jurisdiction: Option<Named>,
        #[prost(bool, tag = "3")]
        pub armistice_zone: bool,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Objective {
        #[prost(string, tag = "1")]
        pub text: String,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct ContractDetails {
        #[prost(string, tag = "2")]
        pub title: String,
        #[prost(string, tag = "3")]
        pub giver_name: String,
        #[prost(message, optional, tag = "4")]
        pub current_objective: Option<Objective>,
        #[prost(uint32, tag = "5")]
        pub objectives_completed: u32,
        #[prost(uint32, tag = "6")]
        pub objectives_total: u32,
        /// Milliseconds since 1970, for a contract with a time limit.
        #[prost(int64, optional, tag = "7")]
        pub ends_at_unix_ms: Option<i64>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct Contract {
        #[prost(uint32, tag = "1")]
        pub revision: u32,
        /// Sent once per revision; `Sections` keeps the last.
        #[prost(message, optional, tag = "2")]
        pub details: Option<ContractDetails>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct ActorState {
        /// 1 on foot, 2 EVA, 3 seated.
        #[prost(int32, tag = "1")]
        pub locomotion: i32,
        /// 1 pilot, 2 gunner, 3 crew.
        #[prost(int32, tag = "2")]
        pub crew_role: i32,
        /// The seat's entity name, e.g. "AEGS_Avenger_SCItem_Seat_Pilot_877343717572".
        #[prost(string, tag = "3")]
        pub seat_name: String,
        /// aUEC.
        #[prost(int64, optional, tag = "4")]
        pub uec_balance: Option<i64>,
        /// What the seat's operator is doing (2 flight, 3 combat, 4 turret, 5 missile, 6 scanning,
        /// 7 mining, 8 quantum, 9 refuel, 11 salvage; 1 inactive). Only while seated.
        #[prost(int32, optional, tag = "5")]
        pub operator_mode: Option<i32>,
        #[prost(message, optional, tag = "6")]
        pub location: Option<Location>,
        /// Absent while no contract is tracked.
        #[prost(message, optional, tag = "7")]
        pub tracked_contract: Option<Contract>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct ActorFrame {
        #[prost(message, optional, tag = "1")]
        pub vitals: Option<Vitals>,
        #[prost(message, optional, tag = "2")]
        pub state: Option<ActorState>,
        #[prost(message, optional, tag = "3")]
        pub environment: Option<Environment>,
    }
    #[derive(Clone, PartialEq, prost::Message, Serialize)]
    pub struct TurretFrame {
        #[prost(bool, tag = "1")]
        pub light_amplification: bool,
    }
    #[derive(Clone, PartialEq, prost::Message)]
    pub struct StreamResponse {
        #[prost(message, optional, tag = "3")]
        pub vehicle: Option<VehicleFrame>,
        #[prost(message, optional, tag = "4")]
        pub weapons: Option<WeaponsFrame>,
        #[prost(message, optional, tag = "6")]
        pub actor: Option<ActorFrame>,
        #[prost(message, optional, tag = "8")]
        pub turret: Option<TurretFrame>,
    }
    #[derive(Clone, PartialEq, prost::Message)]
    pub struct Empty {}
    #[derive(Clone, PartialEq, prost::Message)]
    pub struct TriggerRequest {
        #[prost(string, tag = "1")]
        pub action_name: String,
        #[prost(uint32, optional, tag = "2")]
        pub hold_ms: Option<u32>,
    }
    /// 1 ok, 2 unknown action, 3 map inactive, 4 rate limited, 5 failed, 6 hold not allowed, 7 filtered.
    #[derive(Clone, PartialEq, prost::Message)]
    pub struct TriggerResponse {
        #[prost(int32, tag = "1")]
        pub status: i32,
        #[prost(string, tag = "2")]
        pub message: String,
    }
    #[derive(Clone, PartialEq, prost::Message)]
    pub struct Triggerable {
        #[prost(string, tag = "1")]
        pub action_name: String,
    }
    #[derive(Clone, PartialEq, prost::Message)]
    pub struct ListResponse {
        #[prost(message, repeated, tag = "1")]
        pub actions: Vec<Triggerable>,
    }
}

/// What the console knows from the stream: the last of each section, while it is fresh.
#[derive(Serialize, Clone, PartialEq, Default, Debug)]
pub struct Live {
    pub vehicle: Option<pb::Vehicle>,
    pub weapons: Option<pb::WeaponsFrame>,
    pub actor: Option<pb::ActorFrame>,
    pub turret: Option<pb::TurretFrame>,
}

/// The link as the UI sees it.
#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Update {
    /// "off" (nothing answers), "linked" (the game answers but sends nothing yet, as in the
    /// menu or before your character spawns), "live" (state arriving), "locked" (the game wants
    /// a passphrase the console doesn't have, or refused the one it has).
    pub link: &'static str,
    pub port: u16,
    /// Actions the game takes by name; empty until it has listed them.
    pub actions: Vec<String>,
    pub live: Live,
}

#[derive(Default)]
struct Sections {
    vehicle: Option<(Instant, pb::Vehicle)>,
    weapons: Option<(Instant, pb::WeaponsFrame)>,
    actor: Option<(Instant, pb::ActorFrame)>,
    turret: Option<(Instant, pb::TurretFrame)>,
    /// The tracked contract's last details: the game sends them once per revision.
    contract: Option<pb::ContractDetails>,
}

impl Sections {
    fn merge(&mut self, msg: pb::StreamResponse, now: Instant) {
        if let Some(v) = msg.vehicle.and_then(|v| v.state) {
            self.vehicle = Some((now, v));
        }
        if let Some(w) = msg.weapons {
            self.weapons = Some((now, w));
        }
        if let Some(mut a) = msg.actor {
            match a.state.as_mut().and_then(|s| s.tracked_contract.as_mut()) {
                Some(c) if c.details.is_some() => self.contract = c.details.clone(),
                Some(c) => c.details = self.contract.clone(),
                None => self.contract = None,
            }
            self.actor = Some((now, a));
        }
        if let Some(t) = msg.turret {
            self.turret = Some((now, t));
        }
    }
    fn live(&self, now: Instant) -> Live {
        fn fresh<T: Clone>(s: &Option<(Instant, T)>, now: Instant) -> Option<T> {
            s.as_ref().filter(|(t, _)| now.duration_since(*t) < STALE).map(|(_, v)| v.clone())
        }
        let mut vehicle = fresh(&self.vehicle, now);
        if let Some(i) = vehicle.as_mut().and_then(|v| v.flight.as_mut()).and_then(|f| f.instruments.as_mut()) {
            still(i);
        }
        Live { vehicle, weapons: fresh(&self.weapons, now), actor: fresh(&self.actor, now), turret: fresh(&self.turret, now) }
    }
}

/// Drops the digits below what any gauge shows. A parked or hovering ship drifts by millionths, and
/// each of those would otherwise be an update for the console to work through. Fuel, shields and
/// boost stay as sent: the console measures how fast they move.
fn still(i: &mut pb::Instruments) {
    let round = |v: &mut f32| {
        if v.is_finite() && v.abs() < 1e6 {
            // Adding 0 turns -0 into 0.
            *v = (*v * 100.0).round() / 100.0 + 0.0;
        }
    };
    round(&mut i.speed);
    round(&mut i.vertical_speed_indicator);
    round(&mut i.radar_altitude);
    if let Some(h) = i.heading.as_mut() {
        round(h);
    }
    if let Some(g) = i.g_meter.as_mut() {
        round(&mut g.current);
        round(&mut g.max);
    }
}

/// One gRPC message on the wire: no compression, its length, then the bytes.
pub fn frame(msg: &impl prost::Message) -> Bytes {
    let body = msg.encode_to_vec();
    let mut b = BytesMut::with_capacity(5 + body.len());
    b.put_u8(0);
    b.put_u32(body.len() as u32);
    b.extend_from_slice(&body);
    b.freeze()
}

/// The next whole message in `buf`, if one has arrived. Compressed messages are skipped: the
/// console never asks for compression, so the game shouldn't send any.
pub fn take(buf: &mut BytesMut) -> Option<Option<Bytes>> {
    if buf.len() < 5 {
        return None;
    }
    let len = u32::from_be_bytes([buf[1], buf[2], buf[3], buf[4]]) as usize;
    if buf.len() < 5 + len {
        return None;
    }
    let compressed = buf[0] != 0;
    buf.advance(5);
    let body = buf.split_to(len).freeze();
    Some((!compressed).then_some(body))
}

/// An open connection to the game: the HTTP/2 client, its port and the authorization header.
#[derive(Clone)]
struct Client {
    h2: h2::client::SendRequest<Bytes>,
    port: u16,
    auth: Option<http::HeaderValue>,
}

/// The open link, for actions; None while the game doesn't answer.
pub struct Link {
    client: Mutex<Option<Client>>,
    /// A recording in progress: raw messages as the game sent them, for a bug report or to
    /// check a new game build. Every field is kept, including the ones the console doesn't read.
    rec: Mutex<Option<Recording>>,
}

impl Default for Link {
    fn default() -> Self {
        Link { client: Mutex::new(None), rec: Mutex::new(None) }
    }
}

/// About ten minutes of the stream.
const REC_MAX: usize = 12_000;

pub struct Recording {
    start: Instant,
    actions: Vec<String>,
    frames: Vec<(u32, Bytes)>,
    /// Each action sent through the game while recording: ms, name, what the game said.
    presses: Vec<(u32, String, String)>,
}

impl Link {
    pub fn record(&self) {
        *self.rec.lock().unwrap() = Some(Recording { start: Instant::now(), actions: vec![], frames: vec![], presses: vec![] });
    }
    /// Ends the recording: a JSON header line, then each message as milliseconds since the
    /// start (u32, big-endian), its length (u32) and its bytes. docs/telemetry.md reads it.
    pub fn stop(&self) -> Option<Vec<u8>> {
        let r = self.rec.lock().unwrap().take()?;
        let head = serde_json::json!({ "app": "edge-cockpit", "format": 1, "service": SERVICE, "actions": r.actions, "presses": r.presses, "frames": r.frames.len() });
        let mut out = head.to_string().into_bytes();
        out.push(b'\n');
        for (ms, b) in r.frames {
            out.extend_from_slice(&ms.to_be_bytes());
            out.extend_from_slice(&(b.len() as u32).to_be_bytes());
            out.extend_from_slice(&b);
        }
        Some(out)
    }
    fn keep(&self, msg: &Bytes, actions: &[String]) {
        if let Some(r) = self.rec.lock().unwrap().as_mut() {
            if r.actions.is_empty() {
                r.actions = actions.to_vec();
            }
            if r.frames.len() < REC_MAX {
                r.frames.push((r.start.elapsed().as_millis().min(u32::MAX as u128) as u32, msg.clone()));
            }
        }
    }
}

fn request(client: &Client, method: &str) -> http::Request<()> {
    let mut b = http::Request::builder()
        .method("POST")
        .uri(format!("http://127.0.0.1:{}/{SERVICE}/{method}", client.port))
        .header("content-type", "application/grpc")
        .header("te", "trailers");
    if let Some(auth) = &client.auth {
        b = b.header("authorization", auth);
    }
    b.body(()).expect("static request")
}

/// The authorization header for a passphrase, marked so it never shows in debug output.
fn bearer(passphrase: &str) -> Option<http::HeaderValue> {
    let mut v = http::HeaderValue::from_str(&format!("Bearer {passphrase}")).ok()?;
    v.set_sensitive(true);
    Some(v)
}

/// gRPC status codes the console acts on.
const UNAVAILABLE: i32 = 14;
const UNAUTHENTICATED: i32 = 16;

/// Why a call or the stream ended.
#[derive(Debug, PartialEq)]
enum Fail {
    /// The game's gRPC status.
    Status(i32),
    /// The connection itself.
    Io(String),
}

impl Fail {
    fn io(e: impl std::fmt::Display) -> Fail {
        Fail::Io(e.to_string())
    }
}

impl std::fmt::Display for Fail {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Fail::Status(s) => write!(f, "grpc-status {s}"),
            Fail::Io(e) => f.write_str(e),
        }
    }
}

fn grpc_status(h: &http::HeaderMap) -> Option<i32> {
    h.get("grpc-status").and_then(|v| v.to_str().ok()).and_then(|s| s.parse().ok())
}

/// A call with one message each way.
async fn unary<Req: prost::Message, Resp: prost::Message + Default>(client: &Client, method: &str, msg: &Req) -> Result<Resp, Fail> {
    let mut ready = client.h2.clone().ready().await.map_err(Fail::io)?;
    let (resp, mut send) = ready.send_request(request(client, method), false).map_err(Fail::io)?;
    send.send_data(frame(msg), true).map_err(Fail::io)?;
    let resp = resp.await.map_err(Fail::io)?;
    // A failure with no body comes back as headers only.
    if let Some(s) = grpc_status(resp.headers()).filter(|s| *s != 0) {
        return Err(Fail::Status(s));
    }
    let mut body = resp.into_body();
    let mut buf = BytesMut::new();
    while let Some(chunk) = body.data().await {
        let chunk = chunk.map_err(Fail::io)?;
        let _ = body.flow_control().release_capacity(chunk.len());
        buf.extend_from_slice(&chunk);
    }
    if let Some(s) = body.trailers().await.ok().flatten().as_ref().and_then(grpc_status).filter(|s| *s != 0) {
        return Err(Fail::Status(s));
    }
    match take(&mut buf) {
        Some(Some(b)) => Resp::decode(b).map_err(Fail::io),
        _ => Err(Fail::Io("empty reply".into())),
    }
}

impl Link {
    /// Asks the game to run an action. Ok("ok") when it did; otherwise why not:
    /// "no-link", "unknown", "inactive", "rate-limited", "failed", "hold", "filtered".
    pub async fn trigger(&self, action: &str, hold_ms: Option<u32>) -> Result<&'static str, String> {
        let Some(client) = self.client.lock().unwrap().clone() else { return Ok("no-link") };
        let req = pb::TriggerRequest { action_name: action.to_string(), hold_ms };
        let call = unary::<_, pb::TriggerResponse>(&client, "TriggerGameAction", &req);
        let out = match tokio::time::timeout(Duration::from_millis(1500), call).await {
            Ok(Ok(resp)) => Ok(status_name(resp.status)),
            Ok(Err(e)) => Err(e.to_string()),
            Err(_) => Err("timeout".to_string()),
        };
        if let Some(r) = self.rec.lock().unwrap().as_mut() {
            let said = match &out { Ok(s) => s.to_string(), Err(e) => e.clone() };
            r.presses.push((r.start.elapsed().as_millis().min(u32::MAX as u128) as u32, action.to_string(), said));
        }
        out
    }
}

pub fn status_name(s: i32) -> &'static str {
    match s {
        1 => "ok",
        2 => "unknown",
        3 => "inactive",
        4 => "rate-limited",
        6 => "hold",
        7 => "filtered",
        _ => "failed",
    }
}

/// The port the game listens on: `grpc.client.server.port` in the channel's user.cfg, or 2942.
pub fn port_for(channel: Option<&Path>) -> u16 {
    channel
        .and_then(|c| std::fs::read_to_string(c.join("user.cfg")).ok())
        .and_then(|cfg| cfg_value(&cfg, "grpc.client.server.port"))
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_PORT)
}

fn cfg_key(line: &str) -> Option<(String, &str)> {
    let line = line.trim();
    if line.starts_with(';') || line.starts_with("--") || line.starts_with('#') {
        return None;
    }
    let (k, v) = line.split_once('=').or_else(|| line.split_once(char::is_whitespace))?;
    Some((k.trim().to_ascii_lowercase().replace('-', "."), v.trim()))
}

fn cfg_value(cfg: &str, key: &str) -> Option<String> {
    cfg.lines().filter_map(cfg_key).filter(|(k, _)| k == key).map(|(_, v)| v.to_string()).next_back()
}

/// The two lines that turn the game's telemetry on, and let it take actions.
pub const CFG_KEY: &str = "server.game.telemetry.enabled";
pub const CFG_ACTIONS: &str = "server.game.telemetry.trigger.actions.enabled";
const CFG_PASSPHRASE: &str = "server.game.telemetry.passphrase";

/// user.cfg with telemetry turned on or off: our two lines are added or taken out, the rest kept.
pub fn with_telemetry(cfg: &str, on: bool) -> String {
    let nl = if cfg.contains("\r\n") { "\r\n" } else { "\n" };
    let ours = |k: &str| k == CFG_KEY || k == CFG_ACTIONS;
    let mut lines: Vec<String> = cfg.lines().filter(|l| cfg_key(l).is_none_or(|(k, _)| !ours(&k))).map(str::to_string).collect();
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
    if on {
        lines.extend([CFG_KEY, CFG_ACTIONS].map(|k| format!("{k}=1")));
    }
    let mut out = lines.join(nl);
    if !out.is_empty() {
        out.push_str(nl);
    }
    out
}

/// Whether user.cfg turns `key` on.
pub fn cfg_on(cfg: &str, key: &str) -> bool {
    cfg_value(cfg, key).is_some_and(|v| matches!(v.to_ascii_lowercase().as_str(), "1" | "true"))
}

/// The passphrase the game asks for: from the channel's user.cfg when the player set one there,
/// else the one the game made and saved in the player's profile (the newest, with several).
pub fn passphrase_for(channel: &Path) -> Option<String> {
    let cfg = std::fs::read_to_string(channel.join("user.cfg")).ok().and_then(|c| cfg_value(&c, CFG_PASSPHRASE));
    if let Some(p) = cfg.map(|p| p.trim_matches('"').to_string()).filter(|p| usable(p)) {
        return Some(p);
    }
    let clients = dir_named(&dir_named(channel, "USER")?, "Client")?;
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = std::fs::read_dir(clients)
        .ok()?
        .flatten()
        .filter_map(|c| {
            let file = dir_named(&dir_named(&c.path(), "Profiles")?, "default")?.join("attributes.xml");
            Some((file.metadata().ok()?.modified().ok()?, file))
        })
        .collect();
    files.sort_by_key(|f| std::cmp::Reverse(f.0));
    files.iter().find_map(|(_, f)| passphrase_in(&String::from_utf8_lossy(&std::fs::read(f).ok()?)))
}

/// A folder in `parent` by name, whatever its case (the game has written both `user` and `USER`).
fn dir_named(parent: &Path, name: &str) -> Option<PathBuf> {
    std::fs::read_dir(parent).ok()?.flatten().find(|e| e.file_name().eq_ignore_ascii_case(name)).map(|e| e.path())
}

/// The game takes up to 128 printable ASCII characters.
fn usable(p: &str) -> bool {
    !p.is_empty() && p.len() <= 128 && p.bytes().all(|b| (0x20..0x7f).contains(&b))
}

/// The passphrase row of a profile: `<Attr name="GameTelemetryPassphrase" value="…"/>`.
fn passphrase_in(xml: &str) -> Option<String> {
    let row = xml.split('<').find(|t| t.starts_with("Attr") && t.contains("\"GameTelemetryPassphrase\""))?;
    let value = row.split_once("value=\"")?.1.split_once('"')?.0;
    let p = value.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&");
    usable(p.trim()).then(|| p.trim().to_string())
}

/// The game's action names, and when to ask again: soon while it gives none, rarely after.
async fn list_actions(client: &Client) -> (Vec<String>, Duration) {
    match tokio::time::timeout(Duration::from_secs(2), unary::<_, pb::ListResponse>(client, "ListTriggerableActions", &pb::Empty {})).await {
        Ok(Ok(list)) if !list.actions.is_empty() => (list.actions.into_iter().map(|a| a.action_name).collect(), Duration::from_secs(60)),
        _ => (vec![], Duration::from_secs(5)),
    }
}

struct AbortOnDrop(tokio::task::JoinHandle<()>);
impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// "live" while any section is fresh, else "linked": the game answers but shares nothing yet.
fn state_of(live: &Live) -> &'static str {
    if live.vehicle.is_some() || live.weapons.is_some() || live.actor.is_some() { "live" } else { "linked" }
}

/// The channel folders next to `channel` (LIVE, PTU…) that exist.
pub fn sibling_channels(channel: &Path) -> Vec<PathBuf> {
    let Some(root) = channel.parent() else { return vec![channel.to_path_buf()] };
    let mut out: Vec<PathBuf> = crate::game::CHANNELS.iter().map(|c| root.join(c)).filter(|p| p.is_dir()).collect();
    if !out.iter().any(|p| p == channel) {
        out.push(channel.to_path_buf());
    }
    out
}

/// Follows the game link for as long as the app runs. `channel` names the game's folder (for
/// the port and the passphrase), `emit` gets every change, `link` keeps the connection for actions.
pub async fn run(link: std::sync::Arc<Link>, channel: impl Fn() -> Option<PathBuf>, emit: impl Fn(Update)) {
    let mut last: Option<Update> = None;
    let mut send = |u: Update, again: bool| {
        if again || last.as_ref() != Some(&u) {
            emit(u.clone());
            last = Some(u);
        }
    };
    // What the game refused: not sent again until it changes, or the game restarts.
    let mut refused: Option<Option<String>> = None;
    loop {
        let folder = channel();
        let port = port_for(folder.as_deref());
        let passphrase = folder.as_deref().and_then(passphrase_for);
        let state = if refused.as_ref() == Some(&passphrase) {
            match connect(port).await {
                Ok(_) => "locked",
                Err(_) => {
                    refused = None;
                    "off"
                }
            }
        } else {
            let end = session(&link, port, passphrase.as_deref(), &mut send).await;
            *link.client.lock().unwrap() = None;
            match end {
                Err(Fail::Status(UNAUTHENTICATED)) => {
                    refused = Some(passphrase);
                    "locked"
                }
                // Telemetry is on but the game hasn't made a passphrase yet.
                Err(Fail::Status(UNAVAILABLE)) => "locked",
                _ => "off",
            }
        };
        send(Update { link: state, port, actions: vec![], live: Live::default() }, false);
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
}

async fn connect(port: u16) -> Result<tokio::net::TcpStream, Fail> {
    tokio::time::timeout(Duration::from_secs(1), tokio::net::TcpStream::connect(("127.0.0.1", port))).await.map_err(Fail::io)?.map_err(Fail::io)
}

async fn session(link: &Link, port: u16, passphrase: Option<&str>, send: &mut impl FnMut(Update, bool)) -> Result<(), Fail> {
    let tcp = connect(port).await?;
    let _ = tcp.set_nodelay(true);
    let (h2, conn) = h2::client::handshake(tcp).await.map_err(Fail::io)?;
    let driver = tokio::spawn(async move {
        let _ = conn.await;
    });
    let result = stream(link, Client { h2, port, auth: passphrase.and_then(bearer) }, send).await;
    driver.abort();
    result
}

async fn stream(link: &Link, client: Client, send: &mut impl FnMut(Update, bool)) -> Result<(), Fail> {
    let port = client.port;
    // The stream first: a wrong passphrase is then refused once, not on every call.
    let mut ready = client.h2.clone().ready().await.map_err(Fail::io)?;
    let (resp, mut tx) = ready.send_request(request(&client, "TelemetryStream"), false).map_err(Fail::io)?;
    tx.send_data(frame(&pb::Empty {}), true).map_err(Fail::io)?;
    let resp = resp.await.map_err(Fail::io)?;
    if let Some(s) = grpc_status(resp.headers()).filter(|s| *s != 0) {
        return Err(Fail::Status(s));
    }
    // The actions the game takes. Asked again while streaming: in the menu or while a map loads
    // it may give none, or no answer in time.
    let mut actions: Vec<String> = vec![];
    let shared = std::sync::Arc::new(Mutex::new(actions.clone()));
    let ask = {
        let (client, shared) = (client.clone(), shared.clone());
        async move {
            loop {
                let (got, next) = list_actions(&client).await;
                *shared.lock().unwrap() = got;
                tokio::time::sleep(next).await;
            }
        }
    };
    // Not before the first frame, or a second without one: the game opens the stream first and
    // refuses a wrong passphrase after, and it must not be sent twice.
    let mut ask = Some(ask);
    let mut _asking = None;
    let opened = Instant::now();
    *link.client.lock().unwrap() = Some(client);
    let mut body = resp.into_body();
    let mut buf = BytesMut::new();
    let mut sections = Sections::default();
    let mut emitted = Instant::now() - EMIT_EVERY;
    let mut beat = Instant::now();
    let mut pending = false;
    let mut heard = false;
    loop {
        let now_actions = shared.lock().unwrap().clone();
        if now_actions != actions {
            actions = now_actions;
            pending = true;
        }
        // Wake at least every half second, so a section that stopped arriving goes stale.
        let next = tokio::time::timeout(Duration::from_millis(500), body.data()).await;
        let now = Instant::now();
        match next {
            Ok(Some(chunk)) => {
                let chunk = chunk.map_err(Fail::io)?;
                let _ = body.flow_control().release_capacity(chunk.len());
                buf.extend_from_slice(&chunk);
                while let Some(msg) = take(&mut buf) {
                    heard = true;
                    if let Some(b) = &msg {
                        link.keep(b, &actions);
                    }
                    if let Some(m) = msg.and_then(|b| pb::StreamResponse::decode(b).ok()) {
                        sections.merge(m, now);
                        pending = true;
                    }
                }
            }
            // The status comes last: the player made a new passphrase, or the game is closing.
            Ok(None) => {
                return match body.trailers().await.ok().flatten().as_ref().and_then(grpc_status) {
                    // Once it has streamed, "unavailable" is the game going, not a missing passphrase.
                    Some(s) if s != 0 && !(heard && s == UNAVAILABLE) => Err(Fail::Status(s)),
                    _ => Ok(()),
                }
            }
            Err(_) => pending = true,
        }
        if heard || now.duration_since(opened) >= Duration::from_secs(1) {
            _asking = _asking.or_else(|| ask.take().map(|a| AbortOnDrop(tokio::spawn(a))));
        }
        if pending && now.duration_since(emitted) >= EMIT_EVERY {
            pending = false;
            emitted = now;
            let live = sections.live(now);
            // Nothing new goes out once a second all the same: what the console times (a rate, a
            // warning that has to last) needs to see that it stood still.
            let again = now.duration_since(beat) >= BEAT;
            if again {
                beat = now;
            }
            send(Update { link: state_of(&live), port, actions: actions.clone(), live }, again);
        }
    }
}

use prost::Message as _;

#[cfg(test)]
mod tests {
    use super::*;

    fn prospector() -> pb::StreamResponse {
        let av = |enabled, active| Some(pb::Availability { enabled, active });
        pb::StreamResponse {
            vehicle: Some(pb::VehicleFrame {
                state: Some(pb::Vehicle {
                    name: "MISC_Prospector_877602860529".into(),
                    class_name: "MISC_Prospector".into(),
                    annunciators: Some(pb::Annunciators { pwr: 1, wpn: 1, thr: 2, shld: 4, cool: 2, qdrv: 2, radr: 1, prox: 1, hit: 1, misl: 1 }),
                    flight: Some(pb::Flight {
                        state: Some(pb::FlightState { is_landed: true, gear: Some(3), vtol: Some(3) }),
                        settings: Some(pb::FlightSettings { ifcs_coupled: av(true, true), ifcs_esp: av(true, false), ifcs_speed_limiter: av(true, true), ..Default::default() }),
                        instruments: Some(pb::Instruments { speed: 0.0, boost: Some(pb::Boost { reserves: 1.0, ..Default::default() }), radar_altitude: 4.433704, vertical_speed_indicator: 0.0, ..Default::default() }),
                    }),
                    power: Some(pb::Power { powerplants: true, engines: false, weapons: true, shield_generators: true, ..Default::default() }),
                    shields: Some(pb::Shields { level: 1.0, faces: vec![1.0] }),
                    health: Some(1.0),
                    master_mode: Some(pb::MasterMode { mode: 2, spooled: true }),
                    ..Default::default()
                }),
            }),
            weapons: Some(pb::WeaponsFrame {
                settings: Some(pb::WeaponsSettings { gimbals_locked: true, staggered_fire: false }),
                preset_index: 0,
                weapons: vec![pb::Weapon { name: "KLWE_LaserRepeater_S1".into(), is_powered: true, ready_to_fire: true }; 2],
                countermeasures: vec![pb::Countermeasure { r#type: 1, amount: 48 }, pb::Countermeasure { r#type: 2, amount: 5 }],
            }),
            actor: None,
            turret: None,
        }
    }

    #[test]
    fn a_drift_too_small_to_show_is_no_change() {
        let t0 = Instant::now();
        let live = |vsi: f32, speed: f32, h2: f32| {
            let mut m = prospector();
            let i = m.vehicle.as_mut().unwrap().state.as_mut().unwrap().flight.as_mut().unwrap().instruments.as_mut().unwrap();
            (i.vertical_speed_indicator, i.speed, i.hydrogen_fuel) = (vsi, speed, Some(h2));
            let mut s = Sections::default();
            s.merge(m, t0);
            s.live(t0)
        };
        assert_eq!(live(-1.3e-7, 0.0005, 0.9), live(2.2e-7, 0.0001, 0.9));
        assert_ne!(live(0.0, 0.1, 0.9), live(0.0, 0.2, 0.9));
        // Fuel goes down in small steps, and the burn rate is worked out from them.
        assert_ne!(live(0.0, 0.0, 0.9999), live(0.0, 0.0, 0.9998));
        // No ground in range is still the largest float.
        let mut i = pb::Instruments { radar_altitude: f32::MAX, ..Default::default() };
        still(&mut i);
        assert_eq!(i.radar_altitude, f32::MAX);
    }

    #[test]
    fn frames_round_trip_in_pieces() {
        let mut wire = BytesMut::new();
        wire.extend_from_slice(&frame(&prospector()));
        wire.extend_from_slice(&frame(&pb::StreamResponse::default()));
        // Arriving a few bytes at a time, as HTTP/2 data frames may split it.
        let mut buf = BytesMut::new();
        let mut got = vec![];
        for piece in wire.chunks(7) {
            buf.extend_from_slice(piece);
            while let Some(m) = take(&mut buf) {
                got.push(pb::StreamResponse::decode(m.unwrap()).unwrap());
            }
        }
        assert_eq!(got, vec![prospector(), pb::StreamResponse::default()]);
        assert!(buf.is_empty());
    }

    #[test]
    fn skips_fields_it_does_not_read() {
        // A field the console doesn't describe (force feedback, 7) decodes as if absent.
        let mut b = prospector().encode_to_vec();
        b.extend_from_slice(&[0x3a, 0x02, 0x25, 0x00]);
        assert_eq!(pb::StreamResponse::decode(&b[..]).unwrap(), prospector());
    }

    /// Fields as the game puts them on the wire, from a real Avenger Titan frame: hydrogen,
    /// G meter (current 0 left out), heading, the full power set and the balance.
    #[test]
    fn reads_gauge_fields() {
        let mut ins = Vec::new();
        ins.extend_from_slice(&[0x15]); ins.extend_from_slice(&0.9986225f32.to_le_bytes()); // 2 hydrogen_fuel
        ins.extend_from_slice(&[0x22, 0x05, 0x15]); ins.extend_from_slice(&3.4770613f32.to_le_bytes()); // 4 g_meter { max }
        ins.extend_from_slice(&[0x55]); ins.extend_from_slice(&359.99857f32.to_le_bytes()); // 10 heading
        let i = pb::Instruments::decode(&ins[..]).unwrap();
        assert_eq!(i.hydrogen_fuel, Some(0.9986225));
        assert_eq!(i.g_meter, Some(pb::Gauge { current: 0.0, max: 3.4770613 }));
        assert_eq!(i.heading, Some(359.99857));
        assert_eq!(pb::Instruments::decode(&[][..]).unwrap().hydrogen_fuel, None);
        let mut qt = vec![0x1d];
        qt.extend_from_slice(&0.75f32.to_le_bytes()); // 3 quantum_fuel
        assert_eq!(pb::Instruments::decode(&qt[..]).unwrap().quantum_fuel, Some(0.75));
        // Doors open and locked; hull at exactly 0 is a reading, not a gap; gun group 2.
        let v = pb::Vehicle::decode(&[0x32, 4, 0x08, 1, 0x10, 2, 0x5d, 0, 0, 0, 0][..]).unwrap();
        assert_eq!((v.doors, v.health), (Some(pb::DoorState { open_state: 1, lock_state: 2 }), Some(0.0)));
        // Quantum travel: travelling (4) to a named place, 2 s and 5 m out.
        let mut qt = vec![0x08, 4, 0x22, 5, 0x12, 3, b'H', b'U', b'R', 0x2d];
        qt.extend_from_slice(&2f32.to_le_bytes());
        qt.push(0x31);
        qt.extend_from_slice(&5f64.to_le_bytes());
        let q = pb::QuantumTravel::decode(&qt[..]).unwrap();
        assert_eq!((q.state, q.destination.unwrap().display_name.as_str(), q.eta_seconds, q.remaining_distance_m), (4, "HUR", Some(2.0), Some(5.0)));
        // Shields: the level, then the faces packed in one field: front half down, back whole.
        let mut sh = vec![0x0d];
        for (i, f) in [0.75f32, 0.5, 1.0].iter().enumerate() {
            if i == 1 { sh.extend_from_slice(&[0x12, 8]); }
            sh.extend_from_slice(&f.to_le_bytes());
        }
        assert_eq!(pb::Shields::decode(&sh[..]).unwrap(), pb::Shields { level: 0.75, faces: vec![0.5, 1.0] });
        assert_eq!(pb::WeaponsFrame::decode(&[0x10, 1][..]).unwrap().preset_index, 1);
        // powerplants, engines, weapons, coolers, life support, sensors, shield generators and emitters on; no gravity generators.
        let p = pb::Power::decode(&[0x08, 1, 0x10, 1, 0x18, 1, 0x20, 1, 0x28, 1, 0x38, 1, 0x40, 1, 0x48, 1][..]).unwrap();
        assert!(p.coolers && p.life_support && p.sensors && p.shield_emitters && !p.gravity_generators);
        // uec_balance 15001986 as a varint.
        let mut a = vec![0x20];
        let mut n = 15001986u64;
        while n >= 0x80 { a.push((n as u8) | 0x80); n >>= 7; }
        a.push(n as u8);
        assert_eq!(pb::ActorState::decode(&a[..]).unwrap().uec_balance, Some(15001986));
        // A weapon's class name (1) and a seat name (3); a turret frame with light amplification on.
        let mut w = vec![0x0a, 21];
        w.extend_from_slice(b"KLWE_LaserRepeater_S1");
        w.extend_from_slice(&[0x10, 1, 0x18, 1]);
        let w = pb::Weapon::decode(&w[..]).unwrap();
        assert_eq!((w.name.as_str(), w.is_powered, w.ready_to_fire), ("KLWE_LaserRepeater_S1", true, true));
        let mut st = vec![0x10, 2, 0x1a, 11];
        st.extend_from_slice(b"Turret_Seat");
        let st = pb::ActorState::decode(&st[..]).unwrap();
        assert_eq!((st.crew_role, st.seat_name.as_str()), (2, "Turret_Seat"));
        // Operator mode 7 (mining).
        assert_eq!(pb::ActorState::decode(&[0x28, 7][..]).unwrap().operator_mode, Some(7));
        let r = pb::StreamResponse::decode(&[0x42, 2, 0x08, 1][..]).unwrap();
        assert!(r.turret.unwrap().light_amplification);
    }

    #[test]
    fn sections_go_stale() {
        let t0 = Instant::now();
        let mut s = Sections::default();
        s.merge(prospector(), t0);
        // A later frame with only the weapons keeps the ship.
        s.merge(pb::StreamResponse { weapons: prospector().weapons, ..Default::default() }, t0 + Duration::from_millis(500));
        assert!(s.live(t0 + Duration::from_millis(600)).vehicle.is_some());
        let later = s.live(t0 + STALE + Duration::from_millis(100));
        assert!(later.vehicle.is_none());
        assert!(later.weapons.is_some());
    }

    #[test]
    fn keeps_the_contract_between_revisions() {
        let actor = |c: Option<pb::Contract>| pb::StreamResponse { actor: Some(pb::ActorFrame { state: Some(pb::ActorState { tracked_contract: c, ..Default::default() }), ..Default::default() }), ..Default::default() };
        let title = |s: &Sections, now| s.live(now).actor.and_then(|a| a.state).and_then(|s| s.tracked_contract).and_then(|c| c.details).map(|d| d.title);
        let (mut s, now) = (Sections::default(), Instant::now());
        s.merge(actor(Some(pb::Contract { revision: 1, details: Some(pb::ContractDetails { title: "Deliver".into(), ..Default::default() }) })), now);
        s.merge(actor(Some(pb::Contract { revision: 1, details: None })), now);
        assert_eq!(title(&s, now).as_deref(), Some("Deliver"));
        // Untracked, then another whose details haven't come yet: the old ones are gone.
        s.merge(actor(None), now);
        s.merge(actor(Some(pb::Contract { revision: 2, details: None })), now);
        assert_eq!(title(&s, now), None);
    }

    #[test]
    fn user_cfg_lines() {
        let cfg = "r_DisplayInfo = 0\r\n; note\r\nserver.game.telemetry.enabled = 0\r\n\r\n";
        let on = with_telemetry(cfg, true);
        assert_eq!(on, "r_DisplayInfo = 0\r\n; note\r\nserver.game.telemetry.enabled=1\r\nserver.game.telemetry.trigger.actions.enabled=1\r\n");
        assert!(cfg_on(&on, CFG_KEY) && cfg_on(&on, CFG_ACTIONS) && !cfg_on(cfg, CFG_KEY));
        assert_eq!(with_telemetry(&on, true), on);
        assert_eq!(with_telemetry(&on, false), "r_DisplayInfo = 0\r\n; note\r\n");
        // A passphrase the player set stays.
        assert_eq!(with_telemetry("server.game.telemetry.enabled=1\nserver.game.telemetry.passphrase = abc\n", false), "server.game.telemetry.passphrase = abc\n");
        assert_eq!(with_telemetry("server.game.telemetry.enabled=1\n", false), "");
        assert_eq!(port_for(None), DEFAULT_PORT);
        assert_eq!(cfg_value("grpc.client.server.port = 2950\n", "grpc.client.server.port").as_deref(), Some("2950"));
    }

    #[test]
    fn finds_the_passphrase() {
        let row = |v: &str| format!("<Attributes Version=\"35\">\n <Attr name=\"Other\" value=\"1\"/>\n <Attr name=\"GameTelemetryPassphrase\" value=\"{v}\"/>\n</Attributes>");
        assert_eq!(passphrase_in(&row("pilot&amp;co 7")).as_deref(), Some("pilot&co 7"));
        assert_eq!(passphrase_in(&row("")), None);
        assert_eq!(passphrase_in(&row("pil\u{f6}t")), None);
        assert_eq!(passphrase_in("<Attributes><Attr name=\"Other\" value=\"1\"/></Attributes>"), None);

        let root = std::env::temp_dir().join(format!("ec-pass-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(passphrase_for(&root), None);
        let profile = root.join("user").join("client").join("0").join("Profiles").join("default");
        std::fs::create_dir_all(&profile).unwrap();
        assert_eq!(passphrase_for(&root), None);
        std::fs::write(profile.join("attributes.xml"), row("from-the-game")).unwrap();
        assert_eq!(passphrase_for(&root).as_deref(), Some("from-the-game"));
        // One the player sets in user.cfg is the one the game uses.
        std::fs::write(root.join("user.cfg"), "server.game.telemetry.passphrase = mine\n").unwrap();
        assert_eq!(passphrase_for(&root).as_deref(), Some("mine"));
        std::fs::remove_dir_all(&root).unwrap();
        // It never shows when a request is printed.
        assert!(!format!("{:?}", bearer("mine").unwrap()).contains("mine"));
    }

    #[test]
    fn status_names() {
        assert_eq!(status_name(1), "ok");
        assert_eq!(status_name(7), "filtered");
        assert_eq!(status_name(0), "failed");
    }

    const PASS: &str = "Bearer open-sesame";

    /// A stand-in game: wants the passphrase, answers ListTriggerableActions and
    /// TriggerGameAction, streams a few frames, then ends the stream with `last`.
    async fn game(listener: tokio::net::TcpListener, last: &'static str, calls: std::sync::Arc<Mutex<Vec<String>>>) {
        while let Ok((tcp, _)) = listener.accept().await {
            let calls = calls.clone();
            tokio::spawn(async move {
                let Ok(mut conn) = h2::server::handshake(tcp).await else { return };
                while let Some(Ok((req, mut respond))) = conn.accept().await {
                    let path = req.uri().path().to_string();
                    calls.lock().unwrap().push(path.rsplit('/').next().unwrap().to_string());
                    let known = req.headers().get("authorization").is_some_and(|v| v == PASS);
                    tokio::spawn(async move {
                        let head = http::Response::builder().header("content-type", "application/grpc");
                        if !known {
                            respond.send_response(head.header("grpc-status", "16").body(()).unwrap(), true).unwrap();
                            return;
                        }
                        let mut tx = respond.send_response(head.body(()).unwrap(), false).unwrap();
                        let mut trailers = http::HeaderMap::new();
                        trailers.insert("grpc-status", "0".parse().unwrap());
                        if path.ends_with("/ListTriggerableActions") {
                            tx.send_data(frame(&pb::ListResponse { actions: vec![pb::Triggerable { action_name: "v_lights".into() }] }), false).unwrap();
                        } else if path.ends_with("/TriggerGameAction") {
                            tx.send_data(frame(&pb::TriggerResponse { status: 7, message: String::new() }), false).unwrap();
                        } else {
                            for _ in 0..4 {
                                tx.send_data(frame(&prospector()), false).unwrap();
                                tokio::time::sleep(Duration::from_millis(60)).await;
                            }
                            tokio::time::sleep(Duration::from_millis(200)).await;
                            trailers.insert("grpc-status", last.parse().unwrap());
                        }
                        tx.send_trailers(trailers).unwrap();
                    });
                }
            });
        }
    }

    #[test]
    fn recordings_keep_the_raw_frames() {
        let recorder = Link::default();
        recorder.record();
        recorder.keep(&frame(&prospector()).slice(5..), &["v_lights".to_string()]);
        let file = recorder.stop().unwrap();
        let nl = file.iter().position(|b| *b == b'\n').unwrap();
        let head: serde_json::Value = serde_json::from_slice(&file[..nl]).unwrap();
        assert_eq!(head["frames"], 1);
        let len = u32::from_be_bytes(file[nl + 5..nl + 9].try_into().unwrap()) as usize;
        assert_eq!(pb::StreamResponse::decode(&file[nl + 9..nl + 9 + len]).unwrap(), prospector());
    }

    #[tokio::test]
    async fn talks_to_a_game() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let calls = std::sync::Arc::new(Mutex::new(vec![]));
        tokio::spawn(game(listener, "16", calls.clone()));
        let link = Link::default();
        // No passphrase, or the wrong one: refused after a single call.
        for wrong in [None, Some("closed")] {
            calls.lock().unwrap().clear();
            assert_eq!(session(&link, port, wrong, &mut |_, _| panic!("nothing to show")).await, Err(Fail::Status(UNAUTHENTICATED)));
            assert_eq!(*calls.lock().unwrap(), ["TelemetryStream"]);
        }
        let mut seen = vec![];
        let mut keep = |u, _| seen.push(u);
        let streaming = session(&link, port, Some("open-sesame"), &mut keep);
        let (result, status) = tokio::join!(streaming, async {
            tokio::time::sleep(Duration::from_millis(150)).await;
            link.trigger("v_lights", None).await
        });
        // The stream closes with "unauthenticated" when the player makes a new passphrase.
        assert_eq!(result, Err(Fail::Status(UNAUTHENTICATED)));
        assert_eq!(status, Ok("filtered"));
        let last = seen.iter().rev().find(|u| u.live.vehicle.is_some()).expect("a ship");
        assert_eq!(last.link, "live");
        assert_eq!(last.actions, vec!["v_lights".to_string()]);
        assert_eq!(last.live.vehicle.as_ref().unwrap().class_name, "MISC_Prospector");
        assert_eq!(last.live.weapons.as_ref().unwrap().countermeasures[0].amount, 48);
    }

    /// A refused passphrase is sent once; the new one from the player's profile gets in.
    #[tokio::test]
    async fn waits_for_a_new_passphrase() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let calls = std::sync::Arc::new(Mutex::new(vec![]));
        tokio::spawn(game(listener, "0", calls.clone()));
        let root = std::env::temp_dir().join(format!("ec-link-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let cfg = |p: &str| std::fs::write(root.join("user.cfg"), format!("grpc.client.server.port={port}\nserver.game.telemetry.passphrase={p}\n")).unwrap();
        cfg("closed");
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let folder = root.clone();
        let task = tokio::spawn(run(Default::default(), move || Some(folder.clone()), move |u| tx.send(u.link).unwrap()));
        assert_eq!(rx.recv().await, Some("locked"));
        tokio::time::sleep(Duration::from_millis(3500)).await;
        assert_eq!(calls.lock().unwrap().len(), 1);
        cfg("open-sesame");
        assert_eq!(rx.recv().await, Some("live"));
        task.abort();
        std::fs::remove_dir_all(&root).unwrap();
    }
}
