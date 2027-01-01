//! One-shot Engine v0.6 recording (`deskdive --json record -o <path>
//! --duration-secs <n> --fps <n>`), replacing the removed v0.5.2
//! `record start|status|stop` lifecycle. Recording needs system `ffmpeg`
//! on PATH (the Engine reports that itself); Desktop only validates the
//! closed numeric inputs and chooses the output path — the frontend can
//! never supply a filesystem path or arbitrary argv.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use super::runner::run_argv;

pub const MIN_DURATION_SECS: u64 = 1;
pub const MAX_DURATION_SECS: u64 = 60;
pub const MIN_FPS: u32 = 1;
pub const MAX_FPS: u32 = 30;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineRecordResult {
    pub output_path: String,
    pub frames_written: u64,
    pub file_bytes: u64,
    pub duration_ms: u64,
}

pub fn validate_record(duration_secs: u64, fps: u32) -> Result<(), String> {
    if !(MIN_DURATION_SECS..=MAX_DURATION_SECS).contains(&duration_secs) {
        return Err(format!(
            "ENGINE_BAD_RECORD: duration must be {MIN_DURATION_SECS}–{MAX_DURATION_SECS} seconds."
        ));
    }
    if !(MIN_FPS..=MAX_FPS).contains(&fps) {
        return Err(format!(
            "ENGINE_BAD_RECORD: fps must be {MIN_FPS}–{MAX_FPS}."
        ));
    }
    Ok(())
}

/// Timestamped output file inside a directory chosen by the native side
/// (the user's Videos folder when available, else Downloads, else temp).
pub fn record_output_path(dir: &Path) -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    dir.join(format!("deskdive-recording-{stamp}.mp4"))
}

/// Parse the v0.6 `RecordResult` JSON
/// (crates/deskdive-adapters/src/recorder.rs). Strict: a missing output
/// path or frame count is an error, never a fabricated recording.
pub fn parse_record_result(stdout: &str, duration_ms: u64) -> Result<EngineRecordResult, String> {
    let value: Value = serde_json::from_str(stdout.trim()).map_err(|err| {
        format!("ENGINE_BAD_RECORD_REPORT: Engine record output was not JSON: {err}")
    })?;
    let obj = value.as_object().ok_or_else(|| {
        "ENGINE_BAD_RECORD_REPORT: Engine record report was not a JSON object.".to_string()
    })?;
    let output_path = obj
        .get("output_path")
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty())
        .ok_or_else(|| {
            "ENGINE_BAD_RECORD_REPORT: Engine record report has no output_path.".to_string()
        })?
        .to_string();
    let frames_written = obj
        .get("frames_written")
        .and_then(Value::as_u64)
        .ok_or_else(|| {
            "ENGINE_BAD_RECORD_REPORT: Engine record report has no frames_written.".to_string()
        })?;
    let file_bytes = obj.get("file_bytes").and_then(Value::as_u64).unwrap_or(0);
    Ok(EngineRecordResult {
        output_path,
        frames_written,
        file_bytes,
        duration_ms,
    })
}

pub fn run_record(
    exe: &Path,
    output_dir: &Path,
    duration_secs: u64,
    fps: u32,
) -> Result<EngineRecordResult, String> {
    validate_record(duration_secs, fps)?;
    let output = record_output_path(output_dir);
    let output_arg = output.to_string_lossy().into_owned();
    let duration_arg = duration_secs.to_string();
    let fps_arg = fps.to_string();
    let argv = [
        "--json",
        "record",
        "-o",
        output_arg.as_str(),
        "--duration-secs",
        duration_arg.as_str(),
        "--fps",
        fps_arg.as_str(),
    ];
    // Recording itself takes duration_secs; allow ffmpeg startup/finalize
    // headroom on top.
    let timeout = Duration::from_secs(duration_secs + 60);
    let result = run_argv(exe, "record", &argv, timeout);
    if result.timed_out {
        return Err("ENGINE_TIMEOUT: recording did not finish in time and was stopped.".into());
    }
    if !result.ok {
        let detail = if result.stderr.trim().is_empty() {
            result.stdout.trim().to_string()
        } else {
            result.stderr.trim().to_string()
        };
        return Err(format!(
            "ENGINE_RECORD_FAILED: {}",
            detail.chars().take(1200).collect::<String>()
        ));
    }
    parse_record_result(&result.stdout, result.duration_ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn record_inputs_are_bounded() {
        assert!(validate_record(3, 15).is_ok());
        assert!(validate_record(0, 15).is_err());
        assert!(validate_record(61, 15).is_err());
        assert!(validate_record(3, 0).is_err());
        assert!(validate_record(3, 31).is_err());
    }

    #[test]
    fn parses_v06_record_result() {
        let parsed = parse_record_result(
            r#"{"output_path":"C:\\Users\\x\\Videos\\deskdive-recording-1.mp4","frames_written":45,"file_bytes":123456,"ffmpeg_path":"ffmpeg"}"#,
            3000,
        )
        .unwrap();
        assert_eq!(parsed.frames_written, 45);
        assert_eq!(parsed.file_bytes, 123456);
        assert!(parsed.output_path.ends_with(".mp4"));
    }

    #[test]
    fn malformed_record_report_is_an_error() {
        assert!(parse_record_result("ok", 1).is_err());
        assert!(parse_record_result("{}", 1).is_err());
        assert!(parse_record_result(r#"{"output_path":""}"#, 1).is_err());
    }

    #[test]
    fn output_path_is_timestamped_mp4_in_given_dir() {
        let path = record_output_path(Path::new("/tmp/videos"));
        assert!(path.starts_with("/tmp/videos"));
        assert!(path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("deskdive-recording-"));
        assert_eq!(path.extension().unwrap(), "mp4");
    }
}
