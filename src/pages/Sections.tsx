import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, EngineEmpty, EmptyState, PageHead, Row, Switch, Tabs, checkLabel, checkTone, cx } from "../components/ui";
import { EngineBadge } from "../components/shell";
import { CONNECT_HOSTS, ENGINE_DOCS, ENGINE_RELEASES, ENGINE_REPO, GUI_VERSION, AUDIT_RELEASE, controlEngineDaemon, controlEngineSession, readEngineTaskStatus, stopEngineTask, redact, redactValue, type ConnectHost } from "../engine/adapter";
import { bytes, copyText, downloadText, formatClock, formatDateTime, formatDuration, safeFileStamp } from "../engine/format";
import { Icon } from "../icons";
import { ROUTE_META, tabParam, type Route } from "../routes";
import { COMMAND_LINES, useApp, type RunRecord } from "../state/AppState";
import { ProviderManagement, CredentialManagement } from "./ProviderManagement";
import { ActivityDataControls } from "./ActivityDataControls";
import type { EngineCommandKind, EngineTaskStatus, EngineSessionControlAction, EngineDaemonControlAction } from "../engine/types";

function useTab(route: Route, fallback: string): [string, (id: string) => void] {
  const [tab, setTab] = useState(() => tabParam(window.location.hash) ?? fallback);
  useEffect(() => {
    const onHash = () => setTab(tabParam(window.location.hash) ?? fallback);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [fallback]);
  const change = (id: string) => { setTab(id); window.history.replaceState(null, "", `#/${route}?tab=${id}`); };
  return [tab, change];
}

function head(route: Route) {
  return ROUTE_META[route];
}

function RunList({ runs, limit }: { runs: RunRecord[]; limit?: number }) {
  const { t } = useApp();
  const shown = limit ? runs.slice(0, limit) : runs;
  if (!shown.length) return <EmptyState title={t("Nothing yet", "هنوز چیزی نیست")}
    body={t("Engine commands you run from this window will appear here.", "فرمان‌های موتوری که از این پنجره اجرا کنید اینجا می‌آید.")} />;
  return (
    <div className="list">
      {shown.map((run) => (
        <Row key={run.id} icon="terminal"
          title={<span className="mono" dir="ltr">{run.command}</span>}
          detail={<>{formatDateTime(run.at)} · {formatDuration(run.durationMs)}{run.timedOut ? ` · ${t("timed out", "مهلت تمام شد")}` : ""}</>}
          end={<Badge tone={run.ok ? "success" : "error"}>{run.ok ? t("Done", "انجام شد") : `${t("Failed", "ناموفق")}${run.code !== null ? ` · ${run.code}` : ""}`}</Badge>} />
      ))}
    </div>
  );
}

/* ---------------------------------- Home ---------------------------------- */
export function Home() {
  const { t, connected, probe, history, navigate, setOnboardingOpen, prefs } = useApp();
  const safetyLabel = prefs.safety === "careful"
    ? t("Careful", "محتاط")
    : prefs.safety === "faster" ? t("Faster", "سریع‌تر") : t("Balanced", "متعادل");

  return (
    <section className="page page-home">
      <section className="home-hero" aria-labelledby="home-title">
        <div className="home-hero-copy">
          <div className="home-kicker">
            <span className="home-kicker-dot" aria-hidden="true" />
            {t("YOUR CREATIVE WORKSPACE", "فضای کار خلاقانهٔ تو")}
          </div>
          <h1 id="home-title" className="home-title hand">
            {t("Make room for\ngreat ideas.", "برای ایده‌های بزرگ\nجا باز کن.")}
          </h1>
          <p className="home-subtitle">
            {t("A calmer space to think, build and bring your next idea to life.",
              "یک فضای آرام و زنده برای فکر کردن، ساختن و جان دادن به ایدهٔ بعدی‌ات.")}
          </p>
          <div className="home-hero-engine">
            <EngineBadge />
            {connected && probe?.version && <span className="home-engine-version mono" dir="ltr">{probe.version}</span>}
          </div>
        </div>

        <div className={`home-orb-wrap ${connected ? "is-ready" : "is-offline"}`} aria-hidden="true">
          <span className="home-orbit home-orbit-outer" />
          <span className="home-orbit home-orbit-inner" />
          <span className="home-orb-glow" />
          <span className="home-orb"><span className="home-orb-core" /></span>
          <span className="home-orb-spark home-orb-spark-a" />
          <span className="home-orb-spark home-orb-spark-b" />
          <span className="home-orb-spark home-orb-spark-c" />
          <span className="home-orb-caption">DESKDIVE / STUDIO</span>
        </div>

        <div className="home-command">
          <div className="home-command-heading">
            <div>
              <span className="home-command-eyebrow">{t("DESKDIVE COMMAND CENTER", "مرکز فرمان DeskDive")}</span>
              <h2>{t("Your desktop, ready for a command.", "دسکتاپت آمادهٔ دریافت فرمان است.")}</h2>
            </div>
            <span className="home-command-shortcut mono" dir="ltr">Ctrl + Alt + G</span>
          </div>
          <p className="home-command-hint">
            {t("Open the independent Dynamic Notch from anywhere on your desktop. Your request is sent to the local Engine, which keeps control of approvals and safety.",
              "نوار هوشمند مستقل را از هر جای دسکتاپ باز کن. درخواست به موتور محلی فرستاده می‌شود و تأییدها و ایمنی همچنان در اختیار خود موتور می‌ماند.")}
          </p>
        </div>
      </section>

      <section className="home-metrics" aria-label={t("Workspace overview", "نمای کلی فضای کار")}>
        <div className="home-metric home-metric-engine">
          <span className="home-metric-icon"><span className={`orb ${connected ? "orb-ready" : "orb-waiting"}`} /></span>
          <span className="home-metric-copy">
            <small>{t("ENGINE STATUS", "وضعیت موتور")}</small>
            <strong>{connected ? t("Connected", "متصل") : t("Not connected", "متصل نیست")}</strong>
          </span>
          <span className="home-metric-note">{connected ? t("Local engine", "موتور محلی") : t("Setup required", "نیازمند راه‌اندازی")}</span>
        </div>
        <div className="home-metric">
          <span className="home-metric-icon"><Icon name="monitoring" size={17} /></span>
          <span className="home-metric-copy">
            <small>{t("RECENT RUNS", "اجراهای اخیر")}</small>
            <strong>{history.length.toLocaleString(prefs.lang === "fa" ? "fa-IR" : "en-US")}</strong>
          </span>
          <span className="home-metric-note">{t("Recorded locally", "ثبت‌شده به‌صورت محلی")}</span>
        </div>
        <div className="home-metric">
          <span className="home-metric-icon"><Icon name="shieldCheck" size={17} /></span>
          <span className="home-metric-copy">
            <small>{t("SAFETY PRESET", "پیش‌تنظیم ایمنی")}</small>
            <strong>{safetyLabel}</strong>
          </span>
          <button className="home-metric-action" onClick={() => navigate("system", "safety")}>
            {t("Adjust", "تغییر")} <Icon name="external" size={14} />
          </button>
        </div>
      </section>

      <section className="home-lower-grid">
        <div className="home-panel home-quick-panel">
          <div className="home-panel-heading">
            <div>
              <span className="home-panel-eyebrow">{t("YOUR CONTROL CENTER", "مرکز کنترل تو")}</span>
              <h2>{t("Quick access", "دسترسی سریع")}</h2>
            </div>
            <span className="home-panel-mark"><Icon name="command" size={17} /></span>
          </div>
          <div className="home-quick-list">
            <Row icon="power" title={connected ? t("Engine ready", "موتور آماده است") : t("Connect your engine", "اتصال موتور")}
              detail={connected
                ? <span className="mono" dir="ltr">{probe?.version ?? ""}{probe?.executable ? ` · ${probe.executable}` : ""}</span>
                : t("Finish setup to connect the local engine.", "برای اتصال موتور محلی، راه‌اندازی را کامل کن.")}
              end={connected ? <Badge tone="success">{t("Ready", "آماده")}</Badge>
                : <button className="btn btn-small btn-primary" onClick={() => setOnboardingOpen(true)}>{t("Setup guide", "راهنما")}</button>} />
            <Row icon="shieldCheck" title={t("Safety settings", "تنظیمات ایمنی")}
              detail={prefs.safety === "careful" ? t("Confirm more often", "تأیید بیشتر")
                : prefs.safety === "faster" ? t("Fewer prompts; risky actions remain guarded", "پرسش کمتر؛ کارهای پرخطر همچنان محافظت می‌شوند")
                : t("Balanced confirmations", "تأییدهای متعادل")}
              end={<button className="btn btn-small" onClick={() => navigate("system", "safety")}>{t("Open", "باز کردن")}</button>} />
            <Row icon="sparkle" title={t("Floating bar", "نوار شناور")}
              detail={t("Quick access from your desktop · Esc collapses it", "دسترسی سریع از دسکتاپ · با Esc جمع می‌شود")}
              end={<a className="btn btn-small" href="#/bar">{t("Open", "باز کردن")}</a>} />
          </div>
        </div>

        <div className="home-panel home-activity-panel">
          <div className="home-panel-heading">
            <div>
              <span className="home-panel-eyebrow">{t("WHAT HAPPENED", "چه خبر بوده؟")}</span>
              <h2>{t("Recent activity", "فعالیت اخیر")}</h2>
            </div>
            <span className="home-panel-mark"><Icon name="clock" size={17} /></span>
          </div>
          <RunList runs={history} limit={5} />
        </div>
      </section>
    </section>
  );
}

/* ---------------------------------- Live ---------------------------------- */
function PointerStudio() {
  const { t, prefs, setPrefs } = useApp();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const points = useRef<Array<{ x: number; y: number; at: number }>>([]);
  const ripples = useRef<Array<{ x: number; y: number; at: number }>>([]);
  const pointer = prefs.pointer;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const draw = () => {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#0E7C7B";
      const now = performance.now();
      points.current = points.current.filter((p) => now - p.at < 900);
      ripples.current = ripples.current.filter((r) => now - r.at < 600);
      const trail = points.current.slice(-Math.max(0, pointer.trail));
      ctx.strokeStyle = accent; ctx.lineWidth = 2; ctx.lineCap = "round";
      ctx.beginPath();
      trail.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
      ctx.stroke();
      const last = points.current[points.current.length - 1];
      if (last && pointer.ring) {
        ctx.strokeStyle = accent; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(last.x, last.y, pointer.radius, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.arc(last.x, last.y, 2.5, 0, Math.PI * 2); ctx.fill();
      }
      if (pointer.ripple) {
        for (const r of ripples.current) {
          const k = (now - r.at) / 600;
          ctx.strokeStyle = accent; ctx.globalAlpha = 1 - k; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(r.x, r.y, 6 + k * pointer.radius * 1.6, 0, Math.PI * 2); ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [pointer]);

  const pos = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    return { x: (e.clientX - rect.left) * (900 / rect.width), y: (e.clientY - rect.top) * (420 / rect.height) };
  };

  return (
    <div>
      <div className="live-frame">
        <canvas ref={canvasRef} width={900} height={420} className="pointer-canvas"
          aria-label={t("Pointer preview — move and click here", "پیش‌نمایش اشاره‌گر — اینجا حرکت و کلیک کنید")}
          onPointerMove={(e) => points.current.push({ ...pos(e), at: performance.now() })}
          onPointerDown={(e) => ripples.current.push({ ...pos(e), at: performance.now() })} />
        <span className="live-frame-hint">{t("Move and click — this preview is local only", "حرکت و کلیک کنید — این پیش‌نمایش فقط محلی است")}</span>
      </div>
      <div className="list">
        <Row icon="pointer" title={t("Trail length", "طول رد")} detail={`${pointer.trail}`}
          end={<input type="range" min={0} max={60} value={pointer.trail} aria-label={t("Trail length", "طول رد")}
            onChange={(e) => setPrefs({ pointer: { ...pointer, trail: Number(e.target.value) } })} />} />
        <Row icon="eye" title={t("Target ring size", "اندازهٔ حلقهٔ هدف")} detail={`${pointer.radius}px`}
          end={<input type="range" min={12} max={56} value={pointer.radius} aria-label={t("Target ring size", "اندازهٔ حلقهٔ هدف")}
            onChange={(e) => setPrefs({ pointer: { ...pointer, radius: Number(e.target.value) } })} />} />
        <Row icon="wave" title={t("Click ripple", "موج کلیک")} detail={t("A ring expands where a click lands.", "حلقه‌ای در محل کلیک باز می‌شود.")}
          end={<Switch label={t("Click ripple", "موج کلیک")} checked={pointer.ripple}
            onChange={(v) => setPrefs({ pointer: { ...pointer, ripple: v } })} />} />
        <Row icon="monitor" title={t("Target ring", "حلقهٔ هدف")} detail={t("Shown before DeskDive clicks.", "قبل از کلیک دسک‌دایو نشان داده می‌شود.")}
          end={<Switch label={t("Target ring", "حلقهٔ هدف")} checked={pointer.ring}
            onChange={(v) => setPrefs({ pointer: { ...pointer, ring: v } })} />} />
      </div>
      <p className="hint">{t("Saved locally. The engine draws the real ring on your desktop; this page only previews the style.",
        "محلی ذخیره می‌شود. حلقهٔ واقعی روی دسکتاپ را موتور می‌کشد؛ این صفحه فقط سبک را پیش‌نمایش می‌دهد.")}</p>
    </div>
  );
}

export function Live() {
  const { t, connected, facts, doctorAt, runKind } = useApp();
  const [tab, setTab] = useTab("live", "desktop");
  const meta = head("live");
  const [busy, setBusy] = useState(false);
  return (
    <section className="page">
      <PageHead title={t(meta.titleEn, meta.titleFa)} desc={t(meta.descEn, meta.descFa)} actions={<EngineBadge />} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "desktop", en: "Live desktop", fa: "دسکتاپ زنده" },
        { id: "pointer", en: "Pointer studio", fa: "استودیوی اشاره‌گر" },
      ]} />
      {tab === "pointer" ? <PointerStudio /> : !connected ? <EngineEmpty /> : (
        <div>
          <div className="live-frame live-frame-empty">
            <p className="hand live-frame-title">{t("No live frame is streamed to this window", "هیچ قاب زنده‌ای به این پنجره پخش نمی‌شود")}</p>
            <p className="hint">{t("Capture health below comes from the engine's doctor report. The engine's own HUD annotates your real desktop.",
              "سلامت ضبط در زیر از گزارش doctor موتور می‌آید. HUD خود موتور روی دسکتاپ واقعی شما حاشیه می‌نویسد.")}</p>
          </div>
          <div className="list">
            {([
              ["monitor", t("Screen capture", "ضبط صفحه"), facts.capture],
              ["pointer", t("Input injection", "تزریق ورودی"), facts.inputInjection],
              ["keyboard", t("Input monitoring", "پایش ورودی"), facts.inputMonitor],
              ["eye", t("HUD overlay", "پوشش HUD"), facts.hud],
              ["power", t("Daemon", "دیمن"), facts.daemon],
              ["link", "IPC", facts.ipc],
            ] as const).map(([icon, label, fact]) => (
              <Row key={label} icon={icon} title={label} detail={<span dir="auto">{fact.detail}</span>}
                end={<Badge tone={checkTone(fact.state)}>{checkLabel(fact.state, t("en", "fa") === "fa" ? "fa" : "en")}</Badge>} />
            ))}
          </div>
          <div className="btn-row">
            <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await runKind("doctor"); setBusy(false); }}>
              <Icon name="refresh" size={15} />{busy ? t("Refreshing…", "در حال تازه‌سازی…") : t("Refresh report", "تازه‌سازی گزارش")}
            </button>
            {doctorAt && <span className="hint">{t("Last report", "آخرین گزارش")}: {formatDateTime(doctorAt)}</span>}
          </div>
        </div>
      )}
    </section>
  );
}

