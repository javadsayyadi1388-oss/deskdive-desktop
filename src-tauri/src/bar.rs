//! Independent top-center Dynamic Notch window and global shortcut.

use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};

pub const BAR_LABEL: &str = "bar";
pub const MAIN_LABEL: &str = "main";
const TOP_MARGIN: f64 = 10.0;

pub fn bar_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(BAR_LABEL)
}

pub fn top_center(
    monitor_pos: (i32, i32),
    monitor_size: (u32, u32),
    window_size: (u32, u32),
    margin_px: i32,
) -> (i32, i32) {
    let x = monitor_pos.0 + (monitor_size.0 as i32 - window_size.0 as i32) / 2;
    (x, monitor_pos.1 + margin_px)
}

fn position_top_center(window: &WebviewWindow) {
    let Ok(Some(monitor)) = window.primary_monitor() else {
        return;
    };
    let Ok(window_size) = window.outer_size() else {
        return;
    };
    let scale = monitor.scale_factor();
    let (x, y) = top_center(
        (monitor.position().x, monitor.position().y),
        (monitor.size().width, monitor.size().height),
        (window_size.width, window_size.height),
        (TOP_MARGIN * scale) as i32,
    );
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

fn dimensions(mode: &str) -> Option<(f64, f64)> {
    match mode {
        "idle" => Some((420.0, 56.0)),
        "expanded" => Some((720.0, 176.0)),
        "working" => Some((640.0, 148.0)),
        "listening" => Some((520.0, 164.0)),
        "paused" => Some((620.0, 176.0)),
        "success" => Some((540.0, 136.0)),
        "error" => Some((620.0, 164.0)),
        _ => None,
    }
}

/// Resize the bar using only predefined modes and keep it top-center.
/// This command never focuses the window.
pub fn resize_bar(app: &AppHandle, mode: &str) -> Result<(), String> {
    let (width, height) = dimensions(mode)
        .ok_or_else(|| "Unsupported Dynamic Notch size mode".to_string())?;
    let window = bar_window(app).ok_or_else(|| "Dynamic Notch window is unavailable".to_string())?;
    window.set_size(LogicalSize::new(width, height)).map_err(|error| error.to_string())?;
    position_top_center(&window);
    Ok(())
}

/// Show the compact Notch without taking focus at application startup.
pub fn show_bar_idle(app: &AppHandle) {
    if let Some(window) = bar_window(app) {
        let _ = window.set_size(LogicalSize::new(420.0, 56.0));
        position_top_center(&window);
        let _ = window.show();
    }
}

/// Show the Notch from its global shortcut and focus it for text entry.
pub fn show_bar(app: &AppHandle) {
    if let Some(window) = bar_window(app) {
        let _ = window.set_size(LogicalSize::new(420.0, 56.0));
        position_top_center(&window);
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

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn toggle_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyG)
}

pub fn register_shortcut(app: &AppHandle) {
    if let Err(error) = app.global_shortcut().register(toggle_shortcut()) {
        eprintln!("deskdive-desktop: could not register Ctrl+Alt+G: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::{dimensions, top_center};

    #[test]
    fn top_center_on_primary_monitor() {
        assert_eq!(top_center((0, 0), (1920, 1080), (420, 56), 10), (750, 10));
    }

    #[test]
    fn top_center_respects_monitor_offset() {
        assert_eq!(top_center((1920, 0), (2560, 1440), (640, 148), 20), (2880, 20));
    }

    #[test]
    fn only_supported_dynamic_notch_sizes_are_available() {
        assert_eq!(dimensions("idle"), Some((420.0, 56.0)));
        assert_eq!(dimensions("expanded"), Some((720.0, 176.0)));
        assert_eq!(dimensions("working"), Some((640.0, 148.0)));
        assert_eq!(dimensions("listening"), Some((520.0, 164.0)));
        assert_eq!(dimensions("paused"), Some((620.0, 176.0)));
        assert_eq!(dimensions("success"), Some((540.0, 136.0)));
        assert_eq!(dimensions("error"), Some((620.0, 164.0)));
        assert_eq!(dimensions("unknown"), None);
    }
}
