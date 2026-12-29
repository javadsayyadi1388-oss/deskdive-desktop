import { useEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import { useApp, type BarMode } from "../state/AppState";
import { cx } from "../components/ui";

export type BarState = "ready" | "listening" | "thinking" | "acting" | "waiting" | "done" | "error";

interface Step { label: string; state: "done" | "current" | "pending" | "error"; }

/**
 * Floating bar (#/bar — loaded by its own always-on-top Tauri window, and
 * demo-able in the browser). The IPC contract exposes no task command yet, so
 * submitting never pretends an action ran: disconnected → error step;
 * connected → waiting step explaining the missing task channel.
 */
export default function FloatingBar({ embedded = false }: { embedded?: boolean }) {
  const { t, prefs, setPrefs, connected, bridge } = useApp();
  const idle: BarState = connected ? "ready" : "waiting";
  const [state, setState] = useState<BarState>(idle);
  const [collapsed, setCollapsed] = useState(false);
  const [text, setText] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [note, setNote] = useState("");
  const [muted, setMuted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const timers = useRef<number[]>([]);
  const recognition = useRef<{ stop: () => void } | null>(null);

  const mode: BarMode = prefs.barMode;
  const running = state === "thinking" || state === "acting" || state === "listening";

  useEffect(() => {
    setState((s) => (s === "ready" || s === "waiting" ? idle : s));
  }, [idle]);

  useEffect(() => {
    type TauriEvents = {
      event?: {
        listen?: <T>(name: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
      };
    };
    const api = (window as unknown as { __TAURI__?: TauriEvents }).__TAURI__?.event;
    if (!api?.listen) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void api.listen<{ muted: boolean }>("bar-mute", ({ payload }) => {
      setMuted(payload.muted);
      if (payload.muted) {
        recognition.current?.stop();
        recognition.current = null;
        setState((current) => current === "listening" ? idle : current);
        setNote(t("Microphone muted from the system tray.", "میکروفون از سینی سیستم بی‌صدا شد."));
      }
    }).then((stopListening) => {
      if (active) unlisten = stopListening;
      else stopListening();
    }).catch(() => undefined);
    return () => { active = false; unlisten?.(); };
  }, [idle, t]);

  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  useEffect(() => clearTimers, []);

  const stop = () => {
    clearTimers();
    recognition.current?.stop(); recognition.current = null;
    setState(idle); setSteps([]); setNote("");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { if (running) stop(); else setCollapsed(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  useEffect(() => { if (!collapsed) inputRef.current?.focus(); }, [collapsed]);

  const submit = () => {
    const request = text.trim();
    if (!request || running) return;
    setState("thinking");
    setSteps([{ label: request, state: "current" }]);
    setNote("");
    timers.current.push(window.setTimeout(() => {
      if (!bridge || !connected) {
        setState("error");
        setSteps([{ label: request, state: "error" }]);
        setNote(t(
          "Engine not connected — nothing was done. Open the installed DeskDive Desktop app and check the engine first.",
          "موتور وصل نیست — هیچ کاری انجام نشد. برنامهٔ نصب‌شدهٔ دسک‌دایو را باز کنید و اول موتور را بررسی کنید."));
      } else {
        setState("waiting");
        setSteps([{ label: request, state: "current" }]);
        setNote(t(
          "Engine is connected, but this build's IPC contract has no task command yet, so the request was not sent.",
          "موتور وصل است، اما قرارداد IPC این نسخه هنوز فرمان کار ندارد؛ درخواست ارسال نشد."));
      }
    }, 650));
  };

  const toggleMic = () => {
    if (muted) {
      setNote(t("Microphone is muted from the system tray. Unmute it there to use voice input.",
        "میکروفون از سینی سیستم بی‌صدا شده است. برای استفاده، از همان‌جا صدایش را وصل کنید."));
      return;
    }
    if (state === "listening") { stop(); return; }
    const Ctor = (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
      .SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    if (!Ctor) {
      setState("error");
      setSteps([]);
      setNote(t("Speech recognition is not available in this window. Type instead.",
        "تشخیص گفتار در این پنجره در دسترس نیست. بنویسید."));
      return;
    }
    const rec = new (Ctor as new () => {
      lang: string; interimResults: boolean;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onend: (() => void) | null; onerror: (() => void) | null;
      start: () => void; stop: () => void;
    })();
    rec.lang = prefs.lang === "fa" ? "fa-IR" : "en-US";
    rec.interimResults = true;
    rec.onresult = (e) => {
      const transcript = Array.from(e.results).map((r) => r[0]?.transcript ?? "").join("");
      setText(transcript);
    };
    rec.onend = () => { recognition.current = null; setState((s) => (s === "listening" ? idle : s)); };
    rec.onerror = () => { recognition.current = null; setState("error"); setNote(t("Microphone was not available.", "میکروفون در دسترس نبود.")); };
    recognition.current = rec;
    setState("listening"); setNote("");
    rec.start();
  };

  const stateLabel: Record<BarState, string> = {
    ready: t("Ready", "آماده"), listening: t("Listening…", "گوش می‌دهم…"),
    thinking: t("Thinking…", "فکر می‌کنم…"), acting: t("Working…", "در حال انجام…"),
    waiting: t("Waiting for you", "منتظر شما"), done: t("Done", "تمام شد"), error: t("Needs attention", "نیاز به بررسی"),
  };

  if (collapsed) {
    return (
      <div className={cx("bar-stage", embedded && "is-embedded")}>
        <button className={`bar-orb-only orb-${state}`} aria-label={t("Open DeskDive bar", "باز کردن نوار دسک‌دایو")}
          title={stateLabel[state]} onClick={() => setCollapsed(false)} />
      </div>
    );
  }

  return (
    <div className={cx("bar-stage", embedded && "is-embedded")}>
      {(steps.length > 0 || note) && (
        <div className="bar-card" role="status">
          <div className="bar-card-head">
            <span className={`orb orb-${state}`} aria-hidden="true" />
            <strong>{stateLabel[state]}</strong>
            <span className="bar-card-spacer" />
            <button className="icon-btn" aria-label={t("Dismiss", "بستن")} onClick={stop}><Icon name="x" size={14} /></button>
          </div>
          <ul className="bar-steps">
            {steps.map((step, i) => (
              <li key={i} className={`bar-step is-${step.state}`}>
                <span aria-hidden="true">{step.state === "done" ? "✓" : step.state === "error" ? "!" : step.state === "current" ? "●" : "○"}</span>
                <span dir="auto">{step.label}</span>
              </li>
            ))}
          </ul>
          {note && <p className="bar-note">{note}</p>}
        </div>
      )}
      <div className="bar" role="search">
        <span className={`orb orb-${state}`} title={stateLabel[state]} aria-label={stateLabel[state]} role="img" />
        <input ref={inputRef} className="bar-input" value={text} dir="auto"
          placeholder={state === "listening" ? t("Listening…", "گوش می‌دهم…") : t("Say or type…", "بگو یا بنویس…")}
          aria-label={t("Ask DeskDive", "از دسک‌دایو بخواه")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
        <button className={cx("bar-chip", mode === "show" && "is-show")}
          aria-label={t("Toggle mode", "تغییر حالت")}
          title={mode === "do" ? t("Do it for me", "خودت انجام بده") : t("Show me first", "اول نشانم بده")}
          onClick={() => setPrefs({ barMode: mode === "do" ? "show" : "do" })}>
          {mode === "do" ? t("Do", "انجام بده") : t("Show me", "نشانم بده")}
        </button>
        <button className={cx("bar-btn", state === "listening" && "is-listening")}
          aria-label={muted ? t("Microphone muted", "میکروفون بی‌صدا") : state === "listening" ? t("Stop listening", "توقف گوش‌دادن") : t("Voice input", "ورودی صوتی")}
          aria-pressed={state === "listening"}
          disabled={muted}
          onClick={toggleMic}>
          <Icon name="mic" size={17} />
        </button>
        {running ? (
          <button className="bar-btn bar-btn-stop" aria-label={t("Stop", "توقف")} onClick={stop}>
            <Icon name="stop" size={15} />
          </button>
        ) : (
          <button className="bar-btn bar-btn-send" aria-label={t("Send", "ارسال")} onClick={submit} disabled={!text.trim()}>
            <Icon name="send" size={16} />
          </button>
        )}
      </div>
      {!embedded && (
        <p className="bar-hint">
          {connected
            ? t("Engine connected · Esc collapses to the orb", "موتور وصل است · Esc نوار را به گوی جمع می‌کند")
            : t("Engine not connected — the bar cannot act from the browser · Esc collapses", "موتور وصل نیست — نوار از مرورگر نمی‌تواند کاری انجام دهد · Esc جمع می‌کند")}
        </p>
      )}
    </div>
  );
}
