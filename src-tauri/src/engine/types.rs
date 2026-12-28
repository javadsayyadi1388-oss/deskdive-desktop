//! IPC contract types. These mirror `src/engine/types.ts` exactly:
//! `EngineRunResult { kind, ok, code, stdout, stderr, durationMs, timedOut }`
//! and the `engine-event` payload `{ line, done?, error? }`.

use serde::Serialize;

/// Result of one allowlisted engine invocation. Serialized camelCase so the
/// frontend receives `durationMs` / `timedOut` as declared in `types.ts`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineRunResult {
    /// Command kind echoed back (`probe`, `doctor`, `connect:<host>`, ...).
    pub kind: String,
    /// True only when the process exited with code 0 and did not time out.
    pub ok: bool,
    /// Exit code, or `None` when the process never ran / was killed.
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
    pub timed_out: bool,
}

impl EngineRunResult {
    /// A result for a command that never spawned (engine not found, bad
    /// kind/host, spawn failure). `code: None` is what the frontend uses,
    /// together with `ENGINE_NOT_FOUND` in stderr, to show "not found".
    pub fn failure(kind: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            kind: kind.into(),
            ok: false,
            code: None,
            stdout: String::new(),
            stderr: message.into(),
            duration_ms: 0,
            timed_out: false,
        }
    }
}

/// Payload of the `engine-event` Tauri event: one `{ line }` per stdout line
/// of `deskdive events --jsonl`, then a final `{ line: "", done: true,
/// error? }` when the stream ends.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineEventPayload {
    pub line: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub done: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl EngineEventPayload {
    pub fn line(line: String) -> Self {
        Self {
            line,
            done: None,
            error: None,
        }
    }

    pub fn done(error: Option<String>) -> Self {
        Self {
            line: String::new(),
            done: Some(true),
            error,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn run_result_serializes_camel_case() {
        let result = EngineRunResult {
            kind: "doctor".into(),
            ok: true,
            code: Some(0),
            stdout: "{}".into(),
            stderr: String::new(),
            duration_ms: 42,
            timed_out: false,
        };
        let json = serde_json::to_value(&result).unwrap();
        assert_eq!(json["kind"], "doctor");
        assert_eq!(json["ok"], true);
        assert_eq!(json["code"], 0);
        assert_eq!(json["durationMs"], 42);
        assert_eq!(json["timedOut"], false);
        assert!(json.get("duration_ms").is_none());
    }

    #[test]
    fn failure_has_null_code() {
        let json = serde_json::to_value(EngineRunResult::failure("probe", "ENGINE_NOT_FOUND: x"))
            .unwrap();
        assert_eq!(json["code"], serde_json::Value::Null);
        assert_eq!(json["ok"], false);
    }

    #[test]
    fn event_payload_shapes() {
        let line = serde_json::to_value(EngineEventPayload::line("{\"a\":1}".into())).unwrap();
        assert_eq!(line["line"], "{\"a\":1}");
        assert!(line.get("done").is_none());

        let done = serde_json::to_value(EngineEventPayload::done(Some("boom".into()))).unwrap();
        assert_eq!(done["done"], true);
        assert_eq!(done["error"], "boom");
        assert_eq!(done["line"], "");
    }
}
