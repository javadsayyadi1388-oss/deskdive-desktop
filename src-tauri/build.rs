// Only run the Tauri build step for GUI builds. Headless test builds
// (`cargo test --no-default-features`) must not need WebKitGTK or the
// frontend dist directory.
#[cfg(feature = "gui")]
fn main() {
    tauri_build::build();
}

#[cfg(not(feature = "gui"))]
fn main() {}
