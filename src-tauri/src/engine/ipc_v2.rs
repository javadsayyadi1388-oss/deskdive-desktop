//! Secure client for the pinned DeskDive Engine local IPC v2.
//!
//! Prompt text travels only inside the current-user local named pipe. It is
//! never placed in process arguments, environment variables, or logs.

use std::{ffi::{CStr, c_void}, io, path::Path, time::{Duration, Instant}};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use super::{discovery::resolve_engine, runner::{run_argv, run_kind}};

const IPC_PROTOCOL_VERSION: u32 = 2;
const MAX_REQUEST_BYTES: usize = 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 64 * 1024 * 1024;
const STATUS_TIMEOUT: Duration = Duration::from_secs(20);
const OBSERVATION_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_OBSERVATION_JPEG_BYTES: usize = 16 * 1024 * 1024;
const TASK_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const DAEMON_START_TIMEOUT: Duration = Duration::from_secs(15);
const DAEMON_READY_TIMEOUT: Duration = Duration::from_secs(8);

fn is_missing_daemon_pipe(error: &io::Error) -> bool {
    matches!(error.kind(), io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused)
        || error.raw_os_error().is_some_and(|code| matches!(code, 2 | 3))
}


#[derive(Serialize)]
struct WireRequest<'a> {
    protocol_version: u32,
    request: EngineRequest<'a>,
    #[serde(skip_serializing_if = "Option::is_none")]
    jpeg_bin_v1: Option<Uuid>,
}

// IMPORTANT: MessagePack enum variants use their ordinal index in the
// upstream v0.5.2 IpcRequest enum. Keep this complete order aligned with
// src/daemon/ipc.rs; payloads are only needed for the three operations below.
#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum EngineRequest<'a> {
    ReadSessionEvents { after: String },
    Status,
    StatusCurrent,
    Shell,
    StopBound,
    Prompt { text: String },
    PromptWithReport { text: &'a str, nonce: Uuid },
    Observe(EngineCaptureRequest),
    ObserveRoi,
    ObserveSince,
    Submit,
    SubmitCapabilities,
    SubmitWithOptions,
    Pause,
    Resume,
    Stop,
    ResetSession,
    UpdateSettings(RuntimeSettingsPatch),
    ReplayHistory,
    MemoryRead { profile: Option<String> },
    MemoryAppend { profile: Option<String>, entry: String },
    MemoryForget { profile: Option<String>, revision: Option<u64>, index: usize },
    MemoryReload,
    RecordStart,
    RecordStop,
    RecordStatus,
    Shutdown,
    External(serde_json::Value),
}

#[derive(Deserialize)]
struct CurrentReply {
    status: CurrentStatus,
}

#[derive(Deserialize)]
struct CurrentStatus {
    instance: Option<InstanceMetadata>,
    session: SessionStatusProjection,
    #[serde(default)]
    prompt_report: bool,
    settings: EngineRuntimeSettings,
}

#[derive(Deserialize)]
struct SessionStatusProjection {
    session_id: String,
    state: EngineSessionState,
    #[serde(default)]
    pause_cause: Option<EnginePauseCause>,
}

#[derive(Deserialize)]
struct InstanceMetadata {
    nonce: Uuid,
    protocol_version: u32,
}

