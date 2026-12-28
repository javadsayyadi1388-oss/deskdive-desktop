//! Live event stream: `deskdive events --jsonl` as a long-lived child
//! (plan §6.4). Each stdout line is forwarded as an `engine-event` payload
//! `{ line }`; the end of the stream is `{ done: true, error? }`.
//!
//! Restart safety: every start/stop bumps a generation counter. A reader
//! thread from a superseded stream sees its generation is stale and emits
//! nothing — in particular no spurious `done` that would make the frontend
//! tear down the new stream. `stop` always kills and reaps the child, so
//! restarts never leak engine processes.

use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::Child;
use std::sync::{Arc, Mutex};

use super::runner::engine_command;
use super::types::EngineEventPayload;

/// Fixed argv for the event stream; never built from user input.
pub const EVENTS_ARGV: [&str; 2] = ["events", "--jsonl"];

/// A single event line longer than this is truncated with a marker instead
/// of being buffered without bound.
pub const MAX_EVENT_LINE: usize = 256 * 1024;
const LINE_TRUNCATION_MARKER: &str = " [line truncated]";
/// How much stderr tail to keep for the final `done` error message.
const STDERR_TAIL: usize = 8 * 1024;

pub type EmitFn = Arc<dyn Fn(EngineEventPayload) + Send + Sync>;

/// Read one line (without the trailing `\n`/`\r\n`), keeping at most `cap`
/// bytes. Returns `None` at clean EOF. Pure over any `BufRead`, for tests.
pub fn read_capped_line<R: BufRead>(
    reader: &mut R,
    cap: usize,
) -> std::io::Result<Option<String>> {
    let mut kept: Vec<u8> = Vec::new();
    let mut truncated = false;
    let mut saw_any = false;
    loop {
        let chunk = reader.fill_buf()?;
        if chunk.is_empty() {
            break; // EOF
        }
        saw_any = true;
        let (take, done) = match chunk.iter().position(|b| *b == b'\n') {
            Some(pos) => (pos + 1, true),
            None => (chunk.len(), false),
        };
        let content = &chunk[..take];
        if kept.len() < cap {
            let room = cap - kept.len();
            kept.extend_from_slice(&content[..room.min(content.len())]);
            if content.len() > room {
                truncated = true;
            }
        } else {
            truncated = true;
        }
        reader.consume(take);
        if done {
            break;
        }
    }
    if !saw_any {
        return Ok(None);
    }
    while matches!(kept.last(), Some(b'\n') | Some(b'\r')) {
        kept.pop();
    }
    let mut line = String::from_utf8_lossy(&kept).into_owned();
    if truncated {
        line.push_str(LINE_TRUNCATION_MARKER);
    }
    Ok(Some(line))
}

struct Inner {
    child: Option<Child>,
    generation: u64,
}

/// Owns at most one event-stream child at a time.
pub struct EventManager {
    inner: Mutex<Inner>,
}

impl Default for EventManager {
    fn default() -> Self {
        Self::new()
    }
}

