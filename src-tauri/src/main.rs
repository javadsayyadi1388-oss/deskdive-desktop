// Prevents an extra console window on Windows in release builds.
#![cfg_attr(all(not(debug_assertions), feature = "gui"), windows_subsystem = "windows")]

#[cfg(feature = "gui")]
fn main() {
    deskdive_desktop_lib::run();
}

/// Headless builds (`cargo test --no-default-features`) only exercise the
/// engine logic; the desktop app requires the default `gui` feature.
#[cfg(not(feature = "gui"))]
fn main() {
    eprintln!(
        "deskdive-desktop was built without the `gui` feature; \
         rebuild with default features to run the desktop app."
    );
    std::process::exit(1);
}
