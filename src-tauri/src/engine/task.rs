//! One-shot Engine v0.6 task execution (`deskdive --json run|plan|guide -t <prompt>`).
//!
//! Engine v0.6.0-rc1 removed the daemon/IPC-v2 shell that Desktop used to
//! submit prompts without argv. The only prompt channel in the pinned CLI
//! is `-t/--task` (or the positional PROMPT), so the prompt necessarily
//! appears in the child process argument list while the task runs. The UI
//! states this plainly before submission; Desktop never logs the prompt,
//! never puts it in an error message, and caps its length. Modes are a
//! closed allowlist; no other user input reaches argv.

use std::path::Path;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::runner::run_argv;
use super::types::EngineRunResult;

/// Closed task-mode allowlist mirroring the v0.6 CLI subcommands.
pub const TASK_MODES: [&str; 3] = ["run", "plan", "guide"];

/// Prompt cap. The v0.5 IPC path allowed 256 KiB; an argv prompt must stay
/// far below OS command-line limits (Windows ~32 KiB), so cap at 8 KiB.
pub const MAX_PROMPT_BYTES: usize = 8 * 1024;

/// A task can span several model turns (engine default max 4, config
/// `model_timeout_secs` default 60), so allow up to 10 minutes. The user
/// can stop it sooner via `deskdive --json stop` (local IPC Stop).
pub const TASK_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineTaskResult {
    /// completed | planned | applied_unverified | cancelled | failed | stopped
    pub outcome: String,
    pub mode: String,
    pub topology: String,
    pub text: String,
    pub speech: String,
    pub turns_executed: u64,
    pub effects_count: u64,
    /// Disposition names only — raw effect payloads can contain typed text
    /// and are never forwarded to the frontend.
    pub dispositions: Vec<String>,
    pub duration_ms: u64,
}

pub fn validate_task(mode: &str, prompt: &str) -> Result<String, String> {
    if !TASK_MODES.contains(&mode) {
        return Err(format!("ENGINE_BAD_MODE: unsupported task mode: {mode}"));
    }
    let clean = prompt.trim();
    if clean.is_empty() {
        return Err("ENGINE_EMPTY_TASK: enter a task before sending it.".to_string());
    }
    if clean.len() > MAX_PROMPT_BYTES {
        return Err(format!(
            "ENGINE_TASK_TOO_LONG: task text exceeds {} KiB (Engine v0.6 takes the prompt as a CLI argument).",
            MAX_PROMPT_BYTES / 1024
        ));
    }
    if clean.contains('\0') {
        return Err("ENGINE_INVALID_TASK: task text contains a NUL byte.".to_string());
    }
    Ok(clean.to_string())
}

fn disposition_name(value: &Value) -> Option<String> {
    match value {
        Value::String(name) => Some(name.clone()),
        Value::Object(map) if map.len() == 1 => map.keys().next().cloned(),
        _ => None,
    }
}

/// Parse the v0.6 `RunReport` JSON (crates/deskdive/src/runtime.rs).
/// Strict about the fields Desktop displays; unknown extra fields are
/// ignored, missing/mistyped required fields are an error, never a
/// fabricated success.
pub fn parse_task_report(
    mode: &str,
    stdout: &str,
    duration_ms: u64,
) -> Result<EngineTaskResult, String> {
    let report: Value = serde_json::from_str(stdout.trim()).map_err(|err| {
        format!("ENGINE_BAD_REPORT: Engine task output was not the expected JSON report: {err}")
    })?;
    let obj = report.as_object().ok_or_else(|| {
        "ENGINE_BAD_REPORT: Engine task report was not a JSON object.".to_string()
    })?;
    let text = obj
        .get("text")
        .and_then(Value::as_str)
        .ok_or_else(|| "ENGINE_BAD_REPORT: Engine task report has no text field.".to_string())?
        .to_string();
    let speech = obj
        .get("speech")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let topology = obj
        .get("topology")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let turns_executed = obj
        .get("turns_executed")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let effects = obj
        .get("effects")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let dispositions: Vec<String> = effects
        .iter()
        .filter_map(|effect| effect.get("disposition").and_then(disposition_name))
        .collect();

    let outcome = if mode == "plan" || mode == "guide" {
        "planned"
    } else if dispositions.iter().any(|d| d == "cancelled") {
        "cancelled"
    } else if dispositions.iter().any(|d| d == "interrupted") {
        "stopped"
    } else if dispositions
        .iter()
        .any(|d| d == "blocked" || d == "rejected")
    {
        "failed"
    } else if dispositions.iter().any(|d| d == "applied_unverified") {
        "applied_unverified"
    } else {
        "completed"
    };

    Ok(EngineTaskResult {
        outcome: outcome.to_string(),
        mode: mode.to_string(),
        topology,
        text,
        speech,
        turns_executed,
        effects_count: effects.len() as u64,
        dispositions,
        duration_ms,
    })
}