impl EventManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner {
                child: None,
                generation: 0,
            }),
        }
    }

    fn is_current(&self, generation: u64) -> bool {
        self.inner.lock().unwrap().generation == generation
    }

    /// Start streaming. Any previous stream is stopped first (its reader
    /// thread is silenced via the generation counter). `emit` is called
    /// from the reader thread, once per line plus a final `done`. The
    /// manager lives in an `Arc` because the reader thread holds a clone.
    pub fn start_shared(
        self: &Arc<Self>,
        exe: &Path,
        argv: &[&str],
        emit: EmitFn,
    ) -> Result<(), String> {
        self.stop();

        let mut child = engine_command(exe, argv).spawn().map_err(|err| {
            format!(
                "ENGINE_SPAWN_FAILED: could not start {} {}: {err}",
                exe.display(),
                argv.join(" ")
            )
        })?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let generation = {
            let mut inner = self.inner.lock().unwrap();
            inner.generation += 1;
            inner.child = Some(child);
            inner.generation
        };

        let (stderr_tx, stderr_rx) = std::sync::mpsc::channel::<String>();
        if let Some(pipe) = stderr {
            std::thread::spawn(move || {
                let mut reader = pipe;
                let mut tail: Vec<u8> = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            tail.extend_from_slice(&buf[..n]);
                            if tail.len() > STDERR_TAIL {
                                let excess = tail.len() - STDERR_TAIL;
                                tail.drain(..excess);
                            }
                        }
                    }
                }
                let _ = stderr_tx.send(String::from_utf8_lossy(&tail).trim().to_string());
            });
        }

        let manager = Arc::clone(self);
        std::thread::spawn(move || {
            if let Some(pipe) = stdout {
                let mut reader = BufReader::new(pipe);
                loop {
                    match read_capped_line(&mut reader, MAX_EVENT_LINE) {
                        Ok(Some(line)) => {
                            if !manager.is_current(generation) {
                                return; // superseded; stay silent
                            }
                            if !line.trim().is_empty() {
                                emit(EngineEventPayload::line(line));
                            }
                        }
                        Ok(None) | Err(_) => break,
                    }
                }
            }

            if !manager.is_current(generation) {
                return; // stopped or restarted on purpose: no `done`
            }
            // Natural end: reap the child and report how it ended.
            let child = {
                let mut inner = manager.inner.lock().unwrap();
                if inner.generation == generation {
                    inner.child.take()
                } else {
                    None
                }
            };
            let status = child.and_then(|mut child| child.wait().ok());
            // Bounded wait: a grandchild holding stderr open must not
            // delay the final `done` event.
            let stderr_tail = stderr_rx
                .recv_timeout(std::time::Duration::from_millis(300))
                .unwrap_or_default();
            let error = match status {
                Some(status) if status.success() => None,
                Some(status) => {
                    let code = status
                        .code()
                        .map(|c| c.to_string())
                        .unwrap_or_else(|| "signal".to_string());
                    if stderr_tail.is_empty() {
                        Some(format!("event stream ended (exit code {code})"))
                    } else {
                        Some(format!(
                            "event stream ended (exit code {code}): {stderr_tail}"
                        ))
                    }
                }
                None => {
                    if stderr_tail.is_empty() {
                        Some("event stream closed".to_string())
                    } else {
                        Some(format!("event stream closed: {stderr_tail}"))
                    }
                }
            };
            if manager.is_current(generation) {
                emit(EngineEventPayload::done(error));
            }
        });
        Ok(())
    }

    /// Stop the stream: silence its reader, kill and reap the child.
    /// Safe to call when nothing is running.
    pub fn stop(&self) {
        let child = {
            let mut inner = self.inner.lock().unwrap();
            inner.generation += 1;
            inner.child.take()
        };
        if let Some(mut child) = child {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    pub fn is_running(&self) -> bool {
        let mut inner = self.inner.lock().unwrap();
        match inner.child.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
        }
    }
}

impl Drop for EventManager {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::time::{Duration, Instant};

    #[test]
    fn capped_line_reader_splits_and_strips_crlf() {
        let mut reader = Cursor::new(b"one\r\ntwo\nthree".to_vec());
        assert_eq!(read_capped_line(&mut reader, 1024).unwrap().unwrap(), "one");
        assert_eq!(read_capped_line(&mut reader, 1024).unwrap().unwrap(), "two");
        assert_eq!(
            read_capped_line(&mut reader, 1024).unwrap().unwrap(),
            "three"
        );
        assert!(read_capped_line(&mut reader, 1024).unwrap().is_none());
    }

    #[test]
    fn capped_line_reader_truncates_long_lines() {
        let mut data = vec![b'x'; 5000];
        data.push(b'\n');
        data.extend_from_slice(b"next\n");
        let mut reader = Cursor::new(data);
        let line = read_capped_line(&mut reader, 100).unwrap().unwrap();
        assert!(line.ends_with(LINE_TRUNCATION_MARKER));
        assert_eq!(line.len(), 100 + LINE_TRUNCATION_MARKER.len());
        assert_eq!(read_capped_line(&mut reader, 100).unwrap().unwrap(), "next");
    }

