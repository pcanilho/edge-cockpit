//! The console's telemetry link against CIG's own SDK: every field it reads is in the official
//! schema under the same name and number, and it links to the official mock game as to the real one.

use edge_cockpit_contract::telemetry::{pb, run, status_name, Link, Update};
use prost::Message;
use prost_types::{field_descriptor_proto::Type, DescriptorProto, FileDescriptorSet};
use sc_telemetry_mock::{sample_frames, ListActions, MockServer, MockServerBuilder};
use sc_telemetry_proto::v1::{self, TelemetryStreamResponse, TriggerGameActionStatus as Status};
use serde_json::{json, Map, Value};
use std::{collections::BTreeMap, path::PathBuf, process::Command, sync::Arc, time::Duration};
use tokio::sync::mpsc::UnboundedReceiver;

const PASS: &str = "test & passphrase";

// ---- The schema ----

/// The official .proto files, compiled by protoc from the SDK checkout cargo made.
fn schema() -> FileDescriptorSet {
    let meta = Command::new(env!("CARGO")).args(["metadata", "--format-version", "1"]).current_dir(env!("CARGO_MANIFEST_DIR")).output().unwrap();
    let meta: Value = serde_json::from_slice(&meta.stdout).expect("cargo metadata");
    let sdk = meta["packages"].as_array().unwrap().iter().find(|p| p["name"] == "sc-telemetry-proto").unwrap();
    let protos = PathBuf::from(sdk["manifest_path"].as_str().unwrap()).with_file_name("proto");
    let out = std::env::temp_dir().join(format!("ec-schema-{}.pb", std::process::id()));
    let done = Command::new("protoc")
        .arg("--include_imports")
        .arg(format!("--proto_path={}", protos.display()))
        .arg(format!("--descriptor_set_out={}", out.display()))
        .arg("sc/game/telemetry/v1/api.proto")
        .status()
        .expect("protoc is installed");
    assert!(done.success());
    let set = FileDescriptorSet::decode(&std::fs::read(&out).unwrap()[..]).unwrap();
    std::fs::remove_file(out).unwrap();
    set
}

/// Builds a message with every field of the schema set, each to a different value where its type
/// allows, both as bytes and as the JSON it stands for.
struct Filler {
    messages: BTreeMap<String, DescriptorProto>,
    /// Each enum's last value.
    enums: BTreeMap<String, i32>,
    n: u32,
}

impl Filler {
    fn new(set: &FileDescriptorSet) -> Self {
        let mut f = Filler { messages: BTreeMap::new(), enums: BTreeMap::new(), n: 0 };
        for file in &set.file {
            let package = format!(".{}", file.package());
            for e in &file.enum_type {
                f.enums.insert(format!("{package}.{}", e.name()), e.value.last().unwrap().number());
            }
            for m in &file.message_type {
                f.add(&package, m);
            }
        }
        f
    }
    fn add(&mut self, scope: &str, m: &DescriptorProto) {
        let name = format!("{scope}.{}", m.name());
        for e in &m.enum_type {
            self.enums.insert(format!("{name}.{}", e.name()), e.value.last().unwrap().number());
        }
        for inner in &m.nested_type {
            self.add(&name, inner);
        }
        self.messages.insert(name, m.clone());
    }
    fn fill(&mut self, message: &str) -> (Vec<u8>, Value) {
        use prost::encoding::{encode_key, encode_varint, WireType};
        let (mut wire, mut json) = (vec![], Map::new());
        for f in self.messages[message].field.clone() {
            self.n += 1;
            let n = self.n;
            let (kind, bytes, value) = match f.r#type() {
                Type::Message => {
                    let (b, v) = self.fill(f.type_name());
                    (WireType::LengthDelimited, b, v)
                }
                Type::String => {
                    let s = format!("{} {n}", f.name());
                    (WireType::LengthDelimited, s.clone().into_bytes(), json!(s))
                }
                Type::Float => {
                    let v = n as f32 + 0.5;
                    (WireType::ThirtyTwoBit, v.to_le_bytes().to_vec(), json!(v))
                }
                Type::Double => {
                    let v = n as f64 + 0.25;
                    (WireType::SixtyFourBit, v.to_le_bytes().to_vec(), json!(v))
                }
                t => {
                    let v = match t {
                        Type::Bool => 1,
                        Type::Enum => self.enums[f.type_name()] as u64,
                        Type::Int32 | Type::Int64 | Type::Uint32 | Type::Uint64 => n as u64,
                        other => panic!("{message}.{}: teach this test {other:?}", f.name()),
                    };
                    let mut b = vec![];
                    encode_varint(v, &mut b);
                    (WireType::Varint, b, if t == Type::Bool { json!(true) } else { json!(v) })
                }
            };
            let repeated = f.label() == prost_types::field_descriptor_proto::Label::Repeated;
            // Proto3 packs repeated numbers into one length-delimited field.
            let packed = repeated && kind != WireType::LengthDelimited;
            encode_key(f.number() as u32, if packed { WireType::LengthDelimited } else { kind }, &mut wire);
            if packed || kind == WireType::LengthDelimited {
                encode_varint(bytes.len() as u64, &mut wire);
            }
            wire.extend(bytes);
            json.insert(f.name().into(), if repeated { json!([value]) } else { value });
        }
        (wire, Value::Object(json))
    }
}

