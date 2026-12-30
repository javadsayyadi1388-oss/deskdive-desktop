//! Cursor-based, bounded Engine v0.5.2 session-event reader.
//!
//! The pinned Engine exposes `events --jsonl --after N` as a
//! one-shot batch, not a long-lived stream. This manager polls bounded batches,
//! advances only from validated decimal-string sequence values, deduplicates
//! reconnects, and never starts a second child while one batch is running.

use std::{
    io::BufRead,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};

use super::{runner::run_argv, types::EngineEventPayload};
use uuid::Uuid;

const SESSION_FACT_VARIANTS: &[&str] = &[
    "turn_opened",
    "observation_published",
    "view_delivered",
    "action_proposed",
    "policy_evaluated",
    "review_settled",
    "actuation_settled",
    "verification_settled",
    "input_state_changed",
    "intervention",
    "session_resumed",
    "authority_revoked",
    "exchange_bound",
    "turn_closed",
    "gap",
];

struct ValidatedSessionEvent {
    instance_id: String,
    sequence: u64,
    gap_first_missing: Option<u64>,
    gap_last_missing: Option<u64>,
}

/// Engine v0.5.2 serializes u64 counters as decimal strings in JSON.
fn decimal_counter(value: Option<&serde_json::Value>) -> Option<u64> {
    let text = value?.as_str()?;
    if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse::<u64>().ok()
}

/// Validate the complete Schema 1 SessionEvent envelope before it enters the UI.
fn validate_session_event(value: &serde_json::Value) -> Result<ValidatedSessionEvent, String> {
    let stamp = value.get("stamp").and_then(serde_json::Value::as_object)
        .ok_or_else(|| "DeskDive event is missing its stamp object.".to_string())?;
    if stamp.get("schema").and_then(serde_json::Value::as_u64) != Some(1) {
        return Err("DeskDive returned an unsupported session-event schema (expected 1).".into());
    }
    let instance_id = stamp.get("instance_id").and_then(serde_json::Value::as_str)
        .filter(|value| Uuid::parse_str(value).is_ok())
        .ok_or_else(|| "DeskDive event is missing a valid instance UUID.".to_string())?
        .to_string();
    let sequence = decimal_counter(stamp.get("sequence"))
        .filter(|sequence| *sequence > 0)
        .ok_or_else(|| "DeskDive event is missing a valid positive decimal-string sequence.".to_string())?;
    decimal_counter(stamp.get("mono_us"))
        .ok_or_else(|| "DeskDive event is missing a valid decimal-string monotonic timestamp.".to_string())?;

    let session_id = value.get("session_id").and_then(serde_json::Value::as_str)
        .filter(|session| !session.trim().is_empty() && session.len() <= 256 && !session.contains('\0'))
        .ok_or_else(|| "DeskDive event is missing a valid session_id.".to_string())?;

    let fact = value.get("fact").and_then(serde_json::Value::as_object)
        .ok_or_else(|| "DeskDive event is missing its fact object.".to_string())?;
    if fact.len() != 1 {
        return Err("DeskDive event must contain exactly one SessionFact variant.".into());
    }
    let (kind, payload) = fact.iter().next().expect("fact length checked");
    if !SESSION_FACT_VARIANTS.contains(&kind.as_str()) || payload.is_null() {
        return Err("DeskDive event contains an unknown or empty SessionFact variant.".into());
    }

    let (gap_first_missing, gap_last_missing) = if kind == "gap" {
        let gap = payload.as_object()
            .ok_or_else(|| "DeskDive gap event is malformed.".to_string())?;
        let first = decimal_counter(gap.get("first_missing"))
            .ok_or_else(|| "DeskDive gap is missing first_missing.".to_string())?;
        let last = decimal_counter(gap.get("last_missing"))
            .ok_or_else(|| "DeskDive gap is missing last_missing.".to_string())?;
        if first == 0 || first > last || last != sequence {
            return Err("DeskDive gap range does not match its event sequence.".into());
        }
        (Some(first), Some(last))
    } else {
        (None, None)
    };

    let _ = session_id;
    Ok(ValidatedSessionEvent {
        instance_id,
        sequence,
        gap_first_missing,
        gap_last_missing,
    })
}

/// Enforce the Engine cursor contract: ordinary facts are contiguous; a gap
/// record must explicitly account for every missing sequence after the cursor.
fn validate_cursor_order(event: &ValidatedSessionEvent, cursor: u64) -> Result<(), String> {
    let expected = cursor.saturating_add(1);
    if let (Some(first), Some(last)) = (event.gap_first_missing, event.gap_last_missing) {
        if first != expected || last != event.sequence {
            return Err("DeskDive returned a gap that does not begin at the next expected cursor.".into());
        }
    } else if event.sequence != expected {
        return Err("DeskDive session-event sequence jumped without an explicit gap record.".into());
    }
    Ok(())
}

