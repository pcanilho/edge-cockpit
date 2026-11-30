//! Key binds come from the player's actionmaps.xml and profile files, so the parser
//! must never panic, and anything it accepts must be a real key or, last only, a mouse button.
//!   cargo +nightly fuzz run key_chord
#![no_main]

use libfuzzer_sys::fuzz_target;

#[path = "../../src/keys.rs"]
#[allow(dead_code)]
mod keys;

fuzz_target!(|data: &[u8]| {
    let Ok(spec) = std::str::from_utf8(data) else { return };
    if let Ok(chord) = keys::chord(spec) {
        assert!(!chord.is_empty());
        let last = chord.len() - 1;
        for (i, k) in chord.into_iter().enumerate() {
            if k.button != 0 {
                assert!(i == last && (1..=5).contains(&k.button), "mouse button {} at {i} from {spec:?}", k.button);
            } else {
                assert!(k.scan > 0 && k.scan < 0x80, "scan code {:#x} from {spec:?}", k.scan);
            }
        }
    }
});
