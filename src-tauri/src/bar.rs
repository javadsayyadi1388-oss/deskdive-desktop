//! Floating bar window + global shortcut (plan §5).
//!
//! The bar window itself (transparent, always-on-top, undecorated,
//! skip-taskbar, initially hidden, `index.html#/bar`) is declared in
//! `tauri.conf.json`. This module owns showing/hiding it, positioning it
//! bottom-center of the primary monitor, and the Ctrl+Alt+G toggle.

use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};

pub const BAR_LABEL: &str = "bar";
pub const MAIN_LABEL: &str = "main";
/// Gap between the bar and the bottom edge of the monitor, in logical px.
const BOTTOM_MARGIN: f64 = 24.0;

pub fn bar_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(BAR_LABEL)
}

/// Bottom-center position for a window of `window_size` on a monitor at
/// `monitor_pos` with `monitor_size`, all in physical pixels. Pure, so the
/// geometry can be reasoned about (and tested) without a display.
pub fn bottom_center(
    monitor_pos: (i32, i32),
    monitor_size: (u32, u32),
    window_size: (u32, u32),
    margin_px: i32,
) -> (i32, i32) {
    let x = monitor_pos.0 + (monitor_size.0 as i32 - window_size.0 as i32) / 2;
    let y = monitor_pos.1 + monitor_size.1 as i32 - window_size.1 as i32 - margin_px;
    (x, y)
}

fn position_bottom_center(window: &WebviewWindow) {
    let Ok(Some(monitor)) = window.primary_monitor() else {
        return;
    };
    let Ok(window_size) = window.outer_size() else {
        return;
    };
    let scale = monitor.scale_factor();
    let (x, y) = bottom_center(
        (monitor.position().x, monitor.position().y),
        (monitor.size().width, monitor.size().height),
        (window_size.width, window_size.height),
        (BOTTOM_MARGIN * scale) as i32,
    );
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

/// Show the bar, repositioned bottom-center, and give it focus so the
/// user can type immediately.
pub fn show_bar(app: &AppHandle) {
    if let Some(window) = bar_window(app) {
        position_bottom_center(&window);
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn hide_bar(app: &AppHandle) {
    if let Some(window) = bar_window(app) {
        let _ = window.hide();
    }
}

pub fn toggle_bar(app: &AppHandle) {
    if let Some(window) = bar_window(app) {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_bar(app);
        }
    }
}

/// Show (and focus) the main window; used by the tray menu.
pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The default global shortcut: Ctrl+Alt+G.
pub fn toggle_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyG)
}

/// Register Ctrl+Alt+G. Failure (another app owns the chord) is logged,
/// not fatal: the tray menu can still show the bar.
pub fn register_shortcut(app: &AppHandle) {
    if let Err(err) = app.global_shortcut().register(toggle_shortcut()) {
        eprintln!("deskdive-desktop: could not register Ctrl+Alt+G: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::bottom_center;

    #[test]
    fn bottom_center_on_primary_monitor() {
        // 1920x1080 monitor at origin, 560x180 bar, 24px margin.
        assert_eq!(
            bottom_center((0, 0), (1920, 1080), (560, 180), 24),
            (680, 876)
        );
    }

    #[test]
    fn bottom_center_respects_monitor_offset() {
        // Second monitor to the right, scaled coordinates already physical.
        assert_eq!(
            bottom_center((1920, 0), (2560, 1440), (1120, 360), 48),
            (1920 + 720, 1440 - 360 - 48)
        );
    }
}
