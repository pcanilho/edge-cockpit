//! CIG's mock game as a program of its own, for the Linux test (app/test/linux.py): it sends
//! readings, takes the actions a real 5.0 ship listed, and prints a line for each it gets.
//!
//!     cargo run --example mock-game -- "<passphrase>"
//!
//! The first line is the port it listens on.

use sc_telemetry_mock::{sample_frames, MockServer};
use std::time::Duration;

#[tokio::main]
async fn main() {
    let passphrase = std::env::args().nth(1).expect("a passphrase");
    let ship: serde_json::Value = serde_json::from_str(include_str!("../../../../site/recordings/titan-5.0.json")).unwrap();
    let actions: Vec<&str> = ship["actions"].as_array().unwrap().iter().filter_map(|a| a.as_str()).collect();
    let game = MockServer::builder()
        .passphrase(passphrase)
        .frames(sample_frames(6000))
        .interval(Duration::from_millis(100))
        .actions(actions.iter().map(|a| (*a, "spaceship_general")))
        .start()
        .await;
    println!("{}", game.addr().port());
    let mut told = 0;
    loop {
        tokio::time::sleep(Duration::from_millis(50)).await;
        let calls = game.counters().trigger_calls;
        for c in &calls[told..] {
            println!("{c}");
        }
        told = calls.len();
    }
}
