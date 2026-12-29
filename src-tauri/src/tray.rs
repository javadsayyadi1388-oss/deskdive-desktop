//! System tray icon + menu (plan §5). Exactly four items:
//! Show bar / Mute / Open window / Quit.
//!
//! Mute toggles a flag in Rust and emits `bar-mute` with `{ "muted": bool }`
//! to the bar window; the menu label flips between Mute/Unmute. Left-click
//! on the tray icon toggles the bar; the menu opens on right-click.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter};

use crate::bar;
use crate::gui::selected_monitor_key_for_app;

pub const MUTE_EVENT: &str = "bar-mute";

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let show_bar = MenuItem::with_id(app, "show_bar", "Show bar", true, None::<&str>)?;
    let mute = MenuItem::with_id(app, "mute", "Mute", true, None::<&str>)?;
    let open_window =
        MenuItem::with_id(app, "open_window", "Open window", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_bar, &mute, &open_window, &quit])?;

    let muted = Arc::new(AtomicBool::new(false));
    let mute_item = mute.clone();

    let mut builder = TrayIconBuilder::with_id("deskdive-tray")
        .tooltip("DeskDive Desktop")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show_bar" => {
                let monitor = selected_monitor_key_for_app(app);
                bar::show_bar(app, monitor.as_deref());
            },
            "mute" => {
                let now_muted = !muted.fetch_xor(true, Ordering::SeqCst);
                let _ = mute_item.set_text(if now_muted { "Unmute" } else { "Mute" });
                let _ = app.emit_to(
                    bar::BAR_LABEL,
                    MUTE_EVENT,
                    serde_json::json!({ "muted": now_muted }),
                );
            }
            "open_window" => bar::show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                let monitor = selected_monitor_key_for_app(app);
                bar::toggle_bar(app, monitor.as_deref());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}
