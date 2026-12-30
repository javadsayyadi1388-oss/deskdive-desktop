import { useEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import { useApp } from "../state/AppState";
import { cx } from "../components/ui";
import { redact, readEngineTaskStatus, runEngineTask, stopEngineTask } from "../engine/adapter";
import type { EngineTaskOutcome, EngineTaskStateEvent, EngineTaskStatus } from "../engine/types";

type BarState = "ready" | "listening" | "submitting" | "working" | "paused" | "done" | "error";
type TauriApi = {
  core?: { invoke?: <T>(name: string, args?: Record<string, unknown>) => Promise<T> };
  event?: { listen?: <T>(name: string, handler: (event: { payload: T }) => void) => Promise<() => void> };
};

type BarMonitorInfo = {
  id: string;
  label: string;
  width: number;
  height: number;
  scaleFactor: number;
  primary: boolean;
  selected: boolean;
};

function outcomeState(outcome: EngineTaskOutcome): BarState {
  if (outcome === "completed") return "done";
  if (outcome === "failed") return "error";
  if (outcome === "cancelled" || outcome === "stopped" || outcome === "planned" || outcome === "applied_unverified") return "paused";
  return "error";
}

function outcomeMessage(outcome: EngineTaskOutcome, t: (en: string, fa: string) => string): string {
  switch (outcome) {
    case "completed": return t("The Engine verified that the task completed.", "موتور تکمیل موفق کار را تأیید کرد.");
    case "planned": return t("The Engine returned a plan. No completed action is claimed.", "موتور برنامه‌ای ارائه کرد؛ اجرای کار تأیید نشده است.");
    case "applied_unverified": return t("The Engine applied a change but could not verify the result.", "موتور تغییری اعمال کرد اما نتیجه را تأیید نکرد.");
    case "cancelled": return t("The Engine cancelled the task.", "موتور کار را لغو کرد.");
    case "failed": return t("The Engine reported a task failure.", "موتور ناموفق بودن کار را گزارش کرد.");
    case "stopped": return t("The Engine stopped the task.", "موتور کار را متوقف کرد.");
  }
}

export default function FloatingBar() {
  const { t, prefs, bridge, connected } = useApp();
  const [compact, setCompact] = useState(true);
  const [state, setState] = useState<BarState>(connected ? "ready" : "error");
  const [busy, setBusy] = useState(false);
  const [requestText, setRequestText] = useState("");
  const [resultText, setResultText] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [muted, setMuted] = useState(false);
  // Unknown until the Engine reports otherwise; never imply idle.
  const [recordingIndicator, setRecordingIndicator] = useState<boolean | null>(null);
  const [monitors, setMonitors] = useState<BarMonitorInfo[]>([]);
  const [selectedMonitorId, setSelectedMonitorId] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const recognition = useRef<{ stop: () => void } | null>(null);
  const busyRef = useRef(false);
  const taskGenerationRef = useRef(0);

  const setBusyState = (next: boolean) => {
    busyRef.current = next;
    setBusy(next);
  };

  useEffect(() => {
    document.documentElement.classList.add("deskdive-notch-window");
    return () => document.documentElement.classList.remove("deskdive-notch-window");
  }, []);

  useEffect(() => {
    const api = (window as unknown as { __TAURI__?: TauriApi }).__TAURI__;
    if (!api?.core?.invoke) return;
    let active = true;
    api.core.invoke<BarMonitorInfo[]>("bar_list_monitors")
      .then((items) => {
        if (!active) return;
        setMonitors(items);
        const selected = items.find((item) => item.selected) ?? items.find((item) => item.primary) ?? items[0];
        if (selected) setSelectedMonitorId(selected.id);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const changeMonitor = async (monitorId: string) => {
    const api = (window as unknown as { __TAURI__?: TauriApi }).__TAURI__;
    if (!api?.core?.invoke || !monitorId || monitorId === selectedMonitorId) return;
    const previous = selectedMonitorId;
    setSelectedMonitorId(monitorId);
    try {
      await api.core.invoke<void>("bar_set_monitor", { monitorId });
      setMonitors((items) => items.map((item) => ({ ...item, selected: item.id === monitorId })));
    } catch (error) {
      setSelectedMonitorId(previous);
      setResultText(error instanceof Error ? error.message : t("Could not move the Notch to that display.", "انتقال نوار به آن نمایشگر ممکن نشد."));
    }
  };

  useEffect(() => {
    setState((old) => old === "ready" || old === "error" ? (connected ? "ready" : "error") : old);
  }, [connected]);

  useEffect(() => {
    const api = (window as unknown as { __TAURI__?: TauriApi }).__TAURI__;
    if (!api?.event?.listen) return;
    let mounted = true;
    const unlisteners: Array<() => void> = [];
    Promise.all([
      api.event.listen<{ muted: boolean }>("bar-mute", ({ payload }) => {
        setMuted(payload.muted);
        if (payload.muted) {
          recognition.current?.stop();
          recognition.current = null;
          setState((old) => old === "listening" ? (connected ? "ready" : "error") : old);
          setResultText(t("Microphone muted from the system tray.", "میکروفون از سینی سیستم بی‌صدا شد."));
        }
      }),
      api.event.listen<EngineTaskStateEvent>("engine-task-state", ({ payload }) => {
        const generation = payload.generation ?? 0;
        if (generation < taskGenerationRef.current) return;
        taskGenerationRef.current = generation;
        if (payload.state === "submitting" || payload.state === "running") {
          setBusyState(true);
          setCompact(false);
          setState("submitting");
          setResultText(t("Request submitted to the Engine; waiting for its status.", "درخواست به موتور ارسال شد؛ منتظر وضعیت واقعی آن هستیم."));
        }
        if (payload.state === "stop_requested") {
          setBusyState(true);
          setResultText(t("Stop requested. Waiting for the Engine to confirm the final state.", "درخواست توقف ارسال شد؛ منتظر تأیید وضعیت نهایی موتور هستیم."));
        }
        if (payload.outcome) {
          setBusyState(false);
          setState(outcomeState(payload.outcome));
          setResultText(outcomeMessage(payload.outcome, t));
        } else if (payload.state === "error" || payload.state === "failed") {
          setBusyState(false);
          setState("error");
          setResultText(t("The Engine task failed. Check the message below.", "اجرای کار ناموفق بود. پیام خطا را بررسی کنید."));
        }
      }),
      api.event.listen<{ active: boolean | null }>("engine-recording-state", ({ payload }) => {
        setRecordingIndicator(payload.active);
      }),
    ]).then((stops) => {
      if (mounted) unlisteners.push(...stops);
      else stops.forEach((stop) => stop());
    }).catch(() => undefined);
    return () => {
      mounted = false;
      unlisteners.forEach((stop) => stop());
    };
  }, [connected, t]);

  useEffect(() => {
    if (!busy || !bridge) return;
    let disposed = false;
    const poll = async () => {
      try {
        const status: EngineTaskStatus = await readEngineTaskStatus();
        if (disposed) return;
        setSessionId(status.sessionId);
        if (status.state === "running" || status.state === "reviewing" || status.state === "editing") {
          setState("working");
          setResultText(status.state === "reviewing"
            ? t("The Engine is handling its own review or confirmation. Respond to the Engine HUD if it asks.", "موتور در حال بررسی یا تأیید عملیات است. اگر HUD موتور درخواست داد، همان‌جا پاسخ دهید.")
            : t("The Engine reports an active session.", "موتور فعال بودن نشست را گزارش می‌کند."));
        } else if (status.state === "paused") {
          setState("paused");
          setResultText(status.pauseCause
            ? t("Engine paused: ", "موتور مکث کرده است: ") + status.pauseCause
            : t("Engine session is paused. Follow the Engine HUD instructions.", "نشست موتور مکث کرده است. دستورهای HUD موتور را دنبال کنید."));
        }
      } catch {
        // Keep the last known state; the command result or next poll reports the error.
      }
    };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 1200);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [busy, bridge, t]);

  useEffect(() => {
    if (!compact) inputRef.current?.focus();
  }, [compact]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        recognition.current?.stop();
        recognition.current = null;
        setCompact(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const submit = async () => {
    const prompt = requestText.trim();
    if (!prompt || busyRef.current) return;
    if (!bridge || !connected) {
      setState("error");
      setResultText(t("The DeskDive Engine is not connected. Nothing was sent.", "موتور DeskDive متصل نیست؛ چیزی ارسال نشد."));
      setCompact(false);
      return;
    }
    recognition.current?.stop();
    recognition.current = null;
    setBusyState(true);
    setState("submitting");
    setCompact(false);
    setResultText(t("Sending the request to DeskDive Engine…", "درخواست در حال ارسال به موتور DeskDive است…"));
    try {
      const result = await runEngineTask(prompt, prefs.enginePath);
      setSessionId(result.sessionId);
      setBusyState(false);
      setState(outcomeState(result.outcome));
      const safeOutput = result.text ? redact(result.text).slice(0, 4000) : "";
      setResultText(safeOutput || outcomeMessage(result.outcome, t));
      setRequestText("");
    } catch (error) {
      setBusyState(false);
      setState("error");
      setResultText(redact(error instanceof Error ? error.message : String(error)).slice(0, 1400));
    }
  };

  const stop = async () => {
    if (!busyRef.current) return;
    // Stop-pending is not Engine-confirmed pause; keep the working state
    // until the Engine reports its final outcome.
    setResultText(t("Sending Stop to the Engine…", "درخواست توقف به موتور ارسال می‌شود…"));
    try {
      await stopEngineTask();
      setResultText(t("The Engine accepted the Stop request. Waiting for its final status.", "موتور درخواست توقف را پذیرفت؛ منتظر وضعیت نهایی هستیم."));
    } catch (error) {
      setState("error");
      setResultText(redact(error instanceof Error ? error.message : String(error)).slice(0, 1400));
    }
  };

  const dictate = () => {
    if (muted) {
      setResultText(t("Microphone is muted from the system tray.", "میکروفون از سینی سیستم بی‌صدا شده است."));
      return;
    }
    if (state === "listening") {
      recognition.current?.stop();
      recognition.current = null;
      setState(connected ? "ready" : "error");
      return;
    }
    const root = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    const Constructor = root.SpeechRecognition ?? root.webkitSpeechRecognition;
    if (!Constructor) {
      setResultText(t("Browser dictation is unavailable in this WebView. Type your request.", "دیکتهٔ مرورگر در این WebView موجود نیست؛ درخواست را تایپ کنید."));
      return;
    }
    const speech = new (Constructor as new () => {
      lang: string; interimResults: boolean;
      onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onstart: (() => void) | null;
      onend: (() => void) | null; onerror: (() => void) | null;
      start: () => void; stop: () => void;
    })();
    speech.lang = prefs.lang === "fa" ? "fa-IR" : "en-US";
    speech.interimResults = true;
    speech.onresult = (event) => {
      setRequestText(Array.from(event.results).map((part) => part[0]?.transcript ?? "").join(""));
    };
    speech.onend = () => {
      recognition.current = null;
      setState(connected ? "ready" : "error");
    };
    speech.onerror = () => {
      recognition.current = null;
      setState("error");
      setResultText(t("Browser speech recognition failed. Type the request instead.", "تشخیص گفتار مرورگر ناموفق بود؛ درخواست را تایپ کنید."));
    };
    speech.onstart = () => {
      setState("listening");
      setResultText(t("Browser dictation is active. The browser speech service may process audio; text reaches the Engine only after Send.",
        "دیکتهٔ مرورگر فعال است؛ سرویس گفتار مرورگر ممکن است صدا را پردازش کند؛ متن فقط پس از ارسال به موتور می‌رسد."));
    };
    recognition.current = speech;
    setCompact(false);
    setResultText(t("Starting browser dictation…", "در حال شروع دیکتهٔ مرورگر…"));
    try {
      speech.start();
    } catch {
      recognition.current = null;
      setState("error");
      setResultText(t("Browser speech recognition could not start. Type the request instead.", "تشخیص گفتار مرورگر شروع نشد؛ درخواست را تایپ کنید."));
    }
  };

  const labels: Record<BarState, string> = {
    ready: t("Engine ready", "موتور آماده"),
    listening: t("Dictating", "در حال دیکته"),
    submitting: t("Submitting", "در حال ارسال"),
    working: t("Working", "در حال اجرا"),
    paused: t("Paused / waiting", "مکث / انتظار"),
    done: t("Completed", "تکمیل شد"),
    error: t("Needs attention", "نیازمند بررسی"),
  };

  type BarSizeMode = "idle" | "expanded" | "working" | "listening" | "paused" | "success" | "error";
  const invokeBarResize = (mode: BarSizeMode) => {
    const api = (window as unknown as { __TAURI__?: TauriApi }).__TAURI__;
    void api?.core?.invoke?.("bar_resize", { mode }).catch(() => undefined);
  };

  useEffect(() => {
    const mode: BarSizeMode = compact ? "idle"
      : state === "listening" ? "listening"
      : busy || state === "submitting" || state === "working" ? "working"
      : state === "paused" ? "paused"
      : state === "done" ? "success"
      : state === "error" ? "error"
      : "expanded";
    invokeBarResize(mode);
  }, [compact, busy, state]);

  if (compact) {
    return (
      <div className="notch-stage">
        <button className={cx("notch-compact", "is-" + state)} onClick={() => setCompact(false)}
          aria-label={t("Open DeskDive Notch", "باز کردن نوار DeskDive")}>
          <span className="notch-logo"><Icon name="command" size={17} /></span>
          <strong className="notch-brand">DeskDive</strong>
          <span className="notch-divider" />
          <span className={cx("notch-status-dot", "is-" + state)} />
          <span className="notch-status">{labels[state]}</span>
          {recordingIndicator !== false && (
            <span
              className={recordingIndicator === true ? "notch-recording-indicator" : "notch-recording-indicator is-unknown"}
              role="status"
              title={recordingIndicator === true
                ? t("Engine recording is active", "ضبط موتور فعال است")
                : t("Recording status is unavailable", "وضعیت ضبط در دسترس نیست")}
            ><i/>{recordingIndicator === true ? "REC" : "REC?"}</span>
          )}
          <Icon name="chevronDown" size={15} />
        </button>
      </div>
    );
  }

  return (
    <div className="notch-stage">
      <section className={cx("notch-expanded", "is-" + state, busy && "is-working")} aria-label={t("DeskDive command bar", "نوار فرمان DeskDive")}>
        <header className="notch-header">
          <div className="notch-brand-group">
            <span className="notch-logo"><Icon name="command" size={17} /></span>
            <strong className="notch-brand">DeskDive</strong>
            <span className={cx("notch-status-dot", "is-" + state)} />
            <span className="notch-status">{labels[state]}</span>
            {recordingIndicator !== false && (
              <span
                className={recordingIndicator === true ? "notch-recording-indicator" : "notch-recording-indicator is-unknown"}
                role="status"
                title={recordingIndicator === true
                  ? t("Engine recording is active", "ضبط موتور فعال است")
                  : t("Recording status is unavailable", "وضعیت ضبط در دسترس نیست")}
              ><i/>{recordingIndicator === true ? "REC" : "REC?"}</span>
            )}
          </div>
          <div className="notch-header-actions">
            {monitors.length > 1 && (
              <label className="notch-monitor-control">
                <span>{t("Display", "نمایشگر")}</span>
                <select value={selectedMonitorId} onChange={(event) => void changeMonitor(event.target.value)}
                  aria-label={t("Choose Dynamic Notch display", "انتخاب نمایشگر نوار هوشمند")}>
                  {monitors.map((monitor) => (
                    <option key={monitor.id} value={monitor.id}>
                      {monitor.label}{monitor.primary ? ` · ${t("Primary", "اصلی")}` : ""} · {monitor.width}×{monitor.height}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {sessionId && <code className="notch-session" title={t("Engine session ID", "شناسه نشست موتور")}>{sessionId.slice(0, 10)}</code>}
            <button className="notch-icon-btn" onClick={() => setCompact(true)}
              aria-label={t("Collapse Notch", "جمع‌کردن نوار")}>
              <Icon name="chevronDown" size={16} className="is-rotated" />
            </button>
          </div>
        </header>
        {resultText && <p className="notch-result" role="status" aria-live="polite" dir="auto">{resultText}</p>}
        <div className="notch-input-row">
          <input ref={inputRef} className="notch-input" value={requestText} dir="auto"
            placeholder={state === "listening" ? t("Listening…", "گوش می‌دهم…") : t("What should DeskDive do?", "از DeskDive چه کاری می‌خواهید؟")}
            aria-label={t("Task request", "درخواست کار")} disabled={busy}
            onChange={(event) => setRequestText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submit();
              }
            }} />
          <button className={cx("notch-action-btn", state === "listening" && "is-active")}
            disabled={muted || busy} onClick={dictate}
            aria-label={t("Browser dictation", "دیکته با مرورگر")} title={t("Browser dictation", "دیکته با مرورگر")}>
            <Icon name="mic" size={17} />
          </button>
          {busy ? (
            <button className="notch-stop-btn" onClick={() => void stop()} aria-label={t("Stop Engine task", "توقف کار موتور")}>
              <Icon name="stop" size={13} /><span>{t("Stop", "توقف")}</span>
            </button>
          ) : (
            <button className="notch-send-btn" disabled={!requestText.trim()} onClick={() => void submit()}
              aria-label={t("Send task to Engine", "ارسال کار به موتور")}>
              <Icon name="send" size={17} />
            </button>
          )}
        </div>
        {!bridge && <p className="notch-footnote">{t("Open the installed Desktop app to connect to the Engine.", "برای اتصال به موتور، برنامهٔ نصب‌شدهٔ دسکتاپ را باز کنید.")}</p>}
      </section>
    </div>
  );
}