pub fn run_task(exe: &Path, mode: &str, prompt: &str) -> Result<EngineTaskResult, String> {
    let clean = validate_task(mode, prompt)?;
    let argv = ["--json", mode, "-t", clean.as_str()];
    let result: EngineRunResult = run_argv(exe, &format!("task:{mode}"), &argv, TASK_TIMEOUT);
    if result.timed_out {
        return Err(
            "ENGINE_TIMEOUT: the Engine task did not finish within 600s and was stopped."
                .to_string(),
        );
    }
    if !result.ok {
        // stderr is engine-controlled; the frontend redacts before display.
        // The prompt is never echoed here.
        let detail = if result.stderr.trim().is_empty() {
            result.stdout.trim().to_string()
        } else {
            result.stderr.trim().to_string()
        };
        return Err(format!(
            "ENGINE_TASK_FAILED: {}",
            detail.chars().take(1800).collect::<String>()
        ));
    }
    parse_task_report(mode, &result.stdout, result.duration_ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_are_a_closed_allowlist() {
        for mode in TASK_MODES {
            assert!(validate_task(mode, "open notepad").is_ok());
        }
        for mode in ["", "agent", "mcp", "RUN", "run --dev", "../run"] {
            assert!(
                validate_task(mode, "x").is_err(),
                "{mode:?} must be rejected"
            );
        }
    }

    #[test]
    fn prompt_validation_caps_length_and_nul() {
        assert!(validate_task("run", "   ").is_err());
        assert!(validate_task("run", &"a".repeat(MAX_PROMPT_BYTES + 1)).is_err());
        assert!(validate_task("run", "a\0b").is_err());
        assert_eq!(validate_task("run", "  hi  ").unwrap(), "hi");
    }

    #[test]
    fn parses_v06_run_report_and_maps_outcomes() {
        let report = r#"{"version":1,"mode":"run","topology":"brain_only","locale":null,
          "native_wayland":false,"hud":{},"text":"Done.","speech":"","reasoning":"",
          "effects":[{"effect_id":1,"disposition":"applied","kind":"click"}],
          "usage":{},"turns_executed":2}"#;
        let parsed = parse_task_report("run", report, 42).unwrap();
        assert_eq!(parsed.outcome, "completed");
        assert_eq!(parsed.text, "Done.");
        assert_eq!(parsed.turns_executed, 2);
        assert_eq!(parsed.effects_count, 1);
        assert_eq!(parsed.dispositions, vec!["applied".to_string()]);

        let unverified = report.replace(
            "\"applied\"",
            "{\"applied_unverified\":{\"reason\":\"no frame\"}}",
        );
        assert_eq!(
            parse_task_report("run", &unverified, 1).unwrap().outcome,
            "applied_unverified"
        );
        let blocked = report.replace("\"applied\"", "{\"blocked\":{\"reason\":\"boundary\"}}");
        assert_eq!(
            parse_task_report("run", &blocked, 1).unwrap().outcome,
            "failed"
        );
        assert_eq!(
            parse_task_report("plan", report, 1).unwrap().outcome,
            "planned"
        );
        assert_eq!(
            parse_task_report("guide", report, 1).unwrap().outcome,
            "planned"
        );
    }

    #[test]
    fn malformed_report_is_an_error_not_fake_success() {
        assert!(parse_task_report("run", "not json", 1).is_err());
        assert!(parse_task_report("run", "{}", 1).is_err());
        assert!(parse_task_report("run", "[1,2]", 1).is_err());
    }
}
