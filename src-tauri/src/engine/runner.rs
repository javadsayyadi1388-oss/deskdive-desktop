//! Allowlisted engine command execution (plan §6.3).
//!
//! Rules enforced here, with no exceptions:
//! - only the fixed kind → argv map below can run; user input never becomes
//!   an argument,
//! - `std::process::Command` with separated argv — never a shell,
//! - per-command timeout; on expiry the child is killed and reaped,
//! - stdout/stderr are each capped at 1 MiB with an explicit truncation
//!   marker, while the pipes keep draining so the child never blocks.

use std::io::{Read, Write};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use zeroize::Zeroizing;

use super::types::EngineRunResult;

/// Per-stream output cap: 1 MiB.
pub const OUTPUT_CAP: usize = 1024 * 1024;
pub const TRUNCATION_MARKER: &str = "\n[output truncated at 1 MiB]";

/// The complete allowlist. Anything not listed here cannot run.
pub fn argv_for_kind(kind: &str) -> Option<&'static [&'static str]> {
    match kind {
        "probe" => Some(&["--version"]),
        "help" => Some(&["--help"]),
        "doctor" => Some(&["doctor", "--json"]),
        "doctor_auth" => Some(&["doctor", "--json", "--auth"]),
        "self_check" => Some(&["self-check"]),
        _ => None,
    }
}

/// Timeout per kind: 15 s, except the heavier self-check at 30 s.
pub fn timeout_for_kind(kind: &str) -> Duration {
    match kind {
        "self_check" => Duration::from_secs(30),
        _ => Duration::from_secs(15),
    }
}

/// Truncate raw output to the cap and decode lossily. Pure, for tests.
pub fn truncate_output(bytes: &[u8], cap: usize) -> String {
    if bytes.len() <= cap {
        return String::from_utf8_lossy(bytes).into_owned();
    }
    // Back off to a char boundary so the cut never splits a UTF-8 sequence
    // into replacement chars (lossy decoding would handle it, but cleanly
    // is better).
    let mut end = cap;
    while end > 0 && std::str::from_utf8(&bytes[..end]).is_err() {
        end -= 1;
        if cap - end > 4 {
            break;
        }
    }
    let mut out = String::from_utf8_lossy(&bytes[..end]).into_owned();
    out.push_str(TRUNCATION_MARKER);
    out
}

/// Read a stream to EOF keeping at most `cap` bytes; excess is drained and
/// discarded so the writer never blocks on a full pipe. Returns the kept
/// bytes and whether anything was dropped. (Production draining uses
/// [`spawn_pipe_reader`]; this synchronous form backs the unit tests.)
#[cfg(test)]
fn read_capped<R: Read>(mut reader: R, cap: usize) -> (Vec<u8>, bool) {
    let mut kept: Vec<u8> = Vec::new();
    let mut truncated = false;
    let mut buf = [0u8; 8192];
    loop {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if kept.len() < cap {
                    let take = (cap - kept.len()).min(n);
                    kept.extend_from_slice(&buf[..take]);
                    if take < n {
                        truncated = true;
                    }
                } else {
                    truncated = true;
                }
            }
            Err(_) => break,
        }
    }
    (kept, truncated)
}

fn capped_to_string((bytes, truncated): (Vec<u8>, bool)) -> String {
    if truncated {
        let mut out = String::from_utf8_lossy(&bytes).into_owned();
        out.push_str(TRUNCATION_MARKER);
        out
    } else {
        String::from_utf8_lossy(&bytes).into_owned()
    }
}

/// A pipe being drained on a background thread into a shared capped buffer.
/// The buffer is shared (rather than returned by join) because a grandchild
/// process can inherit the pipe and keep it open long after the engine
/// itself exits or is killed; the caller snapshots whatever arrived after a
/// short grace period instead of blocking on join.
struct PipeReader {
    buffer: Arc<Mutex<(Vec<u8>, bool)>>,
    done: Arc<AtomicBool>,
}

