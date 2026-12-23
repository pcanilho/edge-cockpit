//! The app's own telemetry link, built on its own so the tests can run it without a window.

#[allow(dead_code)]
#[path = "../../src/telemetry.rs"]
pub mod telemetry;

/// The one thing the link takes from the app's `game` module.
pub mod game {
    pub const CHANNELS: &[&str] = &["LIVE"];
}