fn leaves(at: String, v: &Value, out: &mut BTreeMap<String, Value>) {
    match v {
        Value::Object(m) => m.iter().for_each(|(k, v)| leaves(format!("{at}/{k}"), v, out)),
        Value::Array(a) => a.iter().enumerate().for_each(|(i, v)| leaves(format!("{at}/{i}"), v, out)),
        v => {
            out.insert(at, v.clone());
        }
    }
}

// ---- A game to link to ----

/// The console's link running against a mock game, with the player's folder it reads.
struct Console {
    folder: PathBuf,
    port: u16,
    link: Arc<Link>,
    updates: UnboundedReceiver<Update>,
    task: tokio::task::JoinHandle<()>,
}

impl Console {
    /// `profile`: the passphrase in the player's profile, as the game saves it.
    fn start(test: &str, game: &MockServer, profile: &str) -> Console {
        let folder = std::env::temp_dir().join(format!("ec-contract-{}-{test}", std::process::id()));
        let port = game.addr().port();
        let (tx, updates) = tokio::sync::mpsc::unbounded_channel();
        let link = Arc::new(Link::default());
        std::fs::create_dir_all(folder.join("USER/Client/0/Profiles/default")).unwrap();
        std::fs::write(folder.join("user.cfg"), format!("grpc.client.server.port={port}\n")).unwrap();
        let read = folder.clone();
        save(&folder, profile);
        let task = tokio::spawn(run(link.clone(), move || Some(read.clone()), move |u| drop(tx.send(u))));
        Console { folder, port, link, updates, task }
    }
    /// The next update that fits, within ten seconds.
    async fn wait(&mut self, what: &str, fits: impl Fn(&Update) -> bool) -> Update {
        let next = async {
            loop {
                let u = self.updates.recv().await.expect("the link runs");
                assert_eq!(u.port, self.port);
                if fits(&u) {
                    return u;
                }
            }
        };
        tokio::time::timeout(Duration::from_secs(10), next).await.unwrap_or_else(|_| panic!("never saw {what}"))
    }
    async fn state(&mut self, link: &'static str) -> Update {
        self.wait(link, |u| u.link == link).await
    }
}

impl Drop for Console {
    fn drop(&mut self) {
        self.task.abort();
        let _ = std::fs::remove_dir_all(&self.folder);
    }
}

fn save(folder: &std::path::Path, passphrase: &str) {
    let value = passphrase.replace('&', "&amp;");
    std::fs::write(
        folder.join("USER/Client/0/Profiles/default/attributes.xml"),
        format!("<Attributes>\n <Attr name=\"GameTelemetryPassphrase\" value=\"{value}\"/>\n</Attributes>\n"),
    )
    .unwrap();
}

fn game() -> MockServerBuilder {
    MockServer::builder().passphrase(PASS).frames(sample_frames(1)).actions([("v_lights", "spaceship_general")])
}

