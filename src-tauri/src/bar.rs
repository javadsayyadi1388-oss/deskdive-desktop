//! Independent top-center Dynamic Notch window and global shortcut.

use serde::Serialize;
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

/// A geometry-derived monitor key. It is stable for the current desktop layout,
/// does not depend on monitor marketing names, and is revalidated on every use.
pub fn monitor_key(position: (i32, i32), size: (u32, u32)) -> String {
    format!("{}:{}:{}:{}", position.0, position.1, size.0, size.1)
}

fn key_for_monitor(monitor: &tauri::Monitor) -> String {
    monitor_key(
        (monitor.position().x, monitor.position().y),
        (monitor.size().width, monitor.size().height),
    )
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BarMonitorInfo {
    pub id: String,
    pub label: String,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub primary: bool,
    pub selected: bool,
}

pub fn list_monitors(
    app: &AppHandle,
    selected_monitor_key: Option<&str>,
) -> Result<Vec<BarMonitorInfo>, String> {
    let window =
        bar_window(app).ok_or_else(|| "Dynamic Notch window is unavailable".to_string())?;
    let monitors = window
        .available_monitors()
        .map_err(|error| error.to_string())?;
    let primary_key = window
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .as_ref()
        .map(key_for_monitor);
    Ok(monitors
        .iter()
        .enumerate()
        .map(|(index, monitor)| {
            let id = key_for_monitor(monitor);
            let name = monitor
                .name()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty());
            let label = name.unwrap_or_else(|| format!("Display {}", index + 1));
            BarMonitorInfo {
                selected: selected_monitor_key == Some(id.as_str()),
                primary: primary_key.as_deref() == Some(id.as_str()),
                id,
                label,
                width: monitor.size().width,
                height: monitor.size().height,
                scale_factor: monitor.scale_factor(),
            }
        })
        .collect())
}

fn position_top_center(window: &WebviewWindow, selected_monitor_key: Option<&str>) {
    let monitors = window.available_monitors().ok();
    let selected = selected_monitor_key.and_then(|key| {
        monitors
            .as_ref()?
            .iter()
            .find(|monitor| key_for_monitor(monitor) == key)
            .cloned()
    });
    let monitor = selected.or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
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

pub fn move_to_monitor(app: &AppHandle, monitor_key: &str) -> Result<(), String> {
    if monitor_key.trim().is_empty() || monitor_key.len() > 96 {
        return Err("Invalid monitor selection".to_string());
    }
    let window =
        bar_window(app).ok_or_else(|| "Dynamic Notch window is unavailable".to_string())?;
    let monitors = window
        .available_monitors()
        .map_err(|error| error.to_string())?;
    if !monitors
        .iter()
        .any(|monitor| key_for_monitor(monitor) == monitor_key)
    {
        return Err(
            "The selected monitor is no longer available. Choose another display.".to_string(),
        );
    }
    position_top_center(&window, Some(monitor_key));
    Ok(())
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
pub fn resize_bar(
    app: &AppHandle,
    mode: &str,
    selected_monitor_key: Option<&str>,
) -> Result<(), String> {
    let (width, height) =
        dimensions(mode).ok_or_else(|| "Unsupported Dynamic Notch size mode".to_string())?;
    let window =
        bar_window(app).ok_or_else(|| "Dynamic Notch window is unavailable".to_string())?;
    window
        .set_size(LogicalSize::new(width, height))
        .map_err(|error| error.to_string())?;
    position_top_center(&window, selected_monitor_key);
    Ok(())
}

/// Show the compact Notch without taking focus at application startup.
pub fn show_bar_idle(app: &AppHandle, selected_monitor_key: Option<&str>) {
    if let Some(window) = bar_window(app) {
        let _ = window.set_size(LogicalSize::new(420.0, 56.0));
        position_top_center(&window, selected_monitor_key);
        let _ = window.show();
    }
}

/// Show the Notch from its global shortcut and focus it for text entry.
pub fn show_bar(app: &AppHandle, selected_monitor_key: Option<&str>) {
    if let Some(window) = bar_window(app) {
        let _ = window.set_size(LogicalSize::new(420.0, 56.0));
        position_top_center(&window, selected_monitor_key);
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn hide_bar(app: &AppHandle) {
    if let Some(window) = bar_window(app) {
        let _ = window.hide();
    }
}

pub fn toggle_bar(app: &AppHandle, selected_monitor_key: Option<&str>) {
    if let Some(window) = bar_window(app) {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_bar(app, selected_monitor_key);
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
    use super::{dimensions, monitor_key, top_center};

    #[test]
    fn top_center_on_primary_monitor() {
        assert_eq!(top_center((0, 0), (1920, 1080), (420, 56), 10), (750, 10));
    }

    #[test]
    fn top_center_respects_monitor_offset() {
        assert_eq!(
            top_center((1920, 0), (2560, 1440), (640, 148), 20),
            (2880, 20)
        );
    }

    #[test]
    fn monitor_key_uses_position_and_physical_dimensions() {
        assert_eq!(
            monitor_key((1920, -120), (2560, 1440)),
            "1920:-120:2560:1440"
        );
        assert_ne!(
            monitor_key((0, 0), (1920, 1080)),
            monitor_key((1920, 0), (1920, 1080))
        );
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