/* ------------------------------ Models & Voice ----------------------------- */
const ROLE_LABELS: Record<string, [string, string]> = {
  brain: ["Brain — plans and decides", "مغز — برنامه‌ریزی و تصمیم‌گیری"],
  decide: ["Decide — selects the next action", "تصمیم — انتخاب اقدام بعدی"],
  motor: ["Motor — moves and clicks", "حرکت — جابه‌جا می‌شود و کلیک می‌کند"],
  verify: ["Verify — checks the result", "تأیید — نتیجه را بررسی می‌کند"],
  speech: ["Speech — voice in and out", "گفتار — صدای ورودی و خروجی"],
};

export function ModelsVoice() {
  const { t, lang, connected, facts, runKind, pushToast } = useApp();
  const [tab, setTab] = useTab("models", "models");
  const meta = head("models");
  const [mic, setMic] = useState<"idle" | "testing" | "ok" | "denied">("idle");
  const [busy, setBusy] = useState(false);

  const testMic = async () => {
    setMic("testing");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setMic("ok");
    } catch { setMic("denied"); }
  };
  const speak = () => {
    if (!("speechSynthesis" in window)) {
      pushToast("warning", t("Speech output unavailable", "خروجی گفتار در دسترس نیست"));
      return;
    }
    const utter = new SpeechSynthesisUtterance(lang === "fa" ? "سلام، دسک‌دایو آماده است." : "Hello, DeskDive is ready.");
    utter.lang = lang === "fa" ? "fa-IR" : "en-US";
    window.speechSynthesis.speak(utter);
  };

  return (
    <section className="page">
      <PageHead title={t(meta.titleEn, meta.titleFa)} desc={t(meta.descEn, meta.descFa)} actions={<EngineBadge />} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "models", en: "Roles", fa: "نقش‌ها" },
        { id: "providers", en: "Providers", fa: "ارائه‌دهندگان" },
        { id: "credentials", en: "Credentials", fa: "اعتبارنامه‌ها" },
        { id: "voice", en: "Voice", fa: "صدا" },
      ]} />
      {tab === "providers" ? <ProviderManagement /> : tab === "credentials" ? <CredentialManagement /> : tab === "voice" ? (
        <div className="list">
          <Row icon="mic" title={t("Microphone (this computer)", "میکروفون (همین کامپیوتر)")}
            detail={mic === "ok" ? t("Access granted and released.", "دسترسی داده و آزاد شد.")
              : mic === "denied" ? t("Blocked by the browser/OS. Allow it, then test again.", "مرورگر/سیستم مسدودش کرده. اجازه دهید و دوباره تست کنید.")
              : t("Tested locally; nothing is recorded or sent.", "محلی تست می‌شود؛ چیزی ضبط یا ارسال نمی‌شود.")}
            end={<button className="btn btn-small" onClick={() => void testMic()} disabled={mic === "testing"}>
              {mic === "testing" ? t("Testing…", "در حال تست…") : t("Test", "تست")}</button>} />
          <Row icon="wave" title={t("Speech output (this computer)", "خروجی گفتار (همین کامپیوتر)")}
            detail={t("Uses the system voice. Engine voice settings are reported by doctor.", "از صدای سیستم استفاده می‌کند. تنظیمات صدای موتور را doctor گزارش می‌دهد.")}
            end={<button className="btn btn-small" onClick={speak}>{t("Play sample phrase", "پخش جملهٔ نمونه")}</button>} />
          <Row icon="voice" title={t("Engine microphone", "میکروفون موتور")}
            detail={connected ? <span dir="auto">{facts.microphone.detail}</span> : t("Engine not connected — not reported.", "موتور وصل نیست — گزارش نشده.")}
            end={<Badge tone={connected ? checkTone(facts.microphone.state) : "neutral"}>{checkLabel(connected ? facts.microphone.state : "unknown", lang)}</Badge>} />
          <Row icon="database" title={t("Recordings", "ضبط‌ها")}
            detail={connected ? <span dir="auto">{facts.recording.detail}</span> : t("Engine not connected — not reported.", "موتور وصل نیست — گزارش نشده.")}
            end={<Badge tone={connected ? checkTone(facts.recording.state) : "neutral"}>{checkLabel(connected ? facts.recording.state : "unknown", lang)}</Badge>} />
        </div>
      ) : !connected ? <EngineEmpty /> : facts.roles.length === 0 ? (
        <EmptyState title={t("No model roles reported", "هیچ نقش مدلی گزارش نشد")}
          body={t("The doctor report contained no model roles. Configure a local Ollama model or an API key through the engine, then refresh.",
            "گزارش doctor هیچ نقش مدلی نداشت. مدل محلی اولما یا کلید API را از مسیر موتور تنظیم کنید و تازه‌سازی کنید.")}
          action={<button className="btn btn-primary" disabled={busy} onClick={async () => { setBusy(true); await runKind("doctor_auth"); setBusy(false); }}>
            {t("Run doctor --auth", "اجرای doctor --auth")}</button>} />
      ) : (
        <div>
          <div className="list">
            {facts.roles.map((role) => {
              const label = ROLE_LABELS[role.role.toLowerCase()];
              return (
                <Row key={role.role} icon="models"
                  title={label ? t(label[0], label[1]) : role.role}
                  detail={<span className="mono" dir="ltr">{role.provider} · {role.model}{role.endpoint !== "—" ? ` · ${role.endpoint}` : ""}</span>}
                  end={<Badge tone={checkTone(role.state)}>{checkLabel(role.state, lang)}</Badge>} />
              );
            })}
          </div>
          <p className="hint">{t("Provider routing and credentials are managed through the Engine-backed tabs; this list shows the doctor report.",
            "مسیر ارائه‌دهنده‌ها و اعتبارنامه‌ها از تب‌های متصل به موتور مدیریت می‌شوند؛ این فهرست گزارش doctor را نشان می‌دهد.")}</p>
          <div className="btn-row">
            <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await runKind("doctor_auth"); setBusy(false); }}>
              <Icon name="refresh" size={15} />{t("Test connections (doctor --auth)", "تست اتصال‌ها (doctor --auth)")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/* -------------------------------- Activity -------------------------------- */


function SessionControls() {
  const { t, bridge, connected, prefs, askConfirm, pushToast } = useApp();
  const [status, setStatus] = useState<EngineTaskStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const [loading, setLoading] = useState(false);
  const [daemonLogs, setDaemonLogs] = useState("");
  const [lastAction, setLastAction] = useState("");

  const refresh = async (quiet = false) => {
    if (!bridge || !connected) {
      setStatus(null);
      setStatusError(t("Desktop Engine bridge is unavailable.", "پل ارتباطی موتور دسکتاپ در دسترس نیست."));
      return;
    }
    try {
      const next = await readEngineTaskStatus();
      setStatus(next);
      setStatusError("");
    } catch (error) {
      setStatus(null);
      if (!quiet) setStatusError(redact(error instanceof Error ? error.message : String(error)).slice(0, 360));
    }
  };

  useEffect(() => {
    void refresh();
    if (!bridge || !connected) return;
    const timer = window.setInterval(() => { void refresh(true); }, 2500);
    return () => window.clearInterval(timer);
    // The timer is scoped to the mounted Session tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, connected]);

  const daemonAction = async (action: EngineDaemonControlAction) => {
    if (loading) return;
    if (action === "stop") {
      askConfirm({
        title: t("Stop DeskDive daemon?", "Daemon دسک‌دایو متوقف شود؟"),
        body: t("This stops the resident Engine process and can interrupt an active session. The Engine remains responsible for releasing held input safely.",
          "این کار فرایند دائمی موتور را متوقف می‌کند و ممکن است نشست فعال را قطع کند. آزادسازی امن ورودی‌ها همچنان بر عهدهٔ موتور است."),
        confirmLabel: t("Stop daemon", "توقف Daemon"),
        cancelLabel: t("Cancel", "انصراف"),
        onConfirm: () => runDaemon("stop"),
      });
      return;
    }
    await runDaemon(action);
  };

  const runDaemon = async (action: EngineDaemonControlAction) => {
    setLoading(true);
    setLastAction(action);
    try {
      const result = await controlEngineDaemon(action, prefs.enginePath);
      if (action === "logs") setDaemonLogs(redact(result.output).slice(-6000));
      if (result.status) setStatus(result.status);
      if (action === "stop") setStatus(null);
      setStatusError("");
      pushToast("success",
        action === "start" ? t("Daemon ready", "Daemon آماده است")
          : action === "stop" ? t("Daemon stopped", "Daemon متوقف شد")
          : action === "logs" ? t("Daemon logs loaded", "گزارش Daemon دریافت شد")
          : t("Daemon reachable", "Daemon در دسترس است"),
        t("The Engine returned a successful response.", "موتور پاسخ موفق برگرداند."));
      if (action === "status") await refresh(true);
    } catch (error) {
      const message = redact(error instanceof Error ? error.message : String(error)).slice(0, 500);
      setStatusError(message);
      pushToast("error", t("Daemon action failed", "عملیات Daemon ناموفق بود"), message);
    } finally {
      setLoading(false);
    }
  };

  const sessionAction = async (action: EngineSessionControlAction | "stop") => {
    if (loading) return;
    if (action === "reset") {
      askConfirm({
        title: t("Reset Engine session?", "نشست موتور بازنشانی شود؟"),
        body: t("Reset clears the current session state. The Engine will apply its own safety and cleanup rules.",
          "بازنشانی وضعیت نشست فعلی را پاک می‌کند. موتور قوانین ایمنی و پاک‌سازی خودش را اجرا می‌کند."),
        confirmLabel: t("Reset session", "بازنشانی نشست"),
        cancelLabel: t("Cancel", "انصراف"),
        onConfirm: () => runSessionAction(action),
      });
      return;
    }
    if (action === "stop") {
      askConfirm({
        title: t("Stop active Engine operation?", "عملیات فعال موتور متوقف شود؟"),
        body: t("This sends Stop to the Engine. It does not bypass its local confirmation or physical takeover rules.",
          "این فرمان Stop را به موتور می‌فرستد و قوانین تأیید محلی یا کنترل فیزیکی آن را دور نمی‌زند."),
        confirmLabel: t("Stop session", "توقف نشست"),
        cancelLabel: t("Cancel", "انصراف"),
        onConfirm: () => runSessionAction(action),
      });
      return;
    }
    await runSessionAction(action);
  };

  const runSessionAction = async (action: EngineSessionControlAction | "stop") => {
    setLoading(true);
    setLastAction(action);
    try {
      if (action === "stop") await stopEngineTask();
      else await controlEngineSession(action);
      await refresh(true);
      pushToast("success", t("Session command accepted", "فرمان نشست پذیرفته شد"),
        t("The Engine accepted the request. Its status remains authoritative.", "موتور درخواست را پذیرفت؛ وضعیت نهایی را خود موتور تعیین می‌کند."));
    } catch (error) {
      const message = redact(error instanceof Error ? error.message : String(error)).slice(0, 500);
      setStatusError(message);
      pushToast("error", t("Session command failed", "فرمان نشست ناموفق بود"), message);
    } finally {
      setLoading(false);
    }
  };

  const sessionLabel = (state: EngineTaskStatus["state"]) => ({
    ready: t("Ready", "آماده"),
    listening: t("Listening", "در حال گوش‌دادن"),
    running: t("Running", "در حال اجرا"),
    paused: t("Paused", "مکث"),
    editing: t("Editing", "در حال ویرایش"),
    reviewing: t("Reviewing", "در حال بررسی"),
    terminated: t("Terminated", "پایان‌یافته"),
  }[state]);

  const active = status && ["running", "listening", "editing", "reviewing"].includes(status.state);
  return (
    <div className="session-controls">
      <div className="session-controls-head">
        <div>
          <strong>{t("Engine session", "نشست موتور")}</strong>
          <p>{t("Live status and control from the pinned Engine.", "وضعیت زنده و کنترل از طریق موتور پین‌شده.")}</p>
        </div>
        <div className="session-controls-status">
          {status ? <Badge tone={status.state === "running" || status.state === "listening" ? "success" : status.state === "paused" ? "warning" : "neutral"}>
            {sessionLabel(status.state)}
          </Badge> : <Badge tone="neutral">{t("Unavailable", "در دسترس نیست")}</Badge>}
          <button className="btn btn-ghost btn-small" onClick={() => void refresh()} disabled={loading}>
            {t("Refresh", "به‌روزرسانی")}
          </button>
        </div>
      </div>
      {status?.sessionId && <p className="session-controls-meta mono" dir="ltr">{status.sessionId}</p>}
      {status?.pauseCause && <p className="note note-warning" dir="auto">
        {t("Engine pause reason: ", "علت مکث موتور: ")}{status.pauseCause}
      </p>}
      {statusError && <p className="note note-error" dir="auto">{statusError}</p>}
      <div className="btn-row session-controls-actions">
        <button className="btn btn-primary" onClick={() => void daemonAction("start")} disabled={loading || !bridge}>
          {t("Start daemon", "شروع Daemon")}
        </button>
        <button className="btn" onClick={() => void daemonAction("status")} disabled={loading || !bridge}>
          {t("Daemon status", "وضعیت Daemon")}
        </button>
        <button className="btn" onClick={() => void daemonAction("logs")} disabled={loading || !bridge}>
          {t("Daemon logs", "گزارش Daemon")}
        </button>
        <button className="btn btn-ghost" onClick={() => void daemonAction("stop")} disabled={loading || !bridge}>
          {t("Stop daemon", "توقف Daemon")}
        </button>
      </div>
      <div className="btn-row session-controls-actions">
        <button className="btn" onClick={() => void sessionAction("pause")} disabled={loading || !active}>
          {t("Pause", "مکث")}
        </button>
        <button className="btn" onClick={() => void sessionAction("resume")} disabled={loading || status?.state !== "paused"}>
          {t("Resume", "ادامه")}
        </button>
        <button className="btn btn-ghost" onClick={() => void sessionAction("stop")} disabled={loading || !active}>
          {t("Stop session", "توقف نشست")}
        </button>
        <button className="btn btn-ghost" onClick={() => void sessionAction("reset")} disabled={loading || !status}>
          {t("Reset session", "بازنشانی نشست")}
        </button>
      </div>
      {daemonLogs && (
        <pre className="session-daemon-logs" dir="auto">{daemonLogs}</pre>
      )}
      {(loading || lastAction) && <span className="sr-only" aria-live="polite">
        {loading ? t("Working…", "در حال انجام…") : t("Last action: ", "آخرین عملیات: ") + lastAction}
      </span>}
    </div>
  );
}

export function Activity() {
  const { t, lang, connected, history, events, streamState, streamError, toggleStream, clearEvents, pushToast } = useApp();
  const [tab, setTab] = useTab("activity", "sessions");
  const [filter, setFilter] = useState("");
  const meta = head("activity");
  const shown = useMemo(() => events.filter((e) =>
    !filter || `${e.category} ${e.title} ${e.detail}`.toLowerCase().includes(filter.toLowerCase())), [events, filter]);

  const exportEvents = () => {
    const text = shown.map((e) => redact(e.raw)).join("\n");
    downloadText(`deskdive-events-${safeFileStamp()}.jsonl`, text, "application/x-ndjson;charset=utf-8");
    pushToast("success", t("Redacted events exported", "رویدادهای پاک‌سازی‌شده بیرون داده شد"), `${shown.length}`);
  };

  return (
    <section className="page">
      <PageHead title={t(meta.titleEn, meta.titleFa)} desc={t(meta.descEn, meta.descFa)} actions={<EngineBadge />} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "sessions", en: "Sessions", fa: "نشست‌ها" },
        { id: "monitoring", en: "Event stream", fa: "جریان رویداد" },
        { id: "memory", en: "Memory", fa: "حافظه" },
      ]} />
      {tab === "sessions" && <><SessionControls /><ActivityDataControls /><RunList runs={history} /></>}
      {tab === "monitoring" && (
        <div>
          <div className="btn-row">
            <button className={cx("btn", streamState !== "running" && "btn-primary")} onClick={() => void toggleStream()}>
              <Icon name={streamState === "running" ? "stop" : "play"} size={15} />
              {streamState === "running" ? t("Stop stream", "توقف جریان") : t("Start stream", "شروع جریان")}
            </button>
            <input className="input input-inline" value={filter} onChange={(e) => setFilter(e.target.value)}
              placeholder={t("Filter events…", "فیلتر رویدادها…")} aria-label={t("Filter events", "فیلتر رویدادها")} />
            <button className="btn" onClick={exportEvents} disabled={!shown.length}>
              <Icon name="download" size={15} />{t("Export redacted", "خروجی پاک‌سازی‌شده")}
            </button>
            <button className="btn btn-ghost" onClick={clearEvents} disabled={!events.length}>{t("Clear", "پاک‌کردن")}</button>
            <Badge tone={streamState === "running" ? "success" : streamState === "error" ? "error" : "neutral"}>
              {streamState === "running" ? t("Streaming", "در حال پخش") : streamState === "error" ? t("Stream error", "خطای جریان") : t("Idle", "بیکار")}
            </Badge>
          </div>
          {streamError && <p className="note note-error" dir="auto">{streamError}</p>}
          {!connected && streamState !== "running"
            ? <EngineEmpty what={t("The live event stream comes from the engine. Connect it to see real events here — nothing is simulated.",
                "جریان زندهٔ رویداد از موتور می‌آید. وصلش کنید تا رویداد واقعی ببینید — چیزی شبیه‌سازی نمی‌شود.")} />
            : shown.length === 0
              ? <EmptyState title={t("No events yet", "هنوز رویدادی نیست")} body={t("Start the stream and use DeskDive; events will land here.", "جریان را شروع کنید و از دسک‌دایو استفاده کنید؛ رویدادها اینجا می‌آید.")} />
              : (
                <div className="list">
                  {shown.map((event) => (
                    <Row key={event.id} icon="monitoring"
                      title={<span dir="auto">{event.title}</span>}
                      detail={<><span className="mono" dir="ltr">{formatClock(event.at, true)} · {event.category}</span>{" — "}<span dir="auto">{event.detail}</span></>}
                      end={<Badge tone={event.level === "error" ? "error" : event.level === "warn" ? "warning" : "neutral"}>{event.level}</Badge>} />
                  ))}
                </div>
              )}
          <span className="sr-only">{lang}</span>
        </div>
      )}
      {tab === "memory" && (
        <div>
          <EmptyState title={t("Engine Memory is not integrated yet", "مدیریت حافظهٔ موتور هنوز متصل نشده است")}
            body={connected
              ? t("DeskDive Engine v0.5.2 supports Memory through CLI and IPC v2. This Desktop window does not yet expose the typed Memory bridge, so no Engine memory is being read or changed here.",
                  "موتور DeskDive نسخهٔ ۰٫۵٫۲ از طریق CLI و IPC v2 قابلیت مدیریت حافظه دارد؛ اما رابط Desktop هنوز Bridge نوع‌دار آن را پیاده نکرده است. بنابراین در این بخش هیچ دادهٔ حافظه‌ای خوانده یا تغییر داده نمی‌شود.")
              : t("Connect the pinned Engine first. Its Memory API exists, but Desktop integration is still pending.",
                  "ابتدا موتور پین‌شده را متصل کنید. API حافظه در خود موتور وجود دارد، اما اتصال آن به Desktop هنوز انجام نشده است.")} />
          <div className="list">
            <Row icon="lock" title={t("What this window stores", "این پنجره چه نگه می‌دارد")}
              detail={t("Only interface preferences (language, theme, engine path, pointer style) in local storage. No API keys, no screen content.",
                "فقط تنظیمات رابط (زبان، پوسته، مسیر موتور، سبک اشاره‌گر) در حافظهٔ محلی. نه کلید API، نه محتوای صفحه.")} />
          </div>
        </div>
      )}
    </section>
  );
}