fn heart(u: &Update) -> Option<f32> {
    Some(u.live.actor.as_ref()?.vitals.as_ref()?.heart_rate)
}

// ---- The tests ----

/// Every value the console hands its pages is the one the official schema puts under that name.
#[tokio::test(flavor = "multi_thread")]
async fn reads_every_field_as_the_schema_has_it() {
    let (wire, sent) = Filler::new(&schema()).fill(".sc.game.telemetry.v1.TelemetryStreamResponse");
    pb::StreamResponse::decode(&wire[..]).expect("the console decodes the official frame");
    let frame = TelemetryStreamResponse::decode(&wire[..]).unwrap();
    let game = game().frames([frame]).start().await;
    let mut console = Console::start("fields", &game, PASS);
    let live = serde_json::to_value(console.state("live").await.live).unwrap();

    let (mut want, mut got) = (BTreeMap::new(), BTreeMap::new());
    for section in ["vehicle", "weapons", "actor", "turret"] {
        let official = if section == "vehicle" { &sent[section]["state"] } else { &sent[section] };
        leaves(section.into(), official, &mut want);
        leaves(section.into(), &live[section], &mut got);
    }
    let wrong: Vec<String> = got.iter().filter(|(k, v)| want.get(*k) != Some(v)).map(|(k, v)| format!("{k}: read {v}, the schema has {:?}", want.get(k))).collect();
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
    let unread: Vec<&String> = want.keys().filter(|k| !got.contains_key(*k)).collect();
    println!("{} fields read, {} in these sections not read: {unread:?}", got.len(), unread.len());
}

/// The numbers the pages give a meaning to.
#[test]
fn numbers_mean_what_the_pages_say() {
    use v1::{vehicle_annunciator::AnnunciatorState as A, vehicle_door_state::DoorOpenState as Door};
    use v1::{ActorCrewRole as Crew, ActorLocomotionState as Body, ActorOperatorMode as Mode, QuantumTravelState as Q};
    use v1::{countermeasures::CountermeasureType as Cm, VehicleComponentDeploymentState as Gear, VehicleMasterMode as Master};
    assert_eq!([Gear::Retracted as i32, Gear::Deploying as i32, Gear::Deployed as i32, Gear::Retracting as i32], [1, 2, 3, 4]);
    assert_eq!([A::Nominal as i32, A::Off as i32, A::MinorFlashing as i32, A::MinorOn as i32, A::MajorFlashing as i32, A::MajorOn as i32], [1, 2, 3, 4, 5, 6]);
    assert_eq!([Door::Opened as i32, Door::Closed as i32], [1, 2]);
    assert_eq!([Master::Navigation as i32, Master::Scm as i32, Master::Stealth as i32], [1, 2, 3]);
    assert_eq!([Q::Off as i32, Q::Idle as i32, Q::Aligning as i32, Q::Traveling as i32, Q::Cooldown as i32], [1, 2, 3, 4, 5]);
    assert_eq!([Cm::Decoy as i32, Cm::Noise as i32], [1, 2]);
    assert_eq!([Body::OnFoot as i32, Body::Eva as i32, Body::Seated as i32], [1, 2, 3]);
    assert_eq!([Crew::Pilot as i32, Crew::Gunner as i32, Crew::Crew as i32], [1, 2, 3]);
    assert_eq!([Mode::Inactive as i32, Mode::Flight as i32, Mode::Combat as i32, Mode::Turret as i32, Mode::Missile as i32], [1, 2, 3, 4, 5]);
    assert_eq!([Mode::Scanning as i32, Mode::Mining as i32, Mode::QuantumNavigation as i32, Mode::Refuel as i32, Mode::Salvage as i32], [6, 7, 8, 9, 11]);
}