    #[cfg(unix)]
    fn collect() -> (EmitFn, Arc<Mutex<Vec<EngineEventPayload>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&events);
        let emit: EmitFn = Arc::new(move |payload| sink.lock().unwrap().push(payload));
        (emit, events)
    }

    #[cfg(unix)]
    fn wait_for<F: Fn(&[EngineEventPayload]) -> bool>(
        events: &Arc<Mutex<Vec<EngineEventPayload>>>,
        check: F,
    ) -> Vec<EngineEventPayload> {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            {
                let snapshot = events.lock().unwrap().clone();
                if check(&snapshot) {
                    return snapshot;
                }
            }
            assert!(Instant::now() < deadline, "timed out waiting for events");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[cfg(unix)]
    #[test]
    fn streams_lines_then_done_on_natural_exit() {
        let manager = Arc::new(EventManager::new());
        let (emit, events) = collect();
        manager
            .start_shared(
                Path::new("/bin/sh"),
                &["-c", "printf '{\"a\":1}\\n{\"b\":2}\\n'"],
                emit,
            )
            .unwrap();
        let got = wait_for(&events, |e| e.iter().any(|p| p.done == Some(true)));
        let lines: Vec<&str> = got
            .iter()
            .filter(|p| p.done.is_none())
            .map(|p| p.line.as_str())
            .collect();
        assert_eq!(lines, vec!["{\"a\":1}", "{\"b\":2}"]);
        let done = got.last().unwrap();
        assert_eq!(done.done, Some(true));
        assert_eq!(done.error, None);
        assert!(!manager.is_running());
    }

    #[cfg(unix)]
    #[test]
    fn nonzero_exit_reports_error_with_stderr() {
        let manager = Arc::new(EventManager::new());
        let (emit, events) = collect();
        manager
            .start_shared(
                Path::new("/bin/sh"),
                &["-c", "echo engine exploded >&2; exit 4"],
                emit,
            )
            .unwrap();
        let got = wait_for(&events, |e| e.iter().any(|p| p.done == Some(true)));
        let error = got.last().unwrap().error.clone().unwrap();
        assert!(error.contains("exit code 4"), "got: {error}");
        assert!(error.contains("engine exploded"), "got: {error}");
    }

    #[cfg(unix)]
    #[test]
    fn stop_kills_child_and_suppresses_done() {
        let manager = Arc::new(EventManager::new());
        let (emit, events) = collect();
        manager
            .start_shared(
                Path::new("/bin/sh"),
                &["-c", "echo '{\"ready\":true}'; sleep 30"],
                emit,
            )
            .unwrap();
        wait_for(&events, |e| !e.is_empty());
        assert!(manager.is_running());
        manager.stop();
        assert!(!manager.is_running());
        std::thread::sleep(Duration::from_millis(200));
        let got = events.lock().unwrap().clone();
        assert!(
            got.iter().all(|p| p.done.is_none()),
            "explicit stop must not emit done: {got:?}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn restart_replaces_stream_without_stale_done() {
        let manager = Arc::new(EventManager::new());
        let (emit, events) = collect();
        manager
            .start_shared(
                Path::new("/bin/sh"),
                &["-c", "echo first; sleep 30"],
                Arc::clone(&emit),
            )
            .unwrap();
        wait_for(&events, |e| e.iter().any(|p| p.line == "first"));

        manager
            .start_shared(Path::new("/bin/sh"), &["-c", "echo second"], emit)
            .unwrap();
        let got = wait_for(&events, |e| e.iter().any(|p| p.done == Some(true)));
        // Exactly one done, from the second stream, after "second".
        assert_eq!(got.iter().filter(|p| p.done == Some(true)).count(), 1);
        let second_at = got.iter().position(|p| p.line == "second").unwrap();
        let done_at = got.iter().position(|p| p.done == Some(true)).unwrap();
        assert!(second_at < done_at);
        assert!(!manager.is_running());
    }
}