fn spawn_pipe_reader<R: Read + Send + 'static>(mut pipe: R) -> PipeReader {
    let buffer = Arc::new(Mutex::new((Vec::new(), false)));
    let done = Arc::new(AtomicBool::new(false));
    let thread_buffer = Arc::clone(&buffer);
    let thread_done = Arc::clone(&done);
    std::thread::spawn(move || {
        let mut chunk = [0u8; 8192];
        loop {
            match pipe.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let mut guard = thread_buffer.lock().unwrap();
                    let (kept, truncated) = &mut *guard;
                    if kept.len() < OUTPUT_CAP {
                        let take = (OUTPUT_CAP - kept.len()).min(n);
                        kept.extend_from_slice(&chunk[..take]);
                        if take < n {
                            *truncated = true;
                        }
                    } else {
                        *truncated = true;
                    }
                }
            }
        }
        thread_done.store(true, Ordering::SeqCst);
    });
    PipeReader { buffer, done }
}

impl PipeReader {
    /// Wait up to `grace` for EOF, then return whatever was collected.
    fn collect(self, grace: Duration) -> String {
        let deadline = Instant::now() + grace;
        while !self.done.load(Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        let snapshot = self.buffer.lock().unwrap().clone();
        capped_to_string(snapshot)
    }
}

/// Build a `Command` for the engine with separated argv, no shell, no
/// inherited stdin, and (on Windows) no console window flash.
pub fn engine_command(exe: &Path, argv: &[&str]) -> Command {
    let mut cmd = Command::new(exe);
    cmd.args(argv)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Run one already-validated argv against the engine and collect the result
/// in the IPC shape. The kind is only the label echoed back to the frontend.
pub fn run_argv(exe: &Path, kind: &str, argv: &[&str], timeout: Duration) -> EngineRunResult {
    run_argv_inner(exe, kind, argv, None, timeout)
}

/// Run a fixed/validated command with a one-shot stdin payload. This exists
/// for Engine operations such as credential set --stdin; sensitive material
/// is written to the child's pipe and is never placed in argv or environment.
pub fn run_argv_with_stdin(
    exe: &Path,
    kind: &str,
    argv: &[&str],
    stdin_payload: &[u8],
    timeout: Duration,
) -> EngineRunResult {
    run_argv_inner(exe, kind, argv, Some(stdin_payload), timeout)
}

fn run_argv_inner(
    exe: &Path,
    kind: &str,
    argv: &[&str],
    stdin_payload: Option<&[u8]>,
    timeout: Duration,
) -> EngineRunResult {
    let started = Instant::now();
    let mut command = engine_command(exe, argv);
    if stdin_payload.is_some() {
        command.stdin(Stdio::piped());
    }
    let mut child: Child = match command.spawn() {
        Ok(child) => child,
        Err(err) => {
            return EngineRunResult {
                kind: kind.to_string(),
                ok: false,
                code: None,
                stdout: String::new(),
                stderr: format!(
                    "ENGINE_SPAWN_FAILED: could not start {}: {err}",
                    exe.display()
                ),
                duration_ms: started.elapsed().as_millis() as u64,
                timed_out: false,
            };
        }
    };

    let stdin_writer = stdin_payload.and_then(|payload| {
        child.stdin.take().map(|mut stdin| {
            // The thread needs its own owned copy because it outlives this
            // stack frame. Zeroize that copy when the writer exits so the
            // sensitive stdin payload is not left in a normal Vec allocation.
            let bytes = Zeroizing::new(payload.to_vec());
            std::thread::spawn(move || {
                let result = stdin.write_all(bytes.as_slice());
                drop(stdin);
                result
            })
        })
    });
    let stdout_reader = child.stdout.take().map(spawn_pipe_reader);
    let stderr_reader = child.stderr.take().map(spawn_pipe_reader);

    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if started.elapsed() >= timeout {
                    timed_out = true;
                    let _ = child.kill();
                    break child.wait().ok();
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(_) => break None,
        }
    };

    // If the process exits or is killed, its stdin reader closes the pipe and
    // the writer thread returns. Never surface the secret or writer error.
    if let Some(writer) = stdin_writer {
        let _ = writer.join();
    }

    let grace = Duration::from_millis(300);
    let stdout = stdout_reader.map(|reader| reader.collect(grace)).unwrap_or_default();
    let stderr = stderr_reader.map(|reader| reader.collect(grace)).unwrap_or_default();

    let code = if timed_out {
        None
    } else {
        status.and_then(|status| status.code())
    };
    let stderr = if timed_out {
        let note = format!(
            "ENGINE_TIMEOUT: deskdive {} did not finish within {}s and was stopped.",
            argv.join(" "),
            timeout.as_secs()
        );
        if stderr.is_empty() { note } else { format!("{stderr}\n{note}") }
    } else {
        stderr
    };

    EngineRunResult {
        kind: kind.to_string(),
        ok: !timed_out && code == Some(0),
        code,
        stdout,
        stderr,
        duration_ms: started.elapsed().as_millis() as u64,
        timed_out,
    }
}

/// Validate `kind` against the allowlist and run it. Unknown kinds return a
/// failure result (never an argv) so the frontend shows a plain error.
pub fn run_kind(exe: &Path, kind: &str) -> EngineRunResult {
    match argv_for_kind(kind) {
        Some(argv) => {
            let mut result = run_argv(exe, kind, argv, timeout_for_kind(kind));
            if kind == "probe" {
                annotate_probe(&mut result, exe);
            }
            result
        }
        None => EngineRunResult::failure(
            kind,
            format!("ENGINE_BAD_KIND: unsupported engine command kind: {kind}"),
        ),
    }
}

/// The frontend extracts the engine path from probe output with
/// /DeskDive at ([^\r\n]+)/ — report the path that actually ran.
pub fn annotate_probe(result: &mut EngineRunResult, exe: &Path) {
    if !result.stderr.is_empty() && !result.stderr.ends_with('\n') {
        result.stderr.push('\n');
    }
    result
        .stderr
        .push_str(&format!("DeskDive at {}", exe.display()));
}

/// Counting semaphore limiting concurrent heavy engine runs so a burst of
/// UI actions cannot pile up engine processes (plan §6.3). Blocking acquire
/// is only ever called from `spawn_blocking` worker threads.
pub struct Semaphore {
    permits: Mutex<usize>,
    released: Condvar,
}

pub struct SemaphoreGuard<'a> {
    semaphore: &'a Semaphore,
}