/// The passphrase from the player's profile opens the link. A refused one is sent once, and the
/// link opens again after the player makes a new one.
#[tokio::test(flavor = "multi_thread")]
async fn passphrase() {
    let game = game().start().await;
    let mut console = Console::start("passphrase", &game, "not this one");
    console.state("locked").await;
    tokio::time::sleep(Duration::from_millis(3500)).await;
    assert_eq!((game.counters().stream_opens, game.counters().frames_sent), (1, 0));
    assert_eq!(game.counters().rejected_calls, 1, "the wrong passphrase is sent once");

    save(&console.folder, PASS);
    let live = console.wait("the actions", |u| !u.actions.is_empty()).await;
    assert_eq!((live.link, heart(&live), live.actions), ("live", Some(60.0), vec!["v_lights".to_string()]));

    // Regenerate in the game's options: the open stream ends, and the new one is in the profile.
    game.reconfigure(|g| g.passphrase = Some("regenerated".into()));
    console.state("locked").await;
    save(&console.folder, "regenerated");
    console.state("live").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn commands() {
    let all = [
        ("a_ok", Status::Ok, "ok"),
        ("a_unknown", Status::UnknownAction, "unknown"),
        ("a_map", Status::MapInactive, "inactive"),
        ("a_rate", Status::RateLimited, "rate-limited"),
        ("a_failed", Status::Failed, "failed"),
        ("a_hold", Status::HoldNotAllowed, "hold"),
        ("a_filtered", Status::Filtered, "filtered"),
    ];
    let game = all.iter().fold(game(), |g, (name, status, _)| g.trigger_status_for(*name, *status)).start().await;
    let mut console = Console::start("commands", &game, PASS);
    console.state("live").await;
    for (name, status, said) in all {
        assert_eq!(status_name(status as i32), said);
        assert_eq!(console.link.trigger(name, None).await, Ok(said));
    }
    assert_eq!(console.link.trigger("a_ok", Some(750)).await, Ok("ok"));
    let c = game.counters();
    assert_eq!(c.trigger_calls.len(), 8);
    assert_eq!((c.trigger_calls[7].as_str(), c.trigger_holds[7], c.trigger_holds[0]), ("a_ok", Some(750), None));
    // An error instead of an answer: the press falls back to the key.
    game.reconfigure(|g| g.triggers.error = Some((tonic::Code::Internal, "no".into())));
    assert!(console.link.trigger("a_ok", None).await.is_err());
}

/// Telemetry is on, but the game has made no passphrase yet.
#[tokio::test(flavor = "multi_thread")]
async fn no_passphrase_yet() {
    let abort = sc_telemetry_mock::AfterFrames::Abort { code: tonic::Code::Unavailable, message: String::new() };
    let game = MockServer::builder().after_frames(abort).start().await;
    Console::start("none-yet", &game, "").state("locked").await;
}

/// What a real evening does to the link: bad frames, silence, a dropped stream, the game closing.
#[tokio::test(flavor = "multi_thread")]
async fn trouble() {
    // A frame that doesn't decode is skipped, and an unanswered action list holds nothing up.
    let bad = game().frames(sample_frames(3)).corrupt_frames([1]).list_actions(ListActions::Hang).start().await;
    let mut console = Console::start("bad-frame", &bad, PASS);
    let u = console.wait("the frame after the bad one", |u| heart(u) == Some(62.0)).await;
    assert!(u.actions.is_empty());

    // Frames stop: the last values go, the link stays.
    let quiet = game().hang().start().await;
    let mut console = Console::start("quiet", &quiet, PASS);
    console.state("live").await;
    let u = console.state("linked").await;
    assert!(u.live.actor.is_none());

    // The stream drops, or the game limits calls: the console comes back by itself.
    for code in [tonic::Code::Unavailable, tonic::Code::ResourceExhausted] {
        let drops = game().after_frames(sc_telemetry_mock::AfterFrames::Abort { code, message: String::new() }).start().await;
        let mut console = Console::start(&format!("drops-{}", code as i32), &drops, PASS);
        console.state("live").await;
        let gone = console.wait("the link going", |u| u.link != "live").await;
        assert_eq!(gone.link, "off", "not a passphrase problem");
        console.state("live").await;
    }

    // The game closes. On its own runtime, because dropping the mock lets open streams run on.
    let pc = tokio::runtime::Runtime::new().unwrap();
    let game = pc.spawn(game().start()).await.unwrap();
    let mut console = Console::start("closes", &game, PASS);
    console.state("live").await;
    pc.shutdown_background();
    console.state("off").await;
}
