//! DeskDive Desktop — Rust backend (Tauri 2).
//!
//! Renderer-to-native calls use the typed Tauri command surface registered in
//! `gui::run`. The bridge is deliberately closed:
//! - Fixed CLI allowlist (`engine_run` kinds): `--version`, `--help`,
//!   `--json doctor [--auth]`, `--json self-check`, `--json stop`,
//!   `mcp --print-config`.
//! - Seven-host MCP registration (`engine_connect` / `engine_disconnect`).
//! - One-shot tasks (`engine_task_run`): `deskdive --json run|plan|guide
//!   -t <prompt>`, single-flight. Engine v0.6.0-rc1 removed the daemon /
//!   IPC-v2 shell, so the prompt travels as a CLI argument; the UI says so
//!   before submission and the prompt is never logged or echoed in errors.
//! - One-shot recording (`engine_record`): validated duration/fps, output
//!   path chosen natively in the user's Videos/Downloads folder.
//! - UI-only preferences (`prefs_get` / `prefs_set`); credentials and other
//!   secrets are never persisted in frontend preferences. Engine v0.6
//!   credentials live in config `version = 3` via `api_key_env`.
//!
//! The pinned Engine baseline is v0.6.0-rc1 (a release candidate). Features
//! whose Engine surface was removed in v0.6 (daemon/session control, event
//! stream, provider/credential/history/usage/memory management, runtime
//! settings, IPC observation) have no bridge here; the UI explains why
//! instead of offering dead controls.
//!
//! `tauri.conf.json` enables `app.withGlobalTauri` for the renderer bridge.
pub mod engine;
pub mod prefs;

#[cfg(feature = "gui")]
pub mod bar;
#[cfg(feature = "gui")]
pub mod tray;