impl Semaphore {
    pub fn new(permits: usize) -> Self {
        Self {
            permits: Mutex::new(permits),
            released: Condvar::new(),
        }
    }

    pub fn acquire(&self) -> SemaphoreGuard<'_> {
        let mut permits = self.permits.lock().unwrap();
        while *permits == 0 {
            permits = self.released.wait(permits).unwrap();
        }
        *permits -= 1;
        SemaphoreGuard { semaphore: self }
    }
}

impl Drop for SemaphoreGuard<'_> {
    fn drop(&mut self) {
        let mut permits = self.semaphore.permits.lock().unwrap();
        *permits += 1;
        self.semaphore.released.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlist_maps_exactly_the_five_kinds() {
        assert_eq!(argv_for_kind("probe"), Some(&["--version"][..]));
        assert_eq!(argv_for_kind("help"), Some(&["--help"][..]));
        assert_eq!(argv_for_kind("doctor"), Some(&["doctor", "--json"][..]));
        assert_eq!(
            argv_for_kind("doctor_auth"),
            Some(&["doctor", "--json", "--auth"][..])
        );
        assert_eq!(argv_for_kind("self_check"), Some(&["self-check"][..]));
    }

    #[test]
    fn allowlist_rejects_everything_else() {
        for kind in [
            "",
            "doctor --json",
            "connect",
            "events",
            "self-check",
            "PROBE",
            "probe; rm -rf /",
            "../probe",
        ] {
            assert_eq!(argv_for_kind(kind), None, "kind {kind:?} must not run");
        }
    }

    #[test]
    fn timeouts_are_15s_and_30s_for_self_check() {
        assert_eq!(timeout_for_kind("probe"), Duration::from_secs(15));
        assert_eq!(timeout_for_kind("doctor_auth"), Duration::from_secs(15));
        assert_eq!(timeout_for_kind("self_check"), Duration::from_secs(30));
    }

    #[test]
    fn truncation_caps_and_marks() {
        let small = b"hello";
        assert_eq!(truncate_output(small, OUTPUT_CAP), "hello");

        let big = vec![b'a'; OUTPUT_CAP + 5000];
        let out = truncate_output(&big, OUTPUT_CAP);
        assert!(out.ends_with(TRUNCATION_MARKER));
        assert_eq!(out.len(), OUTPUT_CAP + TRUNCATION_MARKER.len());

        // Exactly at the cap: no marker.
        let exact = vec![b'b'; OUTPUT_CAP];
        assert!(!truncate_output(&exact, OUTPUT_CAP).contains("truncated"));
    }

    #[test]
    fn read_capped_drains_past_the_cap() {
        let data = vec![b'x'; 100_000];
        let (kept, truncated) = read_capped(&data[..], 1024);
        assert_eq!(kept.len(), 1024);
        assert!(truncated);

        let (kept, truncated) = read_capped(&b"short"[..], 1024);
        assert_eq!(kept, b"short");
        assert!(!truncated);
    }

    #[test]
    fn probe_annotation_reports_the_path_that_ran() {
        let mut result = EngineRunResult::failure("probe", "");
        result.stderr.clear();
        annotate_probe(&mut result, Path::new("/opt/deskdive"));
        assert_eq!(result.stderr, "DeskDive at /opt/deskdive");
    }

    #[test]
    fn bad_kind_never_spawns() {
        let result = run_kind(Path::new("/nonexistent/deskdive"), "rm -rf /");
        assert!(!result.ok);
        assert_eq!(result.code, None);
        assert!(result.stderr.contains("ENGINE_BAD_KIND"));
    }

    #[cfg(unix)]
    #[test]
    fn run_argv_captures_output_code_and_timeout() {
        // /bin/sh stands in for the engine binary in this unit test only;
        // production argv always comes from the allowlist above.
        let ok = run_argv(
            Path::new("/bin/sh"),
            "probe",
            &["-c", "echo deskdive 0.5.2; echo warn >&2"],
            Duration::from_secs(5),
        );
        assert!(ok.ok);
        assert_eq!(ok.code, Some(0));
        assert!(ok.stdout.contains("deskdive 0.5.2"));
        assert!(ok.stderr.contains("warn"));
        assert!(!ok.timed_out);

        let fail = run_argv(
            Path::new("/bin/sh"),
            "doctor",
            &["-c", "exit 3"],
            Duration::from_secs(5),
        );
        assert!(!fail.ok);
        assert_eq!(fail.code, Some(3));

        let slow = run_argv(
            Path::new("/bin/sh"),
            "self_check",
            &["-c", "sleep 5"],
            Duration::from_millis(200),
        );
        assert!(slow.timed_out);
        assert!(!slow.ok);
        assert_eq!(slow.code, None);
        assert!(slow.stderr.contains("ENGINE_TIMEOUT"));
        assert!(slow.duration_ms < 3000, "child must be killed promptly");

        let secret = b"stdin-secret-regression";
        let stdin_result = run_argv_with_stdin(
            Path::new("/bin/sh"),
            "credential_set",
            &["-c", "cat"],
            secret,
            Duration::from_secs(5),
        );
        assert!(stdin_result.ok);
        assert_eq!(stdin_result.stdout, "stdin-secret-regression");
        assert!(!stdin_result.stderr.contains("stdin-secret-regression"));
    }

    #[test]
    fn semaphore_limits_concurrency() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;

        let semaphore = Arc::new(Semaphore::new(2));
        let running = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let mut handles = Vec::new();
        for _ in 0..6 {
            let semaphore = Arc::clone(&semaphore);
            let running = Arc::clone(&running);
            let peak = Arc::clone(&peak);
            handles.push(std::thread::spawn(move || {
                let _guard = semaphore.acquire();
                let now = running.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(now, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(30));
                running.fetch_sub(1, Ordering::SeqCst);
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
        assert!(peak.load(Ordering::SeqCst) <= 2);
    }
}