const EVENT_BATCH_TIMEOUT: Duration = Duration::from_secs(8);
const EVENT_POLL_INTERVAL: Duration = Duration::from_millis(850);
const MAX_EVENT_LINE: usize = 256 * 1024;
const MAX_BATCH_EVENTS: usize = 4096;
const LINE_TRUNCATION_MARKER: &str = " [line truncated]";

pub type EmitFn = Arc<dyn Fn(EngineEventPayload) + Send + Sync>;

struct Inner {
    stop: Option<Arc<AtomicBool>>,
    generation: u64,
    cursor: u64,
    instance_id: Option<String>,
}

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
            inner: Mutex::new(Inner { stop: None, generation: 0, cursor: 0, instance_id: None }),
        }
    }

    fn is_current(&self, generation: u64) -> bool {
        self.inner.lock().map(|inner| inner.generation == generation).unwrap_or(false)
    }

    /// Starts polling the Engine's one-shot JSONL cursor API.
    /// No arbitrary arguments are accepted; the only variable argument is a
    /// validated decimal u64 cursor generated by this module.
    pub fn start_cursor_shared(
        self: &Arc<Self>,
        exe: &Path,
        emit: EmitFn,
    ) -> Result<(), String> {
        self.stop();

        let stop = Arc::new(AtomicBool::new(false));
        let generation = {
            let mut inner = self.inner.lock().map_err(|_| "event manager lock poisoned")?;
            inner.generation = inner.generation.wrapping_add(1);
            inner.stop = Some(Arc::clone(&stop));
            inner.generation
        };
        let manager = Arc::clone(self);
        let executable = exe.to_path_buf();

        thread::Builder::new()
            .name("deskdive-events-cursor".into())
            .spawn(move || {
                let mut cursor = 0u64;
                let mut instance_id: Option<String> = None;
                let mut bootstrapped = false;
                let mut emitted = 0usize;
                let mut consecutive_empty = 0usize;
                let mut terminal_error: Option<String> = None;

                // Load the last committed cursor for same-process restarts.
                if let Ok(inner) = manager.inner.lock() {
                    cursor = inner.cursor;
                    instance_id = inner.instance_id.clone();
                }

                while !stop.load(Ordering::Acquire) && manager.is_current(generation) {
                    // Start with after=0 to discover the Engine instance ID.
                    // Once the first non-empty batch is seen, continue by
                    // cursor. This detects a daemon restart without assuming
                    // that old sequence numbers belong to the new instance.
                    let after = if bootstrapped { cursor.to_string() } else { "0".to_string() };
                    let argv = ["events", "--jsonl", "--after", after.as_str()];
                    let result = run_argv(&executable, "events", &argv, EVENT_BATCH_TIMEOUT);

                    if stop.load(Ordering::Acquire) || !manager.is_current(generation) {
                        break;
                    }

                    if !result.ok {
                        let detail = result.stderr.trim();
                        terminal_error = Some(if detail.is_empty() {
                            if result.timed_out {
                                "DeskDive event batch timed out.".to_string()
                            } else {
                                "DeskDive could not read session events.".to_string()
                            }
                        } else {
                            detail.chars().take(1200).collect()
                        });
                        break;
                    }

                    // A truncated batch is paged, not terminal: complete
                    // lines below are processed, the partial tail line is
                    // dropped by JSON validation handling, and the next poll
                    // continues from the committed cursor.
                    let truncated_batch = result.stdout.contains(super::runner::TRUNCATION_MARKER);

                    let mut batch_count = 0usize;
                    let mut malformed = None;
                    for raw_line in result.stdout.lines() {
                        if stop.load(Ordering::Acquire) || !manager.is_current(generation) {
                            break;
                        }
                        let line = raw_line.trim();
                        if line.is_empty() {
                            continue;
                        }
                        if line.len() > MAX_EVENT_LINE {
                            malformed = Some("DeskDive returned an event larger than the 256 KiB line limit.".to_string());
                            break;
                        }
                        let parsed: serde_json::Value = match serde_json::from_str(line) {
                            Ok(value) => value,
                            Err(_) => {
                                malformed = Some("DeskDive returned malformed JSON in its session-event batch.".into());
                                break;
                            }
                        };
                        let event = match validate_session_event(&parsed) {
                            Ok(event) => event,
                            Err(error) => {
                                malformed = Some(error);
                                break;
                            }
                        };
                        let next_instance = event.instance_id.clone();
                        if instance_id.as_deref().is_some_and(|known| known != next_instance.as_str()) {
                            // Daemon restarted: this batch was fetched with
                            // the old instance's cursor and may start mid-
                            // stream. Discard it and re-bootstrap from 0 on
                            // the next poll instead of validating stale data.
                            cursor = 0;
                            instance_id = Some(next_instance.clone());
                            bootstrapped = false;
                            if let Ok(mut inner) = manager.inner.lock() {
                                if inner.generation == generation {
                                    inner.cursor = 0;
                                    inner.instance_id = Some(next_instance.clone());
                                }
                            }
                            break;
                        } else if instance_id.is_none() {
                            if let Ok(mut inner) = manager.inner.lock() {
                                if inner.generation == generation {
                                    inner.instance_id = Some(next_instance.clone());
                                }
                            }
                        }
                        instance_id = Some(next_instance);
                        bootstrapped = true;
                        let sequence = event.sequence;
                        if sequence <= cursor {
                            continue;
                        }
                        if let Err(error) = validate_cursor_order(&event, cursor) {
                            malformed = Some(error);
                            break;
                        }
                        if batch_count >= MAX_BATCH_EVENTS {
                            // Page: stop this batch and continue from the
                            // committed cursor on the next poll.
                            break;
                        }

                        // The Engine schema intentionally excludes prompts,
                        // typed input, clipboard, screenshots and OCR text.
                        // Frontend parsing still performs the standard secret
                        // redaction before storing event fields.
                        emit(EngineEventPayload::line(line.to_string()));
                        cursor = sequence;
                        if let Ok(mut inner) = manager.inner.lock() {
                            if inner.generation == generation {
                                inner.cursor = cursor;
                                inner.instance_id = instance_id.clone();
                            }
                        }
                        batch_count += 1;
                        emitted = emitted.saturating_add(1);
                    }

                    if let Some(error) = malformed {
                        // A partial tail line in a truncated batch is
                        // expected; the cursor only advanced over complete
                        // validated lines, so paging continues safely.
                        if truncated_batch && batch_count > 0 {
                            consecutive_empty = 0;
                            continue;
                        }
                        terminal_error = Some(error);
                        break;
                    }
                    if batch_count > 0 {
                        consecutive_empty = 0;
                    } else if bootstrapped || instance_id.is_some() {
                        consecutive_empty = consecutive_empty.saturating_add(1);
                        // Long silence before any event: collection is most
                        // likely disabled ([session_events] default off) or
                        // the buffer is empty. Surface that instead of
                        // claiming a live stream forever. Once events have
                        // flowed, empty batches are normal idle.
                        if emitted == 0 && consecutive_empty >= 30 {
                            terminal_error = Some("DeskDive returned no session events. Event collection may be disabled in [session_events], or the buffer is empty.".into());
                            break;
                        }
                    } else {
                        consecutive_empty = consecutive_empty.saturating_add(1);
                        if consecutive_empty >= 30 {
                            terminal_error = Some("DeskDive returned no session events. Event collection may be disabled in [session_events], or the buffer is empty.".into());
                            break;
                        }
                    }
                    if stop.load(Ordering::Acquire) || !manager.is_current(generation) {
                        break;
                    }

                    // A zero-event batch is the expected idle state. Avoid a
                    // busy loop while still keeping the Notch reasonably live.
                    if batch_count == 0 {
                        thread::sleep(EVENT_POLL_INTERVAL);
                    }
                }

                let manually_stopped = stop.load(Ordering::Acquire) || !manager.is_current(generation);
                if !manually_stopped {
                    if emitted == 0 && terminal_error.is_none() {
                        terminal_error = Some("DeskDive returned no session events. Event collection may be disabled in [session_events].".into());
                    }
                    let _ = manager.clear_if_current(generation);
                    if manager.is_current(generation) {
                        emit(EngineEventPayload::done(terminal_error));
                    }
                } else {
                    let _ = manager.clear_if_current(generation);
                }
            })
            .map_err(|error| {
                let _ = self.clear_if_current(generation);
                format!("Could not start DeskDive event reader: {error}")
            })?;

        Ok(())
    }

    fn clear_if_current(&self, generation: u64) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|_| "event manager lock poisoned")?;
        if inner.generation == generation {
            inner.stop = None;
        }
        Ok(())
    }

    /// Stops future polling. Any in-flight bounded CLI batch is allowed to
    /// finish within its 8-second command timeout, then is discarded.
    pub fn stop(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.generation = inner.generation.wrapping_add(1);
            if let Some(stop) = inner.stop.take() {
                stop.store(true, Ordering::Release);
            }
        }
    }

    pub fn is_running(&self) -> bool {
        self.inner.lock().ok()
            .and_then(|inner| inner.stop.as_ref().map(|flag| !flag.load(Ordering::Acquire)))
            .unwrap_or(false)
    }
}