#[cfg(feature = "gui")]
pub(crate) mod gui {
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};

    use serde::Serialize;
    use serde_json::Value;
    use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
    use tauri_plugin_global_shortcut::ShortcutState;

    use crate::engine::connect::{run_connect, run_disconnect};
    use crate::engine::discovery::resolve_engine;
    use crate::engine::record::{run_record, EngineRecordResult};
    use crate::engine::runner::{argv_for_kind, run_kind, Semaphore};
    use crate::engine::task::{run_task, validate_task, EngineTaskResult};
    use crate::engine::types::EngineRunResult;
    use crate::{bar, prefs, tray};

    /// At most two heavy engine runs at once; tasks are single-flight on top.
    const MAX_CONCURRENT_RUNS: usize = 2;

    pub struct AppState {
        run_semaphore: Arc<Semaphore>,
        selected_monitor_key: Mutex<Option<String>>,
        /// Single-flight task slot: generation of the task submitted from
        /// this Desktop process, if any. Prevents main window + Notch (or a
        /// double submit) from running two Engine tasks at once.
        task_active: Mutex<Option<u64>>,
        task_generation: Mutex<u64>,
    }

    impl Default for AppState {
        fn default() -> Self {
            Self {
                run_semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_RUNS)),
                selected_monitor_key: Mutex::new(None),
                task_active: Mutex::new(None),
                task_generation: Mutex::new(0),
            }
        }
    }

    fn selected_monitor_key(state: &AppState) -> Option<String> {
        state.selected_monitor_key.lock().unwrap().clone()
    }

    pub(crate) fn selected_monitor_key_for_app(app: &AppHandle) -> Option<String> {
        app.state::<AppState>()
            .selected_monitor_key
            .lock()
            .unwrap()
            .clone()
    }

    fn prefs_file(app: &AppHandle) -> Result<PathBuf, String> {
        let config_dir = app
            .path()
            .config_dir()
            .map_err(|err| format!("could not resolve config dir: {err}"))?;
        Ok(prefs::prefs_path(&config_dir))
    }

    #[tauri::command]
    pub async fn engine_run(
        kind: String,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<EngineRunResult, String> {
        let semaphore = Arc::clone(&state.run_semaphore);
        tauri::async_runtime::spawn_blocking(move || {
            // Validate before discovery so a bad kind is reported as such
            // even when the engine is missing.
            if argv_for_kind(&kind).is_none() {
                return EngineRunResult::failure(
                    &kind,
                    format!("ENGINE_BAD_KIND: unsupported engine command kind: {kind}"),
                );
            }
            let _permit = semaphore.acquire();
            match resolve_engine(configured_path.as_deref()) {
                Ok(exe) => run_kind(&exe, &kind),
                Err(message) => EngineRunResult::failure(&kind, message),
            }
        })
        .await
        .map_err(|err| format!("engine_run task failed: {err}"))
    }

    #[tauri::command]
    pub async fn engine_connect(
        host: String,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<EngineRunResult, String> {
        let semaphore = Arc::clone(&state.run_semaphore);
        tauri::async_runtime::spawn_blocking(move || {
            if !crate::engine::connect::is_allowed_host(&host) {
                return EngineRunResult::failure(
                    format!("connect:{host}"),
                    format!("ENGINE_BAD_HOST: unsupported connect host: {host}"),
                );
            }
            let _permit = semaphore.acquire();
            match resolve_engine(configured_path.as_deref()) {
                Ok(exe) => run_connect(&exe, &host),
                Err(message) => EngineRunResult::failure(format!("connect:{host}"), message),
            }
        })
        .await
        .map_err(|err| format!("engine_connect task failed: {err}"))
    }

    #[tauri::command]
    pub async fn engine_disconnect(
        host: String,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<EngineRunResult, String> {
        let semaphore = Arc::clone(&state.run_semaphore);
        tauri::async_runtime::spawn_blocking(move || {
            if !crate::engine::connect::is_allowed_host(&host) {
                return EngineRunResult::failure(
                    format!("disconnect:{host}"),
                    format!("ENGINE_BAD_HOST: unsupported disconnect host: {host}"),
                );
            }
            let _permit = semaphore.acquire();
            match resolve_engine(configured_path.as_deref()) {
                Ok(exe) => run_disconnect(&exe, &host),
                Err(message) => EngineRunResult::failure(format!("disconnect:{host}"), message),
            }
        })
        .await
        .map_err(|err| format!("engine_disconnect task failed: {err}"))
    }

    #[derive(Debug, Clone, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct EngineTaskStateEvent {
        state: &'static str,
        outcome: Option<String>,
        duration_ms: Option<u64>,
        generation: u64,
    }

    fn emit_task_state(
        app: &AppHandle,
        state: &'static str,
        outcome: Option<String>,
        duration_ms: Option<u64>,
        generation: u64,
    ) {
        let _ = app.emit(
            "engine-task-state",
            EngineTaskStateEvent {
                state,
                outcome,
                duration_ms,
                generation,
            },
        );
    }

    /// Claim the single-flight task slot; `None` when a task is already
    /// running from this Desktop process.
    fn claim_task_slot(state: &AppState) -> Option<u64> {
        let mut active = state.task_active.lock().unwrap();
        if active.is_some() {
            return None;
        }
        let mut generation = state.task_generation.lock().unwrap();
        *generation = generation.wrapping_add(1);
        *active = Some(*generation);
        Some(*generation)
    }

    fn release_task_slot(state: &AppState, generation: u64) {
        let mut active = state.task_active.lock().unwrap();
        if *active == Some(generation) {
            *active = None;
        }
    }

    #[tauri::command]
    pub async fn engine_task_run(
        app: AppHandle,
        prompt: String,
        mode: String,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<EngineTaskResult, String> {
        // Validate before claiming the slot so a bad request never blocks
        // a legitimate task.
        validate_task(&mode, &prompt)?;
        let Some(generation) = claim_task_slot(&state) else {
            return Err("TASK_BUSY: a DeskDive task is already running from this Desktop app. Wait for it or stop it before submitting another.".into());
        };
        emit_task_state(&app, "submitting", None, None, generation);
        let semaphore = Arc::clone(&state.run_semaphore);
        let result = tauri::async_runtime::spawn_blocking(move || {
            let _permit = semaphore.acquire();
            let exe = resolve_engine(configured_path.as_deref())?;
            run_task(&exe, &mode, &prompt)
        })
        .await
        .map_err(|err| format!("engine_task_run worker failed: {err}"))
        .and_then(|inner| inner);
        match &result {
            Ok(task) => {
                let event_state = match task.outcome.as_str() {
                    "completed" => "completed",
                    "planned" => "planned",
                    "applied_unverified" => "unverified",
                    "cancelled" => "cancelled",
                    "stopped" => "stopped",
                    _ => "failed",
                };
                emit_task_state(
                    &app,
                    event_state,
                    Some(task.outcome.clone()),
                    Some(task.duration_ms),
                    generation,
                );
            }
            Err(_) => emit_task_state(&app, "error", None, None, generation),
        }
        release_task_slot(&state, generation);
        result
    }

    /// Stop the active Engine session via `deskdive --json stop` (local IPC
    /// Stop + emergency input release in the Engine). Returns the raw
    /// allowlisted run result so the UI can show `held_after` honestly.
    #[tauri::command]
    pub async fn engine_task_stop(
        app: AppHandle,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<EngineRunResult, String> {
        let generation = state.task_active.lock().unwrap().unwrap_or(0);
        let result = engine_run("stop".to_string(), configured_path, state).await?;
        if result.ok {
            emit_task_state(&app, "stop_requested", None, None, generation);
        }
        Ok(result)
    }

    /// One-shot screen recording to a native-chosen file in the user's
    /// Videos folder (Downloads, then temp, as fallbacks). The frontend
    /// supplies only bounded duration/fps numbers.
    #[tauri::command]
    pub async fn engine_record(
        app: AppHandle,
        duration_secs: u64,
        fps: u32,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<EngineRecordResult, String> {
        crate::engine::record::validate_record(duration_secs, fps)?;
        let output_dir = app
            .path()
            .video_dir()
            .or_else(|_| app.path().download_dir())
            .unwrap_or_else(|_| std::env::temp_dir());
        let semaphore = Arc::clone(&state.run_semaphore);
        tauri::async_runtime::spawn_blocking(move || {
            let _permit = semaphore.acquire();
            let exe = resolve_engine(configured_path.as_deref())?;
            run_record(&exe, &output_dir, duration_secs, fps)
        })
        .await
        .map_err(|err| format!("engine_record worker failed: {err}"))?
    }

    #[tauri::command]
    pub fn bar_resize(
        app: AppHandle,
        mode: String,
        state: State<'_, AppState>,
    ) -> Result<(), String> {
        let monitor = selected_monitor_key(&state);
        bar::resize_bar(&app, &mode, monitor.as_deref())
    }

    #[tauri::command]
    pub fn bar_list_monitors(
        app: AppHandle,
        state: State<'_, AppState>,
    ) -> Result<Vec<bar::BarMonitorInfo>, String> {
        let monitor = selected_monitor_key(&state);
        bar::list_monitors(&app, monitor.as_deref())
    }

    #[tauri::command]
    pub fn bar_set_monitor(
        app: AppHandle,
        monitor_id: String,
        state: State<'_, AppState>,
    ) -> Result<(), String> {
        // Validate and move first; invalid/stale monitor keys are never persisted.
        bar::move_to_monitor(&app, &monitor_id)?;
        let path = prefs_file(&app)?;
        let mut current = prefs::load_prefs(&path);
        if let Value::Object(map) = &mut current {
            map.insert(
                "barMonitorId".to_string(),
                Value::String(monitor_id.clone()),
            );
        }
        prefs::save_prefs(&path, &current)?;
        *state.selected_monitor_key.lock().unwrap() = Some(monitor_id);
        Ok(())
    }

    /// Open the independent topmost Dynamic Notch from an explicit user action.
    #[tauri::command]
    pub fn bar_show(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
        if bar::bar_window(&app).is_none() {
            return Err("Dynamic Notch window is unavailable".to_string());
        }
        let monitor = selected_monitor_key(&state);
        bar::show_bar(&app, monitor.as_deref());
        Ok(())
    }

    #[tauri::command]
    pub fn prefs_get(app: AppHandle) -> Result<Value, String> {
        Ok(prefs::load_prefs(&prefs_file(&app)?))
    }

    #[tauri::command]
    pub fn prefs_set(app: AppHandle, prefs: Value) -> Result<Value, String> {
        prefs::save_prefs(&prefs_file(&app)?, &prefs)
    }

    #[cfg(test)]
    mod task_slot_tests {
        use super::{claim_task_slot, release_task_slot, AppState};

        #[test]
        fn task_slot_is_single_flight_with_generations() {
            let state = AppState::default();
            let first = claim_task_slot(&state).expect("first claim");
            assert!(claim_task_slot(&state).is_none());
            release_task_slot(&state, first + 99);
            assert!(
                claim_task_slot(&state).is_none(),
                "stale release must not free the slot"
            );
            release_task_slot(&state, first);
            let second = claim_task_slot(&state).expect("second claim");
            assert!(second > first);
        }
    }

    pub fn run() {
        tauri::Builder::default()
            .plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(|app, shortcut, event| {
                        if event.state() == ShortcutState::Pressed
                            && shortcut == &bar::toggle_shortcut()
                        {
                            let monitor = app
                                .state::<AppState>()
                                .selected_monitor_key
                                .lock()
                                .unwrap()
                                .clone();
                            bar::toggle_bar(app, monitor.as_deref());
                        }
                    })
                    .build(),
            )
            .manage(AppState::default())
            .invoke_handler(tauri::generate_handler![
                engine_run,
                engine_connect,
                engine_disconnect,
                engine_task_run,
                engine_task_stop,
                engine_record,
                bar_resize,
                bar_show,
                bar_list_monitors,
                bar_set_monitor,
                prefs_get,
                prefs_set
            ])
            .setup(|app| {
                tray::setup(app.handle())?;
                bar::register_shortcut(app.handle());
                let selected = prefs_file(app.handle())
                    .ok()
                    .and_then(|path| {
                        prefs::load_prefs(&path)
                            .get("barMonitorId")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                    })
                    .filter(|key| bar::move_to_monitor(app.handle(), key).is_ok());
                *app.state::<AppState>().selected_monitor_key.lock().unwrap() = selected.clone();
                bar::show_bar_idle(app.handle(), selected.as_deref());
                Ok(())
            })
            .on_window_event(|window, event| {
                // Closing the main window hides it to the tray; Quit lives
                // in the tray menu. The bar window is unaffected.
                if window.label() == bar::MAIN_LABEL {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            })
            .run(tauri::generate_context!())
            .expect("error while running DeskDive Desktop");
    }
}

#[cfg(feature = "gui")]
pub use gui::run;