/* --------------------------------- Connect -------------------------------- */
const HOST_LABELS: Record<ConnectHost, [string, string]> = {
  "claude-code": ["Claude Code", "Claude Code"],
  codex: ["Codex", "Codex"],
  opencode: ["OpenCode", "OpenCode"],
  cursor: ["Cursor", "Cursor"],
  antigravity: ["Antigravity", "Antigravity"],
  "github-copilot": ["GitHub Copilot", "GitHub Copilot"],
};
const ENGINE_COMMANDS: Array<{ kind: EngineCommandKind; en: string; fa: string }> = [
  { kind: "probe", en: "Engine version", fa: "نسخهٔ موتور" },
  { kind: "help", en: "Engine help", fa: "راهنمای موتور" },
  { kind: "doctor", en: "Doctor report", fa: "گزارش doctor" },
  { kind: "doctor_auth", en: "Doctor with auth", fa: "doctor با احراز هویت" },
  { kind: "self_check", en: "Offline self-check", fa: "خودآزمایی آفلاین" },
];

export function Connect() {
  const { t, connected, connect, disconnect, askConfirm, runKind, history } = useApp();
  const [tab, setTab] = useTab("connect", "hosts");
  const [busy, setBusy] = useState<string | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const meta = head("connect");

  const askConnect = (host: ConnectHost) => {
    askConfirm({
      title: t(`Connect ${HOST_LABELS[host][0]}?`, `اتصال ${HOST_LABELS[host][0]}؟`),
      body: t(`This runs "deskdive connect ${host}" in the engine, which registers DeskDive as an MCP server for ${HOST_LABELS[host][0]}. You can undo it from that app's MCP settings.`,
        `این کار «deskdive connect ${host}» را در موتور اجرا می‌کند و دسک‌دایو را به‌عنوان سرور MCP برای ${HOST_LABELS[host][0]} ثبت می‌کند. از تنظیمات MCP همان برنامه قابل برگشت است.`),
      confirmLabel: t("Connect", "وصل کن"), cancelLabel: t("Cancel", "لغو"),
      onConfirm: async () => { setBusy(host); await connect(host); setBusy(null); },
    });
  };

  const askDisconnect = (host: ConnectHost) => {
    askConfirm({
      title: t(`Disconnect ${HOST_LABELS[host][0]}?`, `اتصال ${HOST_LABELS[host][0]} قطع شود؟`),
      body: t(`This runs "deskdive disconnect ${host}" in the Engine and removes DeskDive's MCP registration for this host. It does not uninstall or modify the host application itself.`,
        `این کار فرمان «deskdive disconnect ${host}» را در موتور اجرا می‌کند و ثبت MCP دسک‌دایو را برای این میزبان برمی‌دارد؛ خود برنامهٔ میزبان حذف یا دست‌کاری نمی‌شود.`),
      confirmLabel: t("Disconnect", "قطع اتصال"), cancelLabel: t("Cancel", "لغو"),
      onConfirm: async () => { setBusy(host); await disconnect(host); setBusy(null); },
    });
  };

  return (
    <section className="page">
      <PageHead title={t(meta.titleEn, meta.titleFa)} desc={t(meta.descEn, meta.descFa)} actions={<EngineBadge />} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "hosts", en: "Coding agents", fa: "عامل‌های کدنویسی" },
        { id: "automation", en: "Engine commands", fa: "فرمان‌های موتور" },
      ]} />
      {tab === "hosts" ? (
        <div>
          {!connected && <p className="note">{t("Engine not connected — connecting a host needs the installed desktop app with a working engine.",
            "موتور وصل نیست — اتصال میزبان به برنامهٔ دسکتاپ نصب‌شده با موتور سالم نیاز دارد.")}</p>}
          <div className="list">
            {CONNECT_HOSTS.map((host) => {
              const last = history.find((r) => r.kind === `connect:${host}` || r.kind === `disconnect:${host}`);
              const lastWasDisconnect = last?.kind.startsWith("disconnect:");
              return (
                <Row key={host} icon="integrations" title={HOST_LABELS[host][0]}
                  detail={<span className="mono" dir="ltr">deskdive connect / disconnect {host}</span>}
                  end={<>
                    {last && <Badge tone={last.ok ? "success" : "error"}>{last.ok
                      ? lastWasDisconnect ? t("Last action: disconnected", "آخرین عملیات: قطع اتصال") : t("Last action: connected", "آخرین عملیات: اتصال")
                      : t("Last action failed", "آخرین عملیات ناموفق")}</Badge>}
                    <button className="btn btn-small" disabled={!connected || busy === host} onClick={() => askConnect(host)}>
                      {busy === host ? t("Connecting…", "در حال انجام…") : t("Connect", "وصل کن")}
                    </button>
                    <button className="btn btn-small btn-ghost" disabled={!connected || busy === host} onClick={() => askDisconnect(host)}>
                      {busy === host ? t("Working…", "در حال انجام…") : t("Disconnect", "قطع اتصال")}
                    </button>
                  </>} />
              );
            })}
          </div>
        </div>
      ) : (
        <div>
          {!connected && <p className="note">{t("Engine not connected — these commands run only in the installed desktop app.",
            "موتور وصل نیست — این فرمان‌ها فقط در برنامهٔ دسکتاپ نصب‌شده اجرا می‌شوند.")}</p>}
          <div className="list">
            {ENGINE_COMMANDS.map(({ kind, en, fa }) => {
              const last = history.find((r) => r.kind === kind);
              return (
                <div key={kind}>
                  <Row icon="terminal" title={t(en, fa)}
                    detail={<span className="mono" dir="ltr">{COMMAND_LINES[kind]}</span>}
                    end={<>
                      {last && <button className="btn btn-small btn-ghost" onClick={() => setOpenRun(openRun === last.id ? null : last.id)}>
                        {openRun === last.id ? t("Hide output", "پنهان‌کردن خروجی") : t("Output", "خروجی")}</button>}
                      <button className="btn btn-small" disabled={!connected || busy === kind}
                        onClick={async () => { setBusy(kind); const r = await runKind(kind); setBusy(null); if (r) setOpenRun(null); }}>
                        {busy === kind ? t("Running…", "در حال اجرا…") : t("Run", "اجرا")}
                      </button>
                    </>} />
                  {last && openRun === last.id && (
                    <pre className="output" dir="ltr">{redact(last.stdout || last.stderr || "(no output)")}</pre>
                  )}
                </div>
              );
            })}
          </div>
          <p className="hint">{t("Only these allowlisted commands exist. Output is redacted before it is shown or exported.",
            "فقط همین فرمان‌های مجاز وجود دارند. خروجی قبل از نمایش یا صدور پاک‌سازی می‌شود.")}</p>
        </div>
      )}
    </section>
  );
}

