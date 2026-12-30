//! DeskDive Desktop — Rust backend (Tauri 2).
//!
//! Renderer-to-native calls use the typed Tauri command surface registered in
//! `gui::run`. The bridge is deliberately split into:
//! - Closed CLI allowlists for version/help/doctor/self-check and the six
//!   supported host connect/disconnect operations.
//! - Typed Engine operations for Task, Session, Daemon, Observation, runtime
//!   settings, Provider/Credential, Memory, Voice, Activity and Recording.
//! - UI-only preferences (`prefs_get` / `prefs_set`); credentials and other
//!   secrets are never persisted in frontend preferences.
//!
//! The pinned Engine baseline is v0.5.2. Its local IPC v2 client uses bounded
//! MessagePack frames and validates the current-user Windows named-pipe owner
//! before sending private prompt content. This native IPC transport is
//! implemented on Windows only; other platforms return an explicit
//! unsupported-transport error rather than simulating Engine functionality.
//!
//! Session events use bounded cursor batches (the Engine's one-shot
//! `events --jsonl --after N` contract), not a long-lived CLI stdout stream.
//! Events are emitted to the renderer as `engine-event` payloads.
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
    use tauri_plugin_global_shortcut::{ShortcutState};

    use crate::engine::connect::{run_connect, run_disconnect};
    use crate::engine::discovery::resolve_engine;
    use crate::engine::events::EventManager;
    use crate::engine::ipc_v2::{self, CommandOutcome, DaemonControlResult, EngineObservationResult, MemoryActionRequest, MemoryActionResult, RuntimeSettingsPatch, RuntimeSettingsResult, SessionControlResult, TaskRunResult, TaskStatus};
    use crate::engine::management::{self, ActivityQuery, CredentialRequest, ManagementResult, ProviderRequest, RecordingRequest, VoiceRequest};
    use crate::engine::runner::{argv_for_kind, run_kind, Semaphore};
    use crate::engine::types::EngineRunResult;
    use crate::{bar, prefs, tray};

    /// At most two heavy engine runs at once; the event stream is separate.
    const MAX_CONCURRENT_RUNS: usize = 2;

    pub struct AppState {
        run_semaphore: Arc<Semaphore>,
        events: Arc<EventManager>,
        /// Last configuredPath from the frontend, for start_events.
        last_configured_path: Mutex<Option<String>>,
        selected_monitor_key: Mutex<Option<String>>,
        /// Single-flight task slot: generation of the task submitted from
        /// this Desktop process, if any. Prevents main window + Notch (or a
        /// double submit) from running two PromptWithReport exchanges.
        task_active: Mutex<Option<u64>>,
        task_generation: Mutex<u64>,
    }

    impl Default for AppState {
        fn default() -> Self {
            Self {
                run_semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_RUNS)),
                events: Arc::new(EventManager::new()),
                last_configured_path: Mutex::new(None),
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
        app.state::<AppState>().selected_monitor_key.lock().unwrap().clone()
    }

    fn remember_configured(state: &AppState, configured_path: &Option<String>) {
        let next = configured_path
            .as_deref()
            .map(str::trim)
            .filter(|path| !path.is_empty())
            .map(str::to_string);
        // Clearing the engine path must clear the cached override as well;
        // otherwise start_events can keep launching a stale executable.
        *state.last_configured_path.lock().unwrap() = next;
    }

    fn reported_recording_active(value: &Value) -> Option<bool> {
        let status = value
            .get("recording")
            .or_else(|| value.get("status"))
            .unwrap_or(value);
        let from_state = match status.get("state").and_then(Value::as_str) {
            Some("recording" | "protected_paused" | "stopping") => Some(true),
            Some("idle") => Some(false),
            _ => None,
        };
        let from_boolean = status
            .get("active")
            .and_then(Value::as_bool)
            .or_else(|| status.get("recording").and_then(Value::as_bool));
        // Contradictory payloads are unknown, never idle.
        if let (Some(state), Some(boolean)) = (from_state, from_boolean) {
            if state != boolean {
                return None;
            }
        }
        from_state.or(from_boolean)
    }

    /// Decide whether the recording monitor should emit. Unknown is emitted
    /// on entry (including the very first report) so the Notch shows REC?
    /// instead of implying idle.
    fn recording_emit(last_emitted: Option<Option<bool>>, report: Option<bool>) -> bool {
        last_emitted != Some(report)
    }

    /// Keep a native recording signal alive even when the main window is hidden.
    /// The Dynamic Notch receives only the Engine-reported active/inactive state.
    fn start_recording_monitor(app: AppHandle) {
        let _ = std::thread::Builder::new()
            .name("deskdive-recording-indicator".into())
            .spawn(move || {
                let mut last_emitted: Option<Option<bool>> = None;
                loop {
                    let report = {
                        let state = app.state::<AppState>();
                        let configured = configured_path_for_events(&app, &state);
                        let semaphore = Arc::clone(&state.run_semaphore);
                        drop(state);
                        let _permit = semaphore.acquire();
                        management::recording_control(
                            configured.as_deref(),
                            RecordingRequest { action: "status".into() },
                        )
                        .ok()
                        .and_then(|result| result.data.as_ref().and_then(reported_recording_active))
                    };

                    if recording_emit(last_emitted, report) {
                        last_emitted = Some(report);
                        let _ = app.emit_to(
                            bar::BAR_LABEL,
                            "engine-recording-state",
                            serde_json::json!({ "active": report }),
                        );
                    }

                    std::thread::sleep(std::time::Duration::from_secs(3));
                }
            });
    }

    fn prefs_file(app: &AppHandle) -> Result<PathBuf, String> {
        let config_dir = app
            .path()
            .config_dir()
            .map_err(|err| format!("could not resolve config dir: {err}"))?;
        Ok(prefs::prefs_path(&config_dir))
    }

    /// Configured path for start_events: last seen from the frontend, else
    /// the persisted `enginePath` pref, else None (standard discovery).
    fn configured_path_for_events(app: &AppHandle, state: &AppState) -> Option<String> {
        if let Some(path) = state.last_configured_path.lock().unwrap().clone() {
            return Some(path);
        }
        let file = prefs_file(app).ok()?;
        prefs::load_prefs(&file)
            .get("enginePath")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|path| !path.is_empty())
            .map(str::to_string)
    }

    #[tauri::command]
    pub async fn engine_run(
        kind: String,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<EngineRunResult, String> {
        remember_configured(&state, &configured_path);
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
        remember_configured(&state, &configured_path);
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
                Err(message) => {
                    EngineRunResult::failure(format!("connect:{host}"), message)
                }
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
        remember_configured(&state, &configured_path);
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
        outcome: Option<CommandOutcome>,
        duration_ms: Option<u64>,
        generation: u64,
    }

    fn emit_task_state(app: &AppHandle, state: &'static str, outcome: Option<CommandOutcome>, duration_ms: Option<u64>, generation: u64) {
        let _ = app.emit("engine-task-state", EngineTaskStateEvent { state, outcome, duration_ms, generation });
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
            map.insert("barMonitorId".to_string(), Value::String(monitor_id.clone()));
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
    pub async fn engine_task_run(
        app: AppHandle,
        prompt: String,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<TaskRunResult, String> {
        remember_configured(&state, &configured_path);
        let Some(generation) = claim_task_slot(&state) else {
            return Err("TASK_BUSY: a DeskDive task is already running from this Desktop app. Wait for it or stop it before submitting another.".into());
        };
        emit_task_state(&app, "submitting", None, None, generation);
        let result = ipc_v2::run_prompt(prompt, configured_path).await;
        match &result {
            Ok(task) => {
                let state = match task.outcome {
                    CommandOutcome::Completed => "completed",
                    CommandOutcome::Planned => "planned",
                    CommandOutcome::AppliedUnverified => "unverified",
                    CommandOutcome::Cancelled => "cancelled",
                    CommandOutcome::Failed => "failed",
                    CommandOutcome::Stopped => "stopped",
                };
                emit_task_state(&app, state, Some(task.outcome), Some(task.duration_ms), generation);
            }
            Err(_) => emit_task_state(&app, "error", None, None, generation),
        }
        release_task_slot(&state, generation);
        result
    }

    #[tauri::command]
    pub async fn engine_task_status() -> Result<TaskStatus, String> {
        ipc_v2::status().await
    }



    #[tauri::command]
    pub async fn engine_provider_manage(
        request: ProviderRequest,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<ManagementResult, String> {
        remember_configured(&state, &configured_path);
        let path = configured_path.clone();
        tauri::async_runtime::spawn_blocking(move || {
            management::provider_manage(path.as_deref(), request)
        }).await.map_err(|error| format!("Provider worker failed: {error}"))?
    }

    #[tauri::command]
    pub async fn engine_credential_manage(
        request: CredentialRequest,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<ManagementResult, String> {
        remember_configured(&state, &configured_path);
        let path = configured_path.clone();
        tauri::async_runtime::spawn_blocking(move || {
            management::credential_manage(path.as_deref(), request)
        }).await.map_err(|error| format!("Credential worker failed: {error}"))?
    }

    #[tauri::command]
    pub async fn engine_memory_manage(
        request: MemoryActionRequest,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<MemoryActionResult, String> {
        remember_configured(&state, &configured_path);
        ipc_v2::memory_manage(request, configured_path).await
    }

    #[tauri::command]
    pub async fn engine_runtime_settings_get(
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<RuntimeSettingsResult, String> {
        remember_configured(&state, &configured_path);
        ipc_v2::runtime_settings_get(configured_path).await
    }

    #[tauri::command]
    pub async fn engine_runtime_settings_update(
        patch: RuntimeSettingsPatch,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<RuntimeSettingsResult, String> {
        remember_configured(&state, &configured_path);
        ipc_v2::runtime_settings_update(patch, configured_path).await
    }


    /// Capture one explicit desktop frame and metadata through the pinned Engine.
    #[tauri::command]
    pub async fn engine_observe(
        monitor_id: Option<String>,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<EngineObservationResult, String> {
        remember_configured(&state, &configured_path);
        ipc_v2::observe(monitor_id, configured_path).await
    }




    #[tauri::command]
    pub async fn engine_activity_query(
        request: ActivityQuery,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<ManagementResult, String> {
        remember_configured(&state, &configured_path);
        let path = configured_path.clone();
        tauri::async_runtime::spawn_blocking(move || management::read_activity(path.as_deref(), request))
            .await.map_err(|error| format!("Activity worker failed: {error}"))?
    }

    #[tauri::command]
    pub async fn engine_recording_control(
        request: RecordingRequest,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<ManagementResult, String> {
        remember_configured(&state, &configured_path);
        let path = configured_path.clone();
        tauri::async_runtime::spawn_blocking(move || management::recording_control(path.as_deref(), request))
            .await.map_err(|error| format!("Recording worker failed: {error}"))?
    }

    #[tauri::command]
    pub async fn engine_voice_manage(
        request: VoiceRequest,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<ManagementResult, String> {
        remember_configured(&state, &configured_path);
        let path = configured_path.clone();
        tauri::async_runtime::spawn_blocking(move || management::voice_manage(path.as_deref(), request))
            .await.map_err(|error| format!("Voice diagnostic worker failed: {error}"))?
    }


    #[tauri::command]
    pub async fn engine_session_control(action: String) -> Result<SessionControlResult, String> {
        ipc_v2::control_session(&action).await
    }

    #[tauri::command]
    pub async fn engine_daemon_control(
        action: String,
        configured_path: Option<String>,
        state: State<'_, AppState>,
    ) -> Result<DaemonControlResult, String> {
        remember_configured(&state, &configured_path);
        ipc_v2::daemon_control(&action, configured_path).await
    }

    #[tauri::command]
    pub async fn engine_task_stop(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
        let generation = state.task_active.lock().unwrap().unwrap_or(0);
        let result = ipc_v2::stop().await;
        if result.is_ok() {
            emit_task_state(&app, "stop_requested", None, None, generation);
        }
        result
    }

    #[tauri::command]
    pub fn start_events(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
        let configured = configured_path_for_events(&app, &state);
        let exe = resolve_engine(configured.as_deref())?;
        let emit_app = app.clone();
        let emit: crate::engine::events::EmitFn = Arc::new(move |payload| {
            let _ = emit_app.emit("engine-event", payload);
        });
        state.events.start_cursor_shared(&exe, emit)
    }

    #[tauri::command]
    pub fn stop_events(state: State<'_, AppState>) -> Result<(), String> {
        state.events.stop();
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
    mod recording_monitor_tests {
        use super::{claim_task_slot, recording_emit, release_task_slot, reported_recording_active, AppState};
        use serde_json::json;

        #[test]
        fn recognizes_all_engine_active_recording_states() {
            for state in ["recording", "protected_paused", "stopping"] {
                assert_eq!(
                    reported_recording_active(&json!({ "recording": { "state": state } })),
                    Some(true)
                );
            }
        }

        #[test]
        fn contradictory_recording_payload_is_unknown() {
            assert_eq!(
                reported_recording_active(&json!({ "recording": { "active": false, "state": "recording" } })),
                None
            );
            assert_eq!(
                reported_recording_active(&json!({ "recording": { "active": true, "state": "idle" } })),
                None
            );
        }

        #[test]
        fn recording_monitor_emits_unknown_on_entry() {
            assert!(recording_emit(None, None));
            assert!(!recording_emit(Some(None), None));
            assert!(recording_emit(Some(Some(false)), None));
            assert!(recording_emit(Some(None), Some(false)));
        }

        #[test]
        fn task_slot_is_single_flight_with_generations() {
            let state = AppState::default();
            let first = claim_task_slot(&state).expect("first claim");
            assert!(claim_task_slot(&state).is_none());
            release_task_slot(&state, first + 99);
            assert!(claim_task_slot(&state).is_none(), "stale release must not free the slot");
            release_task_slot(&state, first);
            let second = claim_task_slot(&state).expect("second claim");
            assert!(second > first);
        }

        #[test]
        fn recognizes_idle_and_preserves_unknown_as_unknown() {
            assert_eq!(
                reported_recording_active(&json!({ "recording": { "state": "idle" } })),
                Some(false)
            );
            assert_eq!(
                reported_recording_active(&json!({ "recording": { "state": "unavailable" } })),
                None
            );
            assert_eq!(reported_recording_active(&json!({})), None);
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
                            let monitor = app.state::<AppState>().selected_monitor_key.lock().unwrap().clone();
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
                bar_resize,
                bar_show,
                bar_list_monitors,
                bar_set_monitor,
                engine_task_run,
                engine_task_status,
                engine_provider_manage,
                engine_credential_manage,
                engine_memory_manage,
                engine_runtime_settings_get,
                engine_runtime_settings_update,
                engine_observe,
                engine_activity_query,
                engine_recording_control,
                engine_voice_manage,
                engine_session_control,
                engine_daemon_control,
                engine_task_stop,
                start_events,
                stop_events,
                prefs_get,
                prefs_set
            ])
            .setup(|app| {
                tray::setup(app.handle())?;
                bar::register_shortcut(app.handle());
                let selected = prefs_file(app.handle()).ok()
                    .and_then(|path| prefs::load_prefs(&path).get("barMonitorId").and_then(Value::as_str).map(str::to_string))
                    .filter(|key| bar::move_to_monitor(app.handle(), key).is_ok());
                *app.state::<AppState>().selected_monitor_key.lock().unwrap() = selected.clone();
                bar::show_bar_idle(app.handle(), selected.as_deref());
                start_recording_monitor(app.handle().clone());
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