/// Read one capped line. Kept as a small utility for future event transports
/// and regression tests; never used to treat the v0.5.2 CLI as a follow stream.
pub fn read_capped_line<R: BufRead>(reader: &mut R, cap: usize) -> std::io::Result<Option<String>> {
    let mut kept = Vec::new();
    let mut truncated = false;
    let mut saw_any = false;
    loop {
        let chunk = reader.fill_buf()?;
        if chunk.is_empty() { break; }
        saw_any = true;
        let (take, done) = match chunk.iter().position(|byte| *byte == b'\n') {
            Some(pos) => (pos + 1, true),
            None => (chunk.len(), false),
        };
        let content = &chunk[..take];
        if kept.len() < cap {
            let room = cap - kept.len();
            kept.extend_from_slice(&content[..room.min(content.len())]);
            if content.len() > room { truncated = true; }
        } else {
            truncated = true;
        }
        reader.consume(take);
        if done { break; }
    }
    if !saw_any { return Ok(None); }
    while matches!(kept.last(), Some(b'\n') | Some(b'\r')) { kept.pop(); }
    let mut line = String::from_utf8_lossy(&kept).into_owned();
    if truncated { line.push_str(LINE_TRUNCATION_MARKER); }
    Ok(Some(line))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn event(sequence: &str, fact: serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "stamp": {
                "schema": 1,
                "instance_id": "00000000-0000-0000-0000-000000000001",
                "sequence": sequence,
                "mono_us": "12345"
            },
            "session_id": "test-session",
            "fact": fact
        })
    }

    #[test]
    fn cursor_is_read_as_a_decimal_string_and_preserves_large_values() {
        let value = event("18446744073709551615", serde_json::json!({"turn_closed": {}}));
        let validated = validate_session_event(&value).unwrap();
        assert_eq!(validated.sequence, u64::MAX);
    }

    #[test]
    fn cursor_rejects_non_decimal_or_missing_sequences() {
        for sequence in ["", "-1", "+1", "1.5", "1e2", "18446744073709551616"] {
            assert!(decimal_counter(Some(&serde_json::json!(sequence))).is_none(),
                "unexpected cursor value: {sequence}");
        }
        assert!(decimal_counter(None).is_none());
    }

    #[test]
    fn schema_one_envelope_requires_uuid_session_and_monotonic_timestamp() {
        let valid = event("1", serde_json::json!({"turn_opened": {}}));
        assert!(validate_session_event(&valid).is_ok());

        let mut wrong_schema = valid.clone();
        wrong_schema["stamp"]["schema"] = serde_json::json!(2);
        assert!(validate_session_event(&wrong_schema).is_err());

        let mut bad_uuid = valid.clone();
        bad_uuid["stamp"]["instance_id"] = serde_json::json!("not-a-uuid");
        assert!(validate_session_event(&bad_uuid).is_err());

        let mut missing_session = valid.clone();
        missing_session["session_id"] = serde_json::json!("");
        assert!(validate_session_event(&missing_session).is_err());

        let mut bad_mono = valid;
        bad_mono["stamp"]["mono_us"] = serde_json::json!(12345);
        assert!(validate_session_event(&bad_mono).is_err());
    }

    #[test]
    fn only_known_single_session_fact_variants_are_accepted() {
        let multiple = event("1", serde_json::json!({"turn_opened": {}, "turn_closed": {}}));
        let unknown = event("1", serde_json::json!({"future_event": {}}));
        assert!(validate_session_event(&multiple).is_err());
        assert!(validate_session_event(&unknown).is_err());
    }

    #[test]
    fn ordinary_events_must_be_contiguous_after_the_cursor() {
        let next = validate_session_event(&event("8", serde_json::json!({"turn_closed": {}}))).unwrap();
        assert!(validate_cursor_order(&next, 7).is_ok());
        assert!(validate_cursor_order(&next, 6).is_err());
    }

    #[test]
    fn gap_event_sequence_is_the_last_missing_cursor() {
        let parsed = event("12", serde_json::json!({"gap": {"first_missing": "8", "last_missing": "12"}}));
        let validated = validate_session_event(&parsed).unwrap();
        assert_eq!(validated.gap_last_missing, Some(12));
        assert!(validate_cursor_order(&validated, 7).is_ok());
        assert!(validate_cursor_order(&validated, 8).is_err());
    }

    #[test]
    fn capped_line_reader_splits_and_strips_crlf() {
        let mut reader = Cursor::new(b"one\r\ntwo\nthree".to_vec());
        assert_eq!(read_capped_line(&mut reader, 1024).unwrap().unwrap(), "one");
        assert_eq!(read_capped_line(&mut reader, 1024).unwrap().unwrap(), "two");
        assert_eq!(read_capped_line(&mut reader, 1024).unwrap().unwrap(), "three");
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
}