/* --------------------------------- System --------------------------------- */
export function System() {
  const { t, lang, prefs, setPrefs, connected, probe, facts, doctor, doctorAt, history, runKind, refreshEngine, probing, setOnboardingOpen, pushToast } = useApp();
  const [tab, setTab] = useTab("system", "safety");
  const [busy, setBusy] = useState<string | null>(null);
  const [pathDraft, setPathDraft] = useState(prefs.enginePath);
  const meta = head("system");

  const run = async (kind: EngineCommandKind) => { setBusy(kind); await runKind(kind); setBusy(null); };
  const exportDiagnostics = () => {
    const bundle = {
      gui: "DeskDive Desktop", guiVersion: GUI_VERSION, exportedAt: new Date().toISOString(),
      probe, doctor: doctor ? redactValue(doctor) : null,
      runs: history.map((r) => ({ ...r, stdout: redact(r.stdout), stderr: redact(r.stderr) })),
    };
    const text = JSON.stringify(bundle, null, 2);
    downloadText(`deskdive-diagnostics-${safeFileStamp()}.json`, text, "application/json;charset=utf-8");
    pushToast("success", t("Redacted diagnostics exported", "عیب‌یابی پاک‌سازی‌شده بیرون داده شد"), bytes(text.length));
  };

  const safetyOptions = [
    { id: "careful" as const, en: "Careful", fa: "محتاط", descEn: "Confirm before most actions.", descFa: "قبل از بیشتر کارها تأیید بگیر." },
    { id: "balanced" as const, en: "Balanced", fa: "متعادل", descEn: "Confirm risky actions only.", descFa: "فقط کارهای پرخطر را تأیید بگیر." },
    { id: "faster" as const, en: "Faster", fa: "سریع‌تر", descEn: "Fewer prompts. The engine HUD still guards high-impact actions.", descFa: "پرسش کمتر. HUD موتور هنوز کارهای پراثر را نگه می‌دارد." },
  ];

  return (
    <section className="page">
      <PageHead title={t(meta.titleEn, meta.titleFa)} desc={t(meta.descEn, meta.descFa)} actions={<EngineBadge />} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "safety", en: "Safety", fa: "ایمنی" },
        { id: "diagnostics", en: "Diagnostics", fa: "عیب‌یابی" },
        { id: "settings", en: "Settings", fa: "تنظیمات" },
        { id: "about", en: "About", fa: "درباره" },
      ]} />

      {tab === "safety" && (
        <div>
          <div className="list">
            {safetyOptions.map((option) => (
              <Row key={option.id} icon="safety" title={t(option.en, option.fa)} detail={t(option.descEn, option.descFa)}
                end={<button className={cx("btn btn-small", prefs.safety === option.id && "btn-primary")}
                  aria-pressed={prefs.safety === option.id} onClick={() => setPrefs({ safety: option.id })}>
                  {prefs.safety === option.id ? t("Active", "فعال") : t("Use", "استفاده")}</button>} />
            ))}
          </div>
          <p className="hint">{t("Stored locally as your preference. High-impact confirmation always stays in the engine's own HUD — this window has no bypass.",
            "به‌عنوان ترجیح شما محلی ذخیره می‌شود. تأیید کار پراثر همیشه در HUD خود موتور می‌ماند — این پنجره راه دورزدن ندارد.")}</p>
          <h2 className="section-title">{t("Boundaries", "مرزها")}</h2>
          <div className="list">
            <Row icon="lock" title={t("No shell, allowlisted commands only", "بدون shell، فقط فرمان‌های مجاز")}
              detail={<span className="mono" dir="ltr">--version · --help · doctor --json [--auth] · self-check · events --jsonl · connect &lt;host&gt;</span>} />
            <Row icon="eye" title={t("Physical takeover wins", "توقف فیزیکی برنده است")}
              detail={t("Your keyboard and mouse pause automation; the engine releases held keys.", "صفحه‌کلید و موش شما خودکارسازی را متوقف می‌کند؛ موتور کلیدهای نگه‌داشته را رها می‌کند.")} />
            <Row icon="shieldCheck" title={t("Secrets are redacted", "رازها پاک‌سازی می‌شوند")}
              detail={t("Tokens and keys are stripped from output before display or export.", "توکن‌ها و کلیدها قبل از نمایش یا صدور از خروجی حذف می‌شوند.")} />
          </div>
        </div>
      )}

      {tab === "diagnostics" && (
        <div>
          <div className="btn-row">
            <button className="btn btn-primary" disabled={!connected || busy !== null} onClick={() => void run("doctor")}>
              {busy === "doctor" ? t("Running…", "در حال اجرا…") : t("Run doctor", "اجرای doctor")}
            </button>
            <button className="btn" disabled={!connected || busy !== null} onClick={() => void run("self_check")}>
              {busy === "self_check" ? t("Running…", "در حال اجرا…") : t("Self-check", "خودآزمایی")}
            </button>
            <button className="btn" onClick={() => void refreshEngine()} disabled={probing}>
              <Icon name="refresh" size={15} />{t("Re-check engine", "بررسی دوبارهٔ موتور")}
            </button>
            <button className="btn" onClick={exportDiagnostics}>
              <Icon name="download" size={15} />{t("Export redacted bundle", "خروجی بستهٔ پاک‌سازی‌شده")}
            </button>
            {doctorAt && <span className="hint">{t("Last report", "آخرین گزارش")}: {formatDateTime(doctorAt)}</span>}
          </div>
          {!connected ? <EngineEmpty /> : (
            <div className="list">
              {facts.checks.map((check) => (
                <Row key={check.id} icon="diagnostics"
                  title={<span className="mono" dir="ltr">{check.id}</span>}
                  detail={<span dir="auto">{check.detail}</span>}
                  end={<Badge tone={checkTone(check.state)}>{checkLabel(check.state, lang)}</Badge>} />
              ))}
            </div>
          )}
          {doctor && (
            <details className="details">
              <summary>{t("Raw doctor report (redacted)", "گزارش خام doctor (پاک‌سازی‌شده)")}</summary>
              <pre className="output" dir="ltr">{JSON.stringify(redactValue(doctor), null, 2)}</pre>
            </details>
          )}
          <h2 className="section-title">{t("Latest runs", "آخرین اجراها")}</h2>
          <RunList runs={history} limit={8} />
        </div>
      )}

      {tab === "settings" && (
        <div className="list">
          <Row icon="globe" title={t("Language", "زبان")} detail={t("Persian is right-to-left.", "فارسی راست‌به‌چپ است.")}
            end={<>
              <button className={cx("btn btn-small", prefs.lang === "fa" && "btn-primary")} onClick={() => setPrefs({ lang: "fa" })}>فارسی</button>
              <button className={cx("btn btn-small", prefs.lang === "en" && "btn-primary")} onClick={() => setPrefs({ lang: "en" })}>English</button>
            </>} />
          <Row icon={prefs.theme === "dark" ? "moon" : "sun"} title={t("Theme", "پوسته")}
            end={<>
              <button className={cx("btn btn-small", prefs.theme === "light" && "btn-primary")} onClick={() => setPrefs({ theme: "light" })}>{t("Light", "روشن")}</button>
              <button className={cx("btn btn-small", prefs.theme === "dark" && "btn-primary")} onClick={() => setPrefs({ theme: "dark" })}>{t("Dark", "تیره")}</button>
            </>} />
          <Row icon="folder" title={t("Engine path", "مسیر موتور")}
            detail={t("Leave empty to auto-detect. Only used by the desktop app.", "برای شناسایی خودکار خالی بگذارید. فقط برنامهٔ دسکتاپ استفاده می‌کند.")}
            end={<>
              <input className="input input-path mono" dir="ltr" value={pathDraft} onChange={(e) => setPathDraft(e.target.value)}
                placeholder="C:\\…\\deskdive.exe" aria-label={t("Engine path", "مسیر موتور")} />
              <button className="btn btn-small btn-primary" onClick={() => { setPrefs({ enginePath: pathDraft.trim() }); void refreshEngine(); }}>
                {t("Save & check", "ذخیره و بررسی")}
              </button>
            </>} />
          <Row icon="sparkle" title={t("Floating bar mode", "حالت نوار شناور")}
            detail={t("“Show me” points first; “Do” acts after confirmation rules.", "«نشانم بده» اول نشان می‌دهد؛ «انجام بده» طبق قواعد تأیید عمل می‌کند.")}
            end={<>
              <button className={cx("btn btn-small", prefs.barMode === "show" && "btn-primary")} onClick={() => setPrefs({ barMode: "show" })}>{t("Show me", "نشانم بده")}</button>
              <button className={cx("btn btn-small", prefs.barMode === "do" && "btn-primary")} onClick={() => setPrefs({ barMode: "do" })}>{t("Do", "انجام بده")}</button>
            </>} />
          <Row icon="info" title={t("First-run guide", "راهنمای راه‌اندازی اول")}
            detail={t("Reopen the six-step setup.", "راه‌اندازی شش‌قدمی را دوباره باز کنید.")}
            end={<button className="btn btn-small" onClick={() => setOnboardingOpen(true)}>{t("Open guide", "باز کردن راهنما")}</button>} />
          <Row icon="trash" title={t("Local interface data", "دادهٔ محلی رابط")}
            detail={t("Clears preferences stored by this window. Engine data is untouched.", "ترجیحات ذخیره‌شدهٔ این پنجره را پاک می‌کند. دادهٔ موتور دست نمی‌خورد.")}
            end={<button className="btn btn-small" onClick={() => {
              localStorage.removeItem("deskdive-desktop.gui.v2");
              localStorage.removeItem("deskdive-desktop.gui.v1");
              pushToast("success", t("Preferences cleared — reload to reset", "ترجیحات پاک شد — برای بازنشانی تازه‌سازی کنید"));
            }}>{t("Clear", "پاک‌کردن")}</button>} />
        </div>
      )}

      {tab === "about" && (
        <div>
          <p className="about-logo hand">{t("DeskDive", "دسک‌دایو")}</p>
          <div className="list">
            <Row icon="cube" title={t("Desktop GUI", "رابط دسکتاپ")} detail={<span className="mono" dir="ltr">v{GUI_VERSION}</span>} />
            <Row icon="power" title={t("Engine", "موتور")}
              detail={connected
                ? <span className="mono" dir="ltr">{probe?.version ?? "—"}{probe?.executable ? ` · ${probe.executable}` : ""}</span>
                : t(`Not connected. Audited against engine ${AUDIT_RELEASE}.`, `وصل نیست. بر اساس موتور ${AUDIT_RELEASE} بررسی شده.`)}
              end={<Badge tone={connected ? "success" : "warning"}>{connected ? t("Connected", "متصل") : t("Not connected", "وصل نیست")}</Badge>} />
            <Row icon="external" title={t("Engine repository", "مخزن موتور")}
              end={<a className="btn btn-small" href={ENGINE_REPO} target="_blank" rel="noreferrer">{t("Open", "باز کردن")}</a>} />
            <Row icon="external" title={t("Engine docs", "مستندات موتور")}
              end={<a className="btn btn-small" href={ENGINE_DOCS} target="_blank" rel="noreferrer">{t("Open", "باز کردن")}</a>} />
            <Row icon="download" title={t("Updates", "به‌روزرسانی‌ها")}
              detail={t("Manual for now: download from official releases.", "فعلاً دستی: از انتشارهای رسمی دانلود کنید.")}
              end={<a className="btn btn-small" href={ENGINE_RELEASES} target="_blank" rel="noreferrer">{t("Releases", "انتشارها")}</a>} />
            <Row icon="copy" title={t("Copy version info", "کپی اطلاعات نسخه")}
              end={<button className="btn btn-small" onClick={async () => {
                const ok = await copyText(`DeskDive Desktop v${GUI_VERSION} · engine ${probe?.version ?? "not connected"}`);
                pushToast(ok ? "success" : "warning", ok ? t("Copied", "کپی شد") : t("Copy failed", "کپی ناموفق بود"));
              }}>{t("Copy", "کپی")}</button>} />
          </div>
          <p className="hint">{t("Interface typography: Mikhak Variable, bundled locally under the SIL Open Font License. Technical output uses a system monospace stack.",
            "فونت رابط: میخک متغیر، به‌صورت محلی و با مجوز SIL Open Font بسته‌بندی شده است. خروجی‌های فنی از فونت monospace استفاده می‌کنند.")}</p>
        </div>
      )}
    </section>
  );
}