// IMPORTANT: IpcResponse is also an ordinal-indexed MessagePack enum.
// Preserve the upstream v0.5.2 variant order for Status, PromptReport,
// Accepted, Busy and Error. Unused variants remain placeholders here.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum EngineResponse {
    SessionEvents(serde_json::Value),
    Status(CurrentStatus),
    Shell {
        outcome: Option<serde_json::Value>,
        text: Option<String>,
        error: Option<String>,
    },
    Accepted,
    CommandOutcome(serde_json::Value),
    PromptReport {
        outcome: CommandOutcome,
        #[serde(default)]
        failure: Option<Value>,
        #[serde(default)]
        text: Option<String>,
    },
    Submitted,
    SubmitCapabilities { options: bool, #[serde(default)] desktop_post_v1: bool },
    SubmittedWithOptions(serde_json::Value),
    Planned { #[serde(default)] observation_id: Option<u64>, #[serde(default)] planned_steps: Option<usize> },
    Busy { owner: Value },
    Observation {
        observation_id: u64,
        bounds: EngineRect,
        #[serde(deserialize_with = "deserialize_image_bytes")]
        image: Vec<u8>,
        #[serde(default)]
        monitors: Vec<EngineMonitorInfo>,
        #[serde(default)]
        active_window: Option<EngineWindowInfo>,
        #[serde(default)]
        pointer: Option<EnginePointerState>,
    },
    ObservationUnchanged {
        observation_id: u64,
        bounds: EngineRect,
        #[serde(default)]
        monitors: Vec<EngineMonitorInfo>,
        #[serde(default)]
        active_window: Option<EngineWindowInfo>,
        #[serde(default)]
        pointer: Option<EnginePointerState>,
        digest: u128,
    },
    Settings(EngineRuntimeSettings),
    Reset(serde_json::Value),
    Memory { profile: serde_json::Value, revision: serde_json::Value, entries: Vec<String> },
    Recording(serde_json::Value),
    Error { code: String, message: String },
    External(serde_json::Value),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
struct EngineCaptureRequest {
    monitor_id: Option<String>,
    max_size: Option<(u32, u32)>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineMonitorInfo {
    pub id: String,
    pub bounds: EngineRect,
    pub scale_factor: f64,
    pub primary: bool,
    #[serde(default)]
    pub work_area: Option<EngineRect>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineWindowInfo {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub app: Option<String>,
    #[serde(default)]
    pub editable: Option<bool>,
    #[serde(default)]
    pub bounds: Option<EngineRect>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineNormPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnginePointerState {
    pub point: EngineNormPoint,
    pub left: bool,
    pub right: bool,
    pub scroll: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineObservationResult {
    pub observation_id: u64,
    pub bounds: EngineRect,
    pub image_data_url: String,
    pub monitors: Vec<EngineMonitorInfo>,
    pub active_window: Option<EngineWindowInfo>,
    pub pointer: Option<EnginePointerState>,
    pub captured_at_ms: u64,
    pub duration_ms: u64,
}

fn deserialize_image_bytes<'de, D>(decoder: D) -> Result<Vec<u8>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::de::{self, SeqAccess, Visitor};
    use std::fmt;

    struct JpegBytes;
    impl<'de> Visitor<'de> for JpegBytes {
        type Value = Vec<u8>;

        fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            formatter.write_str("JPEG bytes or a byte array")
        }

        fn visit_bytes<E: de::Error>(self, bytes: &[u8]) -> Result<Self::Value, E> {
            Ok(bytes.to_vec())
        }

        fn visit_byte_buf<E: de::Error>(self, bytes: Vec<u8>) -> Result<Self::Value, E> {
            Ok(bytes)
        }

        fn visit_seq<A: SeqAccess<'de>>(self, sequence: A) -> Result<Self::Value, A::Error> {
            Vec::<u8>::deserialize(de::value::SeqAccessDeserializer::new(sequence))
        }
    }

    if decoder.is_human_readable() {
        Vec::<u8>::deserialize(decoder)
    } else {
        decoder.deserialize_bytes(JpegBytes)
    }
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut output = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let a = chunk[0];
        let b = *chunk.get(1).unwrap_or(&0);
        let c = *chunk.get(2).unwrap_or(&0);
        output.push(TABLE[(a >> 2) as usize] as char);
        output.push(TABLE[(((a & 0x03) << 4) | (b >> 4)) as usize] as char);
        output.push(if chunk.len() > 1 { TABLE[(((b & 0x0f) << 2) | (c >> 6)) as usize] as char } else { '=' });
        output.push(if chunk.len() > 2 { TABLE[(c & 0x3f) as usize] as char } else { '=' });
    }
    output
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EngineSessionState {
    Ready,
    Listening,
    Running,
    Paused,
    Editing,
    Reviewing,
    Terminated,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum EnginePauseCause {
    Operator,
    PhysicalTakeover,
    ExternalInput,
    MonitorLost,
    NoProgress,
    Review(EngineReviewRejection),
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum EngineReviewRejection {
    FocusChanged,
    DisplayChanged,
    TargetChanged,
    EvidenceUnavailable,
    Expired,
    Withdrawn,
    AuthorityLost,
    EntryBlocked,
}

impl EnginePauseCause {
    fn label(self) -> String {
        match self {
            Self::Operator => "operator".into(),
            Self::PhysicalTakeover => "physical_takeover".into(),
            Self::ExternalInput => "external_input".into(),
            Self::MonitorLost => "monitor_lost".into(),
            Self::NoProgress => "no_progress".into(),
            Self::Review(reason) => {
                let reason = match reason {
                    EngineReviewRejection::FocusChanged => "focus_changed",
                    EngineReviewRejection::DisplayChanged => "display_changed",
                    EngineReviewRejection::TargetChanged => "target_changed",
                    EngineReviewRejection::EvidenceUnavailable => "evidence_unavailable",
                    EngineReviewRejection::Expired => "expired",
                    EngineReviewRejection::Withdrawn => "withdrawn",
                    EngineReviewRejection::AuthorityLost => "authority_lost",
                    EngineReviewRejection::EntryBlocked => "entry_blocked",
                };
                format!("review:{reason}")
            }
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommandOutcome {
    Completed,
    Planned,
    AppliedUnverified,
    Cancelled,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRunResult {
    pub outcome: CommandOutcome,
    pub session_id: String,
    pub text: Option<String>,
    pub failure: Option<Value>,
    pub duration_ms: u64,
}


#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionControlResult {
    pub action: String,
    pub accepted: bool,
    pub reset_outcome: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DaemonControlResult {
    pub action: String,
    pub ok: bool,
    pub output: String,
    pub status: Option<TaskStatus>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskStatus {
    pub session_id: String,
    pub state: EngineSessionState,
    pub pause_cause: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(deny_unknown_fields)]
pub struct RuntimeSettingsPatch {
    pub mode: Option<String>,
    pub pacing: Option<String>,
    pub motion_trail: Option<bool>,
    pub skin: Option<String>,
    pub locale: Option<String>,
    pub hud_anchor: Option<String>,
    pub hud_style: Option<String>,
    pub muted: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct EngineRuntimeSettings {
    pub revision: u64,
    pub mode: String,
    pub pacing: String,
    pub motion_trail: bool,
    pub skin: String,
    pub locale: String,
    pub hud_anchor: String,
    pub hud_style: String,
    pub muted: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSettingsResult {
    pub settings: EngineRuntimeSettings,
    pub duration_ms: u64,
}

fn validate_runtime_settings_patch(patch: &RuntimeSettingsPatch) -> Result<(), String> {
    fn one_of(field: &str, value: &Option<String>, allowed: &[&str]) -> Result<(), String> {
        if let Some(value) = value.as_deref() {
            if !allowed.contains(&value) {
                return Err(format!("Unsupported {field} value."));
            }
        }
        Ok(())
    }
    one_of("execution mode", &patch.mode, &["standard", "step_confirm", "dry_run", "guide"])?;
    one_of("action pacing", &patch.pacing, &["calm", "standard", "fast"])?;
    one_of("locale", &patch.locale, &["en", "zh-CN", "ja", "ko", "es", "pt-BR", "ru", "de", "tr"])?;
    one_of("HUD anchor", &patch.hud_anchor, &["top-left", "top-right", "middle-left", "middle-right", "bottom-left", "bottom-right"])?;
    one_of("HUD style", &patch.hud_style, &["companion", "pill", "tray-only"])?;
    if let Some(skin) = patch.skin.as_deref() {
        if skin.is_empty() || skin.len() > 64
            || !skin.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        {
            return Err("Invalid skin identifier.".into());
        }
    }
    if patch.mode.is_none() && patch.pacing.is_none() && patch.motion_trail.is_none()
        && patch.skin.is_none() && patch.locale.is_none() && patch.hud_anchor.is_none()
        && patch.hud_style.is_none() && patch.muted.is_none()
    {
        return Err("At least one runtime setting must be provided.".into());
    }
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryActionRequest {
    pub action: String,
    pub entry: Option<String>,
    pub profile: Option<String>,
    pub revision: Option<u64>,
    pub index: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryActionResult {
    pub action: String,
    pub profile: String,
    pub revision: u64,
    pub entries: Vec<String>,
    pub duration_ms: u64,
}

fn memory_entry_is_valid(entry: &str) -> bool {
    !entry.trim().is_empty()
        && entry.chars().count() <= 1_500
        && !entry.contains('\0')
}


#[cfg(windows)]
mod windows_transport {
    use super::*;
    use std::os::windows::io::AsRawHandle;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeClient};

    #[link(name = "advapi32")]
    extern "system" {
        fn GetTokenInformation(token: *mut c_void, class: i32, data: *mut c_void, size: u32, used: *mut u32) -> i32;
        fn ConvertSidToStringSidA(sid: *mut c_void, text: *mut *mut i8) -> i32;
        fn GetSecurityInfo(handle: *mut c_void, kind: i32, info: u32, owner: *mut *mut c_void,
            group: *mut *mut c_void, dacl: *mut *mut c_void, sacl: *mut *mut c_void,
            descriptor: *mut *mut c_void) -> u32;
        fn EqualSid(first: *mut c_void, second: *mut c_void) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(memory: *mut c_void) -> *mut c_void;
    }

    fn current_user_sid() -> io::Result<String> {
        // GetCurrentProcessToken() is the Windows pseudo-handle -4.
        let token = -4isize as *mut c_void;
        let mut data = [0usize; 2 + 68usize.div_ceil(std::mem::size_of::<usize>())];
        let mut used = 0u32;
        // SAFETY: data is aligned and large enough for TOKEN_USER and a maximum-sized SID.
        unsafe {
            if GetTokenInformation(token, 1, data.as_mut_ptr().cast(), std::mem::size_of_val(&data) as u32, &mut used) == 0 {
                return Err(io::Error::last_os_error());
            }
            let sid = *(data.as_ptr().cast::<*mut c_void>());
            let mut sid_text = std::ptr::null_mut();
            if ConvertSidToStringSidA(sid, &mut sid_text) == 0 {
                return Err(io::Error::last_os_error());
            }
            let result = CStr::from_ptr(sid_text).to_string_lossy().into_owned();
            LocalFree(sid_text.cast());
            Ok(result)
        }
    }

    fn verify_pipe_owner(pipe: &NamedPipeClient, user_sid: &str) -> io::Result<()> {
        const SE_KERNEL_OBJECT: i32 = 6;
        const OWNER_SECURITY_INFORMATION: u32 = 1;
        let token = -4isize as *mut c_void;
        let mut token_data = [0usize; 2 + 68usize.div_ceil(std::mem::size_of::<usize>())];
        let mut used = 0u32;
        // SAFETY: the token buffer is aligned and the pipe handle remains open during the check.
        unsafe {
            if GetTokenInformation(token, 1, token_data.as_mut_ptr().cast(), std::mem::size_of_val(&token_data) as u32, &mut used) == 0 {
                return Err(io::Error::last_os_error());
            }
            let user = *(token_data.as_ptr().cast::<*mut c_void>());
            let mut owner = std::ptr::null_mut();
            let mut descriptor = std::ptr::null_mut();
            let error = GetSecurityInfo(pipe.as_raw_handle().cast(), SE_KERNEL_OBJECT, OWNER_SECURITY_INFORMATION,
                &mut owner, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), &mut descriptor);
            if error != 0 {
                return Err(io::Error::from_raw_os_error(error as i32));
            }
            let same_owner = !owner.is_null() && EqualSid(owner, user) != 0;
            LocalFree(descriptor);
            if !same_owner {
                return Err(io::Error::new(io::ErrorKind::PermissionDenied, "DeskDive IPC pipe owner does not match the current Windows user"));
            }
            let mut sid_text = std::ptr::null_mut();
            if ConvertSidToStringSidA(user, &mut sid_text) == 0 {
                return Err(io::Error::last_os_error());
            }
            let actual_sid = CStr::from_ptr(sid_text).to_string_lossy().into_owned();
            LocalFree(sid_text.cast());
            if actual_sid != user_sid {
                return Err(io::Error::new(io::ErrorKind::PermissionDenied, "DeskDive IPC SID changed during connection"));
            }
        }
        Ok(())
    }

    async fn connect() -> io::Result<NamedPipeClient> {
        let sid = current_user_sid()?;
        let endpoint = format!(r"\\.\pipe\deskdive-ipc-{sid}");
        if !endpoint.starts_with(r"\\.\pipe\deskdive-ipc-") {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "invalid DeskDive IPC endpoint"));
        }
        let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
        loop {
            match ClientOptions::new().open(&endpoint) {
                Ok(pipe) => {
                    verify_pipe_owner(&pipe, &sid)?;
                    return Ok(pipe);
                }
                Err(error) if error.raw_os_error() == Some(231) && tokio::time::Instant::now() < deadline => {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
                Err(error) => return Err(error),
            }
        }
    }

    pub(super) async fn exchange(request: EngineRequest<'_>, timeout: Duration) -> Result<Vec<u8>, String> {
        let wire = WireRequest { protocol_version: IPC_PROTOCOL_VERSION, request, jpeg_bin_v1: None };
        let payload = rmp_serde::to_vec_named(&wire).map_err(|error| format!("IPC encode failed: {error}"))?;
        if payload.len() > MAX_REQUEST_BYTES {
            return Err("IPC request exceeds the 1 MiB Engine limit".into());
        }
        let mut pipe = connect().await.map_err(|error| {
            if is_missing_daemon_pipe(&error) {
                format!("PIPE_NOT_RUNNING: {error}")
            } else {
                format!("DeskDive IPC connection rejected: {error}")
            }
        })?;
        let io = async {
            pipe.write_all(&(payload.len() as u32).to_be_bytes()).await?;
            pipe.write_all(&payload).await?;
            pipe.flush().await?;
            let mut header = [0u8; 4];
            pipe.read_exact(&mut header).await?;
            let size = u32::from_be_bytes(header) as usize;
            if size > MAX_RESPONSE_BYTES {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "Engine IPC response exceeds 64 MiB"));
            }
            let mut response = vec![0u8; size];
            pipe.read_exact(&mut response).await?;
            Ok::<Vec<u8>, io::Error>(response)
        };
        tokio::time::timeout(timeout, io).await
            .map_err(|_| "DeskDive IPC request timed out".to_string())?
            .map_err(|error| format!("DeskDive IPC exchange failed: {error}"))
    }
}

#[cfg(windows)]
async fn exchange(request: EngineRequest<'_>, timeout: Duration) -> Result<Vec<u8>, String> {
    windows_transport::exchange(request, timeout).await
}

#[cfg(not(windows))]
async fn exchange(_request: EngineRequest<'_>, _timeout: Duration) -> Result<Vec<u8>, String> {
    Err("Engine IPC v2 Desktop bridge is currently implemented for Windows only".into())
}

async fn read_status() -> Result<CurrentStatus, String> {
    let bytes = exchange(EngineRequest::StatusCurrent, STATUS_TIMEOUT).await?;
    // StatusCurrent is the special CurrentReply struct shape, not the
    // ordinary IpcResponse::Status enum variant.
    let reply: CurrentReply = rmp_serde::from_slice(&bytes)
        .map_err(|error| format!("Invalid DeskDive StatusCurrent response: {error}"))?;
    let status = reply.status;
    let instance = status.instance.as_ref().ok_or_else(|| "DeskDive daemon did not report its instance metadata".to_string())?;
    if instance.protocol_version != IPC_PROTOCOL_VERSION {
        return Err(format!("DeskDive IPC protocol mismatch: expected v{IPC_PROTOCOL_VERSION}, received v{}", instance.protocol_version));
    }
    Ok(status)
}

/// Attach-only status read for passive paths (page-load reads). Never
/// starts a daemon/Owner as a side effect of merely viewing a panel.
async fn require_daemon() -> Result<CurrentStatus, String> {
    read_status().await.map_err(|error| {
        if error.starts_with("PIPE_NOT_RUNNING:") {
            "DeskDive daemon is not running. Start it explicitly from Activity → Session before using this panel.".to_string()
        } else {
            error
        }
    })
}

async fn ensure_daemon(executable: &Path) -> Result<CurrentStatus, String> {
    match read_status().await {
        Ok(status) => return Ok(status),
        Err(error) if error.starts_with("PIPE_NOT_RUNNING:") => {}
        Err(error) => {
            return Err(format!(
                "DeskDive IPC status check failed; refusing automatic daemon startup: {error}"
            ));
        }
    }

    let path = executable.to_path_buf();
    let result = tokio::task::spawn_blocking(move || {
        run_argv(&path, "daemon_start", &["daemon", "start"], DAEMON_START_TIMEOUT)
    }).await.map_err(|error| format!("Daemon startup worker failed: {error}"))?;
    if !result.ok && !result.stderr.to_lowercase().contains("already") {
        return Err(format!("Could not start DeskDive daemon: {}", result.stderr.trim()));
    }

    let deadline = tokio::time::Instant::now() + DAEMON_READY_TIMEOUT;
    loop {
        if let Ok(status) = read_status().await {
            return Ok(status);
        }
        if tokio::time::Instant::now() >= deadline {
            return Err("DeskDive daemon did not become ready after daemon start".into());
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
}

/// Run one user prompt through the Engine's nonce-bound local IPC.
/// The input is never passed to Command::arg or persisted by Desktop.
pub async fn run_prompt(prompt: String, configured_path: Option<String>) -> Result<TaskRunResult, String> {
    if prompt.trim().is_empty() {
        return Err("Please enter a task before sending it.".into());
    }
    if prompt.len() > 256 * 1024 || prompt.contains('\0') {
        return Err("Task text is invalid or exceeds the Engine's 256 KiB limit.".into());
    }

    let executable = resolve_engine(configured_path.as_deref())?;
    let probe = {
        let path = executable.clone();
        tokio::task::spawn_blocking(move || run_kind(&path, "probe"))
            .await.map_err(|error| format!("Engine probe worker failed: {error}"))?
    };
    if !probe.ok {
        return Err(if probe.stderr.contains("ENGINE_NOT_FOUND") { probe.stderr } else { format!("DeskDive engine probe failed: {}", probe.stderr) });
    }

    let started = Instant::now();
    let status = ensure_daemon(&executable).await?;
    let instance = status.instance.ok_or_else(|| "DeskDive daemon did not report its instance metadata".to_string())?;
    if !status.prompt_report {
        return Err("The running DeskDive daemon does not advertise PromptWithReport support.".into());
    }
    let session_id = status.session.session_id;
    let response = exchange(EngineRequest::PromptWithReport { text: &prompt, nonce: instance.nonce }, TASK_TIMEOUT).await?;
    let result: EngineResponse = rmp_serde::from_slice(&response)
        .map_err(|error| format!("Invalid DeskDive task response: {error}"))?;

    match result {
        EngineResponse::PromptReport { outcome, failure, text } => Ok(TaskRunResult {
            outcome,
            session_id,
            text,
            failure,
            duration_ms: started.elapsed().as_millis() as u64,
        }),
        EngineResponse::Error { code, message } => Err(format!("DeskDive rejected the task ({code}): {message}")),
        EngineResponse::Busy { owner } => Err(format!("DeskDive is busy (owner: {owner}). Finish or stop the active operation first.")),
        EngineResponse::Accepted => Err("DeskDive returned an unexpected acknowledgement for a task request.".into()),
        _ => Err("DeskDive returned an unexpected IPC response for PromptWithReport.".into()),
    }
}




fn valid_rect(rect: &EngineRect) -> bool {
    rect.width > 0 && rect.height > 0 && rect.width <= 32_768 && rect.height <= 32_768
}

/// Engine payloads are untrusted input: reject impossible geometry and
/// clamp/drop out-of-range pointer and window metadata before the renderer.
fn validate_observation(
    bounds: &EngineRect,
    monitors: &[EngineMonitorInfo],
    active_window: &mut Option<EngineWindowInfo>,
    pointer: &mut Option<EnginePointerState>,
) -> Result<(), String> {
    if !valid_rect(bounds) {
        return Err("DeskDive returned invalid observation bounds.".into());
    }
    if monitors.len() > 32 {
        return Err("DeskDive returned too many monitors.".into());
    }
    for monitor in monitors {
        if monitor.id.is_empty() || monitor.id.len() > 256 || !valid_rect(&monitor.bounds)
            || !monitor.scale_factor.is_finite()
            || !(0.1..=8.0).contains(&monitor.scale_factor)
            || monitor.work_area.as_ref().is_some_and(|area| !valid_rect(area))
        {
            return Err("DeskDive returned invalid monitor metadata.".into());
        }
    }
    if let Some(window) = active_window.as_mut() {
        window.title = window.title.chars().take(512).collect();
        if let Some(app) = window.app.as_mut() {
            *app = app.chars().take(256).collect();
        }
        if window.bounds.as_ref().is_some_and(|rect| !valid_rect(rect)) {
            window.bounds = None;
        }
    }
    if let Some(state) = pointer.as_ref() {
        let point = &state.point;
        if !point.x.is_finite() || !point.y.is_finite()
            || !(0.0..=1.0).contains(&point.x) || !(0.0..=1.0).contains(&point.y)
        {
            *pointer = None;
        }
    }
    Ok(())
}

/// Capture an explicit, one-shot desktop observation through DeskDive Engine IPC v2.
pub async fn observe(
    monitor_id: Option<String>,
    configured_path: Option<String>,
) -> Result<EngineObservationResult, String> {
    if monitor_id.as_ref().is_some_and(|id| id.trim().is_empty() || id.len() > 256 || id.contains('\0')) {
        return Err("Invalid monitor identifier.".into());
    }
    let executable = resolve_engine(configured_path.as_deref())?;
    ensure_daemon(&executable).await?;
    let started = Instant::now();
    let request = EngineCaptureRequest {
        monitor_id,
        max_size: Some((1600, 900)),
    };
    let bytes = exchange(EngineRequest::Observe(request), OBSERVATION_TIMEOUT).await?;
    let response: EngineResponse = rmp_serde::from_slice(&bytes)
        .map_err(|error| format!("Invalid DeskDive observation response: {error}"))?;
    match response {
        EngineResponse::Observation { observation_id, bounds, image, monitors, mut active_window, mut pointer } => {
            validate_observation(&bounds, &monitors, &mut active_window, &mut pointer)?;
            if image.len() < 4 || image.len() > MAX_OBSERVATION_JPEG_BYTES
                || !image.starts_with(&[0xff, 0xd8]) || !image.ends_with(&[0xff, 0xd9]) {
                return Err("DeskDive returned an invalid or oversized JPEG observation.".into());
            }
            let captured_at_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis()
                .min(u128::from(u64::MAX)) as u64;
            Ok(EngineObservationResult {
                observation_id,
                bounds,
                image_data_url: format!("data:image/jpeg;base64,{}", encode_base64(&image)),
                monitors,
                active_window,
                pointer,
                captured_at_ms,
                duration_ms: started.elapsed().as_millis() as u64,
            })
        }
        EngineResponse::Error { code, message } => Err(format!("DeskDive observation failed ({code}): {message}")),
        EngineResponse::ObservationUnchanged { .. } => Err("DeskDive returned an unchanged observation without a requested baseline.".into()),
        _ => Err("DeskDive returned an unexpected IPC response for Observe.".into()),
    }
}

/// Access profile memory using the Engine's authenticated IPC v2 path.
/// Entry text is never sent through process arguments or written to Desktop logs.
pub async fn memory_manage(
    request: MemoryActionRequest,
    configured_path: Option<String>,
) -> Result<MemoryActionResult, String> {
    let action = request.action.as_str();
    let engine_request = match action {
        "list" => EngineRequest::MemoryRead { profile: request.profile },
        "add" => {
            let entry = request.entry.ok_or("A memory entry is required.")?;
            if !memory_entry_is_valid(&entry) {
                return Err("Memory entries must contain 1–1500 characters and no NUL bytes.".into());
            }
            EngineRequest::MemoryAppend { profile: request.profile, entry }
        }
        "forget" => {
            let profile = request.profile.ok_or("Reload Memory before removing an entry.")?;
            let revision = request.revision.ok_or("Reload Memory before removing an entry.")?;
            let index = request.index.ok_or("A memory entry index is required.")?;
            EngineRequest::MemoryForget { profile: Some(profile), revision: Some(revision), index }
        }
        "reload" => EngineRequest::MemoryReload,
        _ => return Err("Unsupported Engine Memory action.".into()),
    };

    let executable = resolve_engine(configured_path.as_deref())?;
    let started = Instant::now();
    if action == "list" {
        require_daemon().await?;
    } else {
        ensure_daemon(&executable).await?;
    }
    let bytes = exchange(engine_request, STATUS_TIMEOUT).await?;
    let response: EngineResponse = rmp_serde::from_slice(&bytes)
        .map_err(|error| format!("Invalid DeskDive Memory response: {error}"))?;
    match response {
        EngineResponse::Memory { profile, revision, entries } => {
            let profile = profile.as_str()
                .filter(|value| !value.is_empty())
                .ok_or_else(|| "DeskDive returned an invalid Memory profile identifier.".to_string())?
                .to_string();
            let revision = revision.as_u64()
                .ok_or_else(|| "DeskDive returned an invalid Memory revision.".to_string())?;
            Ok(MemoryActionResult {
                action: action.to_string(),
                profile,
                revision,
                entries,
                duration_ms: started.elapsed().as_millis() as u64,
            })
        },
        EngineResponse::Error { code, message } => {
            Err(format!("DeskDive Memory operation failed ({code}): {message}"))
        }
        EngineResponse::Accepted => Err("DeskDive accepted the Memory action but did not return the required snapshot.".into()),
        _ => Err("DeskDive returned an unexpected IPC response for Memory.".into()),
    }
}

/// Read the current Engine-owned runtime settings snapshot.
pub async fn runtime_settings_get(
    configured_path: Option<String>,
) -> Result<RuntimeSettingsResult, String> {
    let _executable = resolve_engine(configured_path.as_deref())?;
    let started = Instant::now();
    let current = require_daemon().await?;
    Ok(RuntimeSettingsResult {
        settings: current.settings,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

/// Apply only fields supported by the pinned v0.5.2 RuntimeSettingsPatch.
pub async fn runtime_settings_update(
    patch: RuntimeSettingsPatch,
    configured_path: Option<String>,
) -> Result<RuntimeSettingsResult, String> {
    validate_runtime_settings_patch(&patch)?;
    let executable = resolve_engine(configured_path.as_deref())?;
    ensure_daemon(&executable).await?;
    let started = Instant::now();
    let bytes = exchange(EngineRequest::UpdateSettings(patch), STATUS_TIMEOUT).await?;
    let response: EngineResponse = rmp_serde::from_slice(&bytes)
        .map_err(|error| format!("Invalid DeskDive settings response: {error}"))?;
    match response {
        EngineResponse::Settings(settings) => Ok(RuntimeSettingsResult {
            settings,
            duration_ms: started.elapsed().as_millis() as u64,
        }),
        EngineResponse::Error { code, message } => {
            Err(format!("DeskDive settings update failed ({code}): {message}"))
        }
        _ => Err("DeskDive returned an unexpected response for UpdateSettings.".into()),
    }
}

/// Read the daemon-owned session state. This is a status snapshot, not an
/// estimated progress signal.
pub async fn status() -> Result<TaskStatus, String> {
    let current = read_status().await?;
    Ok(TaskStatus {
        session_id: current.session.session_id,
        state: current.session.state,
        pause_cause: current.session.pause_cause.map(EnginePauseCause::label),
    })
}



/// Run only the four documented Daemon operations; no arbitrary argv is
/// accepted. Status comes from the authenticated IPC v2 snapshot.
pub async fn daemon_control(action: &str, configured_path: Option<String>) -> Result<DaemonControlResult, String> {
    let executable = resolve_engine(configured_path.as_deref())?;
    match action {
        "start" => {
            let started = Instant::now();
            let current = ensure_daemon(&executable).await?;
            let status = TaskStatus {
                session_id: current.session.session_id,
                state: current.session.state,
                pause_cause: current.session.pause_cause.map(EnginePauseCause::label),
            };
            Ok(DaemonControlResult {
                action: "start".into(),
                ok: true,
                output: "DeskDive daemon is ready.".into(),
                status: Some(status),
                duration_ms: started.elapsed().as_millis() as u64,
            })
        }
        "status" => {
            let started = Instant::now();
            let current = read_status().await?;
            let status = TaskStatus {
                session_id: current.session.session_id,
                state: current.session.state,
                pause_cause: current.session.pause_cause.map(EnginePauseCause::label),
            };
            Ok(DaemonControlResult {
                action: "status".into(),
                ok: true,
                output: "DeskDive daemon is reachable.".into(),
                status: Some(status),
                duration_ms: started.elapsed().as_millis() as u64,
            })
        }
        "stop" | "logs" => {
            let started = Instant::now();
            let (argv, timeout) = if action == "stop" {
                (&["daemon", "stop"][..], DAEMON_START_TIMEOUT)
            } else {
                (&["daemon", "logs"][..], Duration::from_secs(8))
            };
            let path = executable.clone();
            let action_name = action.to_string();
            let result = tokio::task::spawn_blocking(move || run_argv(&path, &action_name, argv, timeout))
                .await.map_err(|error| format!("Daemon {action} worker failed: {error}"))?;
            if !result.ok {
                return Err(result.stderr.trim().to_string());
            }
            Ok(DaemonControlResult {
                action: action.to_string(),
                ok: true,
                output: if result.stdout.is_empty() { result.stderr } else { result.stdout },
                status: None,
                duration_ms: started.elapsed().as_millis() as u64,
            })
        }
        _ => Err("Unsupported Daemon action.".into()),
    }
}

/// Send one of the pinned Engine's closed Session control operations.
/// The Engine retains authority over physical takeover and approval gates.
pub async fn control_session(action: &str) -> Result<SessionControlResult, String> {
    let (request, label) = match action {
        "pause" => (EngineRequest::Pause, "pause"),
        "resume" => (EngineRequest::Resume, "resume"),
        "reset" => (EngineRequest::ResetSession, "reset"),
        _ => return Err("Unsupported Session action.".into()),
    };
    let bytes = exchange(request, STATUS_TIMEOUT).await?;
    match rmp_serde::from_slice::<EngineResponse>(&bytes)
        .map_err(|error| format!("Invalid DeskDive Session response: {error}"))? {
        EngineResponse::Accepted => Ok(SessionControlResult {
            action: label.into(), accepted: true, reset_outcome: None,
        }),
        EngineResponse::Reset(outcome) if label == "reset" => Ok(SessionControlResult {
            action: label.into(), accepted: true, reset_outcome: Some(outcome),
        }),
        EngineResponse::Error { code, message } => Err(format!("DeskDive rejected Session {label} ({code}): {message}")),
        EngineResponse::Busy { owner } => Err(format!("DeskDive Session is busy (owner: {owner}).")),
        _ => Err(format!("DeskDive returned an unexpected response to Session {label}.")),
    }
}

/// Stop the current Engine-owned session operation. The Engine retains control
/// over approval, physical takeover and resource release semantics.
pub async fn stop() -> Result<(), String> {
    let response = exchange(EngineRequest::Stop, STATUS_TIMEOUT).await?;
    match rmp_serde::from_slice::<EngineResponse>(&response)
        .map_err(|error| format!("Invalid DeskDive stop response: {error}"))? {
        EngineResponse::Accepted => Ok(()),
        EngineResponse::Error { code, message } => Err(format!("DeskDive could not stop the operation ({code}): {message}")),
        EngineResponse::Busy { owner } => Err(format!("DeskDive is busy (owner: {owner})")),
        _ => Err("DeskDive returned an unexpected stop response.".into()),
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use serde::Serialize;

    #[derive(Serialize)]
    struct ExpectedWire<'a> {
        protocol_version: u32,
        request: ExpectedRequest<'a>,
        #[serde(skip_serializing_if = "Option::is_none")]
        jpeg_bin_v1: Option<Uuid>,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "snake_case")]
    enum ExpectedRequest<'a> {
        ReadSessionEvents { after: String },
        Status,
        StatusCurrent,
        Shell,
        StopBound,
        Prompt { text: String },
        PromptWithReport { text: &'a str, nonce: Uuid },
        Observe,
        ObserveRoi,
        ObserveSince,
        Submit,
        SubmitCapabilities,
        SubmitWithOptions,
        Pause,
        Resume,
        Stop,
        ResetSession,
        UpdateSettings,
        ReplayHistory,
        MemoryRead { profile: Option<String> },
        MemoryAppend { profile: Option<String>, entry: String },
        MemoryForget { profile: Option<String>, revision: Option<u64>, index: usize },
        MemoryReload,
        RecordStart,
        RecordStop,
        RecordStatus,
        Shutdown,
        External,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "snake_case")]
    enum ExpectedOutcome {
        Completed,
        Planned,
        AppliedUnverified,
        Cancelled,
        Failed,
        Stopped,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "snake_case")]
    enum ExpectedResponse {
        SessionEvents,
        Status,
        Shell,
        Accepted,
        CommandOutcome,
        PromptReport {
            outcome: ExpectedOutcome,
            failure: Option<serde_json::Value>,
            text: Option<String>,
        },
        Submitted,
        SubmitCapabilities,
        SubmittedWithOptions,
        Planned,
        Busy { owner: serde_json::Value },
        Observation,
        ObservationUnchanged,
        Settings,
        Reset,
        Memory,
        Recording,
        Error { code: String, message: String },
        External,
    }

    #[test]
    fn request_enum_ordinals_match_pinned_engine_v052() {
        let nonce = Uuid::parse_str("9c8b7b2b-6e9a-4f3d-bec3-fb2cb82086f7").unwrap();
        let requests = [
            (
                rmp_serde::to_vec_named(&WireRequest {
                    protocol_version: IPC_PROTOCOL_VERSION,
                    request: EngineRequest::StatusCurrent,
                    jpeg_bin_v1: None,
                }).unwrap(),
                rmp_serde::to_vec_named(&ExpectedWire {
                    protocol_version: IPC_PROTOCOL_VERSION,
                    request: ExpectedRequest::StatusCurrent,
                    jpeg_bin_v1: None,
                }).unwrap(),
            ),
            (
                rmp_serde::to_vec_named(&WireRequest {
                    protocol_version: IPC_PROTOCOL_VERSION,
                    request: EngineRequest::PromptWithReport { text: "hello", nonce },
                    jpeg_bin_v1: None,
                }).unwrap(),
                rmp_serde::to_vec_named(&ExpectedWire {
                    protocol_version: IPC_PROTOCOL_VERSION,
                    request: ExpectedRequest::PromptWithReport { text: "hello", nonce },
                    jpeg_bin_v1: None,
                }).unwrap(),
            ),
            (
                rmp_serde::to_vec_named(&WireRequest {
                    protocol_version: IPC_PROTOCOL_VERSION,
                    request: EngineRequest::Stop,
                    jpeg_bin_v1: None,
                }).unwrap(),
                rmp_serde::to_vec_named(&ExpectedWire {
                    protocol_version: IPC_PROTOCOL_VERSION,
                    request: ExpectedRequest::Stop,
                    jpeg_bin_v1: None,
                }).unwrap(),
            ),
        ];
        for (actual, expected) in requests {
            assert_eq!(actual, expected);
        }
    }

    #[test]
    fn only_a_missing_pipe_allows_automatic_daemon_startup() {
        assert!(is_missing_daemon_pipe(&io::Error::from(io::ErrorKind::NotFound)));
        assert!(is_missing_daemon_pipe(&io::Error::from(io::ErrorKind::ConnectionRefused)));
        assert!(!is_missing_daemon_pipe(&io::Error::from(io::ErrorKind::PermissionDenied)));
        assert!(!is_missing_daemon_pipe(&io::Error::from(io::ErrorKind::InvalidData)));
    }

    #[test]
    fn observation_validation_rejects_impossible_geometry_and_drops_bad_pointer() {
        let bounds = EngineRect { x: 0, y: 0, width: 1920, height: 1080 };
        let mut window = None;
        let mut pointer = Some(EnginePointerState {
            point: EngineNormPoint { x: f64::NAN, y: 0.5 },
            left: false, right: false, scroll: 0,
        });
        assert!(validate_observation(&bounds, &[], &mut window, &mut pointer).is_ok());
        assert!(pointer.is_none());
        let zero = EngineRect { x: 0, y: 0, width: 0, height: 1080 };
        assert!(validate_observation(&zero, &[], &mut window, &mut pointer).is_err());
        let bad_monitor = EngineMonitorInfo {
            id: "m1".into(),
            bounds: bounds.clone(),
            scale_factor: f64::INFINITY,
            primary: true,
            work_area: None,
        };
        assert!(validate_observation(&bounds, &[bad_monitor], &mut window, &mut pointer).is_err());
    }

    #[test]
    fn observation_jpeg_decoder_accepts_msgpack_binary_and_legacy_arrays() {
        use serde::ser::{Serialize, Serializer};

        struct Binary<'a>(&'a [u8]);
        impl Serialize for Binary<'_> {
            fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.serialize_bytes(self.0)
            }
        }
        #[derive(Serialize)]
        struct BinaryEnvelope<'a> {
            image: Binary<'a>,
        }
        #[derive(Serialize)]
        struct ArrayEnvelope<'a> {
            image: &'a [u8],
        }
        #[derive(Deserialize, PartialEq, Debug)]
        struct DecodedEnvelope {
            #[serde(deserialize_with = "deserialize_image_bytes")]
            image: Vec<u8>,
        }
        let jpeg = [0xff, 0xd8, 0x11, 0xd9];
        let binary = rmp_serde::to_vec_named(&BinaryEnvelope { image: Binary(&jpeg) }).unwrap();
        let array = rmp_serde::to_vec_named(&ArrayEnvelope { image: &jpeg }).unwrap();
        assert_eq!(rmp_serde::from_slice::<DecodedEnvelope>(&binary).unwrap().image, jpeg);
        assert_eq!(rmp_serde::from_slice::<DecodedEnvelope>(&array).unwrap().image, jpeg);
    }

    #[test]
    fn jpeg_base64_encoding_matches_rfc4648_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn observation_request_uses_upstream_tuple_variant_shape() {
        #[derive(Serialize)]
        #[serde(rename_all = "snake_case")]
        enum ExpectedRequest { ReadSessionEvents { after: String }, Status, StatusCurrent, Shell, StopBound,
            Prompt { text: String }, PromptWithReport { text: String, nonce: Uuid },
            Observe(EngineCaptureRequest) }
        #[derive(Serialize)]
        struct ExpectedWire {
            protocol_version: u32,
            request: ExpectedRequest,
            #[serde(skip_serializing_if = "Option::is_none")]
            jpeg_bin_v1: Option<Uuid>,
        }
        let actual = rmp_serde::to_vec_named(&WireRequest {
            protocol_version: IPC_PROTOCOL_VERSION,
            request: EngineRequest::Observe(EngineCaptureRequest { monitor_id: Some("display-1".into()), max_size: Some((1600, 900)) }),
            jpeg_bin_v1: None,
        }).unwrap();
        let expected = rmp_serde::to_vec_named(&ExpectedWire {
            protocol_version: IPC_PROTOCOL_VERSION,
            request: ExpectedRequest::Observe(EngineCaptureRequest { monitor_id: Some("display-1".into()), max_size: Some((1600, 900)) }),
            jpeg_bin_v1: None,
        }).unwrap();
        assert_eq!(actual, expected);
    }

    #[test]
    fn runtime_settings_patch_rejects_unlisted_values_and_empty_updates() {
        assert!(validate_runtime_settings_patch(&RuntimeSettingsPatch {
            mode: Some("dry_run".into()), ..Default::default()
        }).is_ok());
        assert!(validate_runtime_settings_patch(&RuntimeSettingsPatch {
            mode: Some("shell".into()), ..Default::default()
        }).is_err());
        assert!(validate_runtime_settings_patch(&RuntimeSettingsPatch {
            locale: Some("fa".into()), ..Default::default()
        }).is_err());
        assert!(validate_runtime_settings_patch(&RuntimeSettingsPatch {
            hud_style: Some("arbitrary-html".into()), ..Default::default()
        }).is_err());
        assert!(validate_runtime_settings_patch(&RuntimeSettingsPatch::default()).is_err());
    }

    #[test]
    fn runtime_settings_patch_uses_exact_pinned_engine_field_names() {
        let patch = RuntimeSettingsPatch {
            mode: Some("step_confirm".into()),
            pacing: Some("calm".into()),
            motion_trail: Some(true),
            skin: None,
            locale: None,
            hud_anchor: Some("top-left".into()),
            hud_style: Some("pill".into()),
            muted: Some(false),
        };
        let encoded = rmp_serde::to_vec_named(&patch).unwrap();
        let decoded: serde_json::Value = rmp_serde::from_slice(&encoded).unwrap();
        assert_eq!(decoded["motion_trail"], true);
        assert_eq!(decoded["hud_anchor"], "top-left");
        assert_eq!(decoded["mode"], "step_confirm");
    }

    #[test]
    fn update_settings_request_keeps_upstream_enum_ordinal_and_payload() {
        #[derive(Serialize)]
        #[serde(rename_all = "snake_case")]
        enum Expected {
            ReadSessionEvents { after: String }, Status, StatusCurrent, Shell, StopBound,
            Prompt { text: String }, PromptWithReport { text: String, nonce: Uuid },
            Observe(EngineCaptureRequest), ObserveRoi, ObserveSince, Submit, SubmitCapabilities,
            SubmitWithOptions, Pause, Resume, Stop, ResetSession, UpdateSettings(RuntimeSettingsPatch),
        }
        let actual = rmp_serde::to_vec_named(&WireRequest {
            protocol_version: IPC_PROTOCOL_VERSION,
            request: EngineRequest::UpdateSettings(RuntimeSettingsPatch {
                mode: Some("dry_run".into()), ..Default::default()
            }),
            jpeg_bin_v1: None,
        }).unwrap();
        #[derive(Serialize)]
        struct ExpectedUpdateSettingsWire {
            protocol_version: u32,
            request: Expected,
            #[serde(skip_serializing_if = "Option::is_none")]
            jpeg_bin_v1: Option<Uuid>,
        }
        let expected = rmp_serde::to_vec_named(&ExpectedUpdateSettingsWire {
            protocol_version: IPC_PROTOCOL_VERSION,
            request: Expected::UpdateSettings(RuntimeSettingsPatch {
                mode: Some("dry_run".into()), ..Default::default()
            }),
            jpeg_bin_v1: None,
        }).unwrap();
        assert_eq!(actual, expected);
    }

    #[test]
    fn memory_entry_validation_matches_engine_size_and_empty_constraints() {
        assert!(memory_entry_is_valid("remember this"));
        assert!(!memory_entry_is_valid(""));
        assert!(!memory_entry_is_valid("  "));
        assert!(!memory_entry_is_valid(&"x".repeat(1_501)));
        assert!(!memory_entry_is_valid("bad\0entry"));
    }

    #[test]
    fn memory_request_payloads_match_pinned_variant_shape() {
        let actual = rmp_serde::to_vec_named(&WireRequest {
            protocol_version: IPC_PROTOCOL_VERSION,
            request: EngineRequest::MemoryAppend { profile: None, entry: "safe note".into() },
            jpeg_bin_v1: None,
        }).unwrap();
        let expected = rmp_serde::to_vec_named(&ExpectedWire {
            protocol_version: IPC_PROTOCOL_VERSION,
            request: ExpectedRequest::MemoryAppend { profile: None, entry: "safe note".into() },
            jpeg_bin_v1: None,
        }).unwrap();
        assert_eq!(actual, expected);
    }

    #[test]
    fn response_enum_ordinals_match_pinned_engine_v052() {
        let bytes = rmp_serde::to_vec_named(&ExpectedResponse::PromptReport {
            outcome: ExpectedOutcome::Completed,
            failure: None,
            text: Some("done".into()),
        }).unwrap();
        let response: EngineResponse = rmp_serde::from_slice(&bytes).unwrap();
        assert!(matches!(
            response,
            EngineResponse::PromptReport { outcome: CommandOutcome::Completed, .. }
        ));

        let accepted = rmp_serde::to_vec_named(&ExpectedResponse::Accepted).unwrap();
        assert!(matches!(
            rmp_serde::from_slice::<EngineResponse>(&accepted).unwrap(),
            EngineResponse::Accepted
        ));
    }
}
