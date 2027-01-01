import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, EngineEmpty, EmptyState, PageHead, Row, Switch, Tabs, checkLabel, checkTone, cx } from "../components/ui";
import { EngineBadge } from "../components/shell";
import { CONNECT_HOSTS, ENGINE_DOCS, ENGINE_RELEASES, ENGINE_REPO, GUI_VERSION, AUDIT_RELEASE, runEngineTask, stopEngineTask, openDynamicNotch, redact, redactValue, type ConnectHost } from "../engine/adapter";
import { bytes, copyText, downloadText, formatClock, formatDateTime, formatDuration, safeFileStamp } from "../engine/format";
import { Icon } from "../icons";
import { ROUTE_META, tabParam, type Route } from "../routes";
import { COMMAND_LINES, useApp, type RunRecord } from "../state/AppState";
import { ProviderManagement, CredentialManagement } from "./ProviderManagement";
import { ActivityDataControls } from "./ActivityDataControls";
import { MemoryManagement } from "./MemoryManagement";
import { VoiceManagement } from "./VoiceManagement";
import { EngineRuntimeSettingsPanel } from "./EngineRuntimeSettings";
import type { EngineCommandKind, EngineTaskMode, EngineTaskOutcome } from "../engine/types";
import { UnsupportedNotice } from "./Unsupported";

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
  const { t, connected, probe, probing, history, navigate, setOnboardingOpen, prefs, pushToast } = useApp();
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<EngineTaskMode>("run");
  const [busy, setBusy] = useState(false);
  const [stopPending, setStopPending] = useState(false);
  const [outcome, setOutcome] = useState<EngineTaskOutcome | null>(null);
  const [resultMeta, setResultMeta] = useState("");
  const [resultText, setResultText] = useState("");
  const busyRef = useRef(false);

  const openNotch = () => {
    void openDynamicNotch().catch((error) =>
      pushToast("error", t("Could not open Dynamic Notch", "بازکردن نوار ناموفق بود"),
        error instanceof Error ? error.message : String(error)));
  };

  const submitTask = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = prompt.trim();
    if (!text || busyRef.current) return;
    if (!connected) {
      pushToast("warning", t("Engine not connected", "موتور متصل نیست"),
        t("Finish setup before submitting a task.", "پیش از ارسال کار، راه‌اندازی موتور را کامل کنید."));
      setOnboardingOpen(true);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setStopPending(false);
    setOutcome(null);
    setResultMeta("");
    setResultText(t("The request is being sent to DeskDive Engine. Waiting for its response…",
      "درخواست در حال ارسال به موتور DeskDive است؛ منتظر پاسخ آن هستیم…"));
    try {
      const result = await runEngineTask(text, mode, prefs.enginePath);
      setOutcome(result.outcome);
      setResultMeta(`${result.mode} · ${result.topology} · ${result.turnsExecuted} turn(s) · ${result.effectsCount} effect(s)${result.dispositions.length ? ` (${result.dispositions.join(", ")})` : ""}`);
      const safeOutput = redact(result.text || result.speech || "").slice(0, 5000);
      setResultText(safeOutput || ({
        completed: t("Engine reported successful completion.", "موتور تکمیل موفق کار را گزارش کرد."),
        planned: t("Engine returned a plan; no completed action is claimed.", "موتور برنامه‌ای ارائه کرد؛ اجرای کار تأیید نشده است."),
        applied_unverified: t("Engine applied a change but could not verify its result.", "موتور تغییری اعمال کرد اما نتیجه را تأیید نکرد."),
        cancelled: t("Engine cancelled the task.", "موتور کار را لغو کرد."),
        failed: t("Engine reported that the task failed.", "موتور ناموفق بودن کار را گزارش کرد."),
        stopped: t("Engine stopped the task.", "موتور کار را متوقف کرد."),
      } satisfies Record<EngineTaskOutcome, string>)[result.outcome]);
      setPrompt("");
    } catch (error) {
      setOutcome(null);
      const message = redact(error instanceof Error ? error.message : String(error)).slice(0, 1800);
      setResultText(message);
      pushToast("error", t("Task request failed", "درخواست کار ناموفق بود"), message);
    } finally {
      busyRef.current = false;
      setBusy(false);
      setStopPending(false);
    }
  };

  const stopTask = async () => {
    if (stopPending) return;
    setStopPending(true);
    try {
      const stop = await stopEngineTask(prefs.enginePath);
      setResultText(stop.ipcConnected === false
        ? t("No active Engine session answered; held inputs were released locally.", "هیچ نشست فعال موتوری پاسخ نداد؛ ورودی‌های نگه‌داشته به‌صورت محلی رها شدند.")
        : t("Stop was sent to the Engine session; held inputs are released.", "توقف به نشست موتور ارسال شد؛ ورودی‌های نگه‌داشته رها می‌شوند."));
      if (!busyRef.current) setStopPending(false);
    } catch (error) {
      const message = redact(error instanceof Error ? error.message : String(error)).slice(0, 1200);
      setStopPending(false);
      pushToast("error", t("Could not stop the task", "توقف کار ناموفق بود"), message);
    }
  };

  const outcomeLabel: Record<EngineTaskOutcome, string> = {
    completed: t("Completed", "تکمیل شد"),
    planned: t("Plan returned", "برنامه ارائه شد"),
    applied_unverified: t("Applied · unverified", "اعمال شد · تأییدنشده"),
    cancelled: t("Cancelled", "لغو شد"),
    failed: t("Failed", "ناموفق"),
    stopped: t("Stopped", "متوقف شد"),
  };
  return (
    <section className="page workspace-home">
      <header className="workspace-home-heading">
        <div>
          <div className="workspace-eyebrow"><span/>DESKDIVE / WORKSPACE 01</div>
          <h1>{t("Workspace", "فضای کاری")}</h1>
          <p>{t("A focused surface for real Engine tasks, live context and recent activity.",
            "محیطی متمرکز برای اجرای واقعی کارها، وضعیت موتور و فعالیت‌های اخیر.")}</p>
        </div>
        <div className="workspace-home-heading-status">
          <EngineBadge/>
          {connected && probe?.version && <code dir="ltr">{probe.version}</code>}
        </div>
      </header>

      <div className="workspace-home-grid">
        <section className="workspace-command-surface" aria-labelledby="workspace-command-title">
          <header className="workspace-surface-heading">
            <div className="workspace-command-mark"><Icon name="command" size={19}/></div>
            <div>
              <span className="workspace-eyebrow">{t("COMMAND SURFACE", "سطح فرمان")}</span>
              <h2 id="workspace-command-title">{t("What should DeskDive do?", "DeskDive چه کاری انجام دهد؟")}</h2>
            </div>
            <kbd dir="ltr">Ctrl + Alt + G</kbd>
          </header>
          <form onSubmit={submitTask} className="workspace-task-form">
            <label htmlFor="workspace-task-prompt">{t("Task request", "درخواست کار")}</label>
            <textarea
              id="workspace-task-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={t("Describe the task you want the Engine to perform…",
                "کاری را که می‌خواهی موتور انجام دهد توضیح بده…")}
              rows={5}
              maxLength={8192}
              disabled={busy}
            />
            <div className="workspace-task-form-footer">
              <small>{t("Engine v0.6 takes the prompt as a CLI argument, so it is visible in the local process list while the task runs. Do not paste secrets into a task. Boundaries in config v3 and instant physical takeover remain in control.",
                "موتور v0.6 درخواست را به‌صورت آرگومان فرمان می‌گیرد، پس هنگام اجرا در فهرست فرایندهای محلی دیده می‌شود. رازها را در متن کار نگذارید. مرزهای پیکربندی v3 و توقف فیزیکی فوری برقرار می‌مانند.")}</small>
              <label>
                <span className="sr-only">{t("Task mode", "حالت کار")}</span>
                <select value={mode} onChange={(event) => setMode(event.target.value as EngineTaskMode)} disabled={busy} aria-label={t("Task mode", "حالت کار")}>
                  <option value="run">{t("Run — act on the desktop", "اجرا — اقدام روی دسکتاپ")}</option>
                  <option value="plan">{t("Plan — observe only, no input", "برنامه — فقط مشاهده، بدون ورودی")}</option>
                  <option value="guide">{t("Guide — overlays only, no input", "راهنما — فقط پوشش، بدون ورودی")}</option>
                </select>
              </label>
              <div>
                <button type="button" className="btn btn-small btn-ghost" onClick={openNotch}>
                  <Icon name="panelRight" size={15}/>{t("Open global Notch", "بازکردن نوار سراسری")}
                </button>
                <button type="submit" className="btn btn-primary" disabled={!prompt.trim() || busy || !connected}>
                  <Icon name="send" size={16}/>{busy ? t("Waiting for Engine…", "در انتظار موتور…") : t("Send task", "ارسال کار")}
                </button>
              </div>
            </div>
          </form>

          {(busy || outcome || resultText) && (
            <section className="workspace-task-result" aria-live="polite">
              <div className="workspace-task-result-head">
                <strong>{t("Engine response", "پاسخ موتور")}</strong>
                {busy
                  ? <Badge tone="warning">{t("Awaiting Engine", "در انتظار موتور")}</Badge>
                  : outcome && <Badge tone={outcome === "completed" ? "success" : outcome === "failed" ? "error" : "warning"}>{outcomeLabel[outcome]}</Badge>}
              </div>
              {resultMeta && <code dir="ltr" className="workspace-session-id">{resultMeta}</code>}
              {resultText && <p dir="auto">{resultText}</p>}
              {busy && (
                <button type="button" className="btn btn-small btn-danger" disabled={stopPending} onClick={() => void stopTask()}>
                  <Icon name="stop" size={13}/>
                  {stopPending ? t("Stop requested…", "درخواست توقف…") : t("Stop task", "توقف کار")}
                </button>
              )}
            </section>
          )}
        </section>

        <aside className="workspace-context-stack">
          <section className="workspace-context-card">
            <div className="workspace-context-card-heading">
              <span className="workspace-eyebrow">{t("ENGINE", "موتور")}</span>
              <Icon name="models" size={17}/>
            </div>
            <strong>{probing && !probe ? t("Checking Engine…", "در حال بررسی موتور…")
              : connected ? t("Engine found", "موتور پیدا شد") : t("Not connected", "متصل نیست")}</strong>
            <p>{probing && !probe
              ? t("Probing the local Engine; no state is assumed yet.", "در حال بررسی موتور محلی؛ هنوز وضعیتی فرض نشده است.")
              : connected
                ? t("The pinned local Engine answered. Tasks run one-shot against config v3; there is no daemon in Engine v0.6.", "موتور محلیِ پین‌شده پاسخ داد. کارها به‌صورت تک‌مرحله‌ای با پیکربندی v3 اجرا می‌شوند؛ در موتور v0.6 دیمنی وجود ندارد.")
                : (probe?.message ?? t("Complete setup to connect the local Engine.", "برای اتصال موتور محلی، راه‌اندازی را کامل کنید."))}</p>
            {probe?.version && <code dir="ltr">{probe.version}</code>}
            {!connected && !probing && <button className="btn btn-small" onClick={() => setOnboardingOpen(true)}>{t("Setup engine", "راه‌اندازی موتور")}</button>}
          </section>

          <section className="workspace-context-card">
            <div className="workspace-context-card-heading">
              <span className="workspace-eyebrow">{t("STOP", "توقف")}</span>
              <Icon name="stop" size={17}/>
            </div>
            <strong>{t("Instant takeover", "کنترل فوری")}</strong>
            <p>{t("Moving your mouse or pressing a key stops automation immediately. This button sends deskdive stop to any active Engine session and releases held inputs.",
              "حرکت موس یا فشردن کلید، خودکارسازی را بلافاصله متوقف می‌کند. این دکمه deskdive stop را به نشست فعال موتور می‌فرستد و ورودی‌های نگه‌داشته را رها می‌کند.")}</p>
            <button type="button" className="btn btn-small btn-danger" disabled={stopPending || !connected} onClick={() => void stopTask()}>
              {stopPending ? t("Stop requested…", "درخواست توقف…") : t("Stop Engine session", "توقف نشست موتور")}
            </button>
          </section>

          <section className="workspace-context-card workspace-notch-card">
            <div className="workspace-context-card-heading">
              <span className="workspace-eyebrow">{t("GLOBAL COMMAND BAR", "نوار فرمان سراسری")}</span>
              <Icon name="panelRight" size={17}/>
            </div>
            <strong>{t("Dynamic Notch", "نوار هوشمند")}</strong>
            <p>{t("A separate topmost window that stays outside the main workspace.",
              "پنجره‌ای مستقل و همیشه‌رو که بیرون از محیط اصلی باقی می‌ماند.")}</p>
            <button type="button" className="btn btn-small" onClick={openNotch}>{t("Open Notch", "بازکردن نوار")}</button>
          </section>
        </aside>
      </div>

      <div className="workspace-home-bottom">
        <section className="workspace-home-panel">
          <div className="workspace-home-panel-heading">
            <div>
              <span className="workspace-eyebrow">{t("LOCAL DESKTOP COMMANDS", "فرمان‌های محلی دسکتاپ")}</span>
              <h2>{t("Recent activity", "فعالیت اخیر")}</h2>
            </div>
            <button className="btn btn-small btn-ghost" onClick={() => navigate("activity")}>{t("View all", "مشاهدهٔ همه")}</button>
          </div>
          <RunList runs={history} limit={5}/>
        </section>
        <section className="workspace-home-panel">
          <div className="workspace-home-panel-heading">
            <div>
              <span className="workspace-eyebrow">{t("WORKSPACES", "فضاهای کاری")}</span>
              <h2>{t("Open a workspace", "بازکردن فضای کاری")}</h2>
            </div>
          </div>
          <div className="workspace-shortcut-grid">
            {([
              ["live", "monitor", t("Live desktop", "دسکتاپ زنده"), t("Observation and displays", "مشاهده و نمایشگرها")],
              ["models", "models", t("Models & Voice", "مدل‌ها و صدا"), t("Providers and speech", "ارائه‌دهنده‌ها و گفتار")],
              ["connect", "integrations", t("Connections", "اتصالات"), t("Hosts and MCP", "میزبان‌ها و MCP")],
            ] as const).map(([route, icon, title, detail]) => (
              <button key={route} className="workspace-shortcut" onClick={() => navigate(route)}>
                <Icon name={icon} size={18}/>
                <span><strong>{title}</strong><small>{detail}</small></span>
                <Icon name="external" size={15}/>
              </button>
            ))}
          </div>
        </section>
      </div>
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
      <p className="hint">{t("Desktop-local preview only. These values are not sent to the Engine and do not change its real pointer ring.",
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
    <section className="page live-workspace">
      <PageHead title={t(meta.titleEn, meta.titleFa)} desc={t(meta.descEn, meta.descFa)} actions={<EngineBadge />} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "desktop", en: "Live desktop", fa: "دسکتاپ زنده" },
        { id: "pointer", en: "Pointer studio", fa: "استودیوی اشاره‌گر" },
      ]} />
      {tab === "pointer" ? <PointerStudio /> : !connected ? <EngineEmpty /> : (
        <div className="live-observation-stack">
          <UnsupportedNotice
            titleEn="No desktop snapshot in Engine v0.6 Desktop bridge"
            titleFa="تصویر دسکتاپ در پل Desktop موتور v0.6 نیست"
            bodyEn="Engine v0.6.0-rc1 removed the local IPC observation Desktop used for snapshots. Observation still exists inside Engine sessions and as the MCP desktop_observe tool for connected coding agents, but Desktop does not spawn a general MCP session of its own, so it cannot show a live frame here. Use Activity → Sessions to record a one-shot MP4 instead. Capture readiness below is what doctor actually probed."
            bodyFa="موتور v0.6.0-rc1 مشاهدهٔ IPC محلی را که Desktop برای تصویر لحظه‌ای استفاده می‌کرد حذف کرده است. مشاهده همچنان داخل نشست‌های موتور و به‌صورت ابزار MCP با نام desktop_observe برای عامل‌های کدنویسی متصل وجود دارد، اما Desktop نشست عمومی MCP خودش را اجرا نمی‌کند، پس نمی‌تواند اینجا قاب زنده نشان دهد. به‌جای آن از «فعالیت ← نشست‌ها» ضبط تک‌مرحله‌ای MP4 بگیرید. آمادگی ضبط در ادامه همان چیزی است که doctor واقعاً آزموده است."
          />
          <section className="live-health-panel">
            <div className="live-health-heading">
              <div>
                <span className="workspace-eyebrow">{t("ENGINE HEALTH", "سلامت موتور")}</span>
                <strong>{t("Display and capture readiness", "آمادگی نمایش و ضبط")}</strong>
              </div>
              <button className="btn btn-small" disabled={busy} onClick={async () => {
                setBusy(true);
                try { await runKind("doctor"); }
                finally { setBusy(false); }
              }}>
                <Icon name="refresh" size={14}/>{t("Refresh report", "تازه‌سازی گزارش")}
              </button>
            </div>
            <div className="list">
              {([
                ["monitor", t("Graphical display", "نمایش گرافیکی"), facts.display],
                ["eye", t("Screen capture probe", "آزمون ضبط صفحه"), facts.capture],
                ["wave", t("Audio", "صدا"), facts.audio],
                ["terminal", "ffmpeg", facts.ffmpeg],
              ] as const).map(([icon, label, fact]) => (
                <Row key={label} icon={icon} title={label} detail={<span dir="auto">{fact.detail}</span>}
                  end={<Badge tone={checkTone(fact.state)}>{checkLabel(fact.state, t("en", "fa") === "fa" ? "fa" : "en")}</Badge>} />
              ))}
            </div>
            {doctorAt && <span className="hint">{t("Last health report", "آخرین گزارش سلامت")}: {formatDateTime(doctorAt)}</span>}
          </section>
        </div>
      )}
    </section>
  );
}

/* ------------------------------ Models & Voice ----------------------------- */
export function ModelsVoice() {
  const { t, lang, connected, facts, runKind } = useApp();
  const [tab, setTab] = useTab("models", "models");
  const meta = head("models");
  const [busy, setBusy] = useState(false);

  return (
    <section className="page">
      <PageHead title={t(meta.titleEn, meta.titleFa)} desc={t(meta.descEn, meta.descFa)} actions={<EngineBadge />} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { id: "models", en: "Routing", fa: "مسیریابی" },
        { id: "providers", en: "Providers", fa: "ارائه‌دهندگان" },
        { id: "credentials", en: "Credentials", fa: "اعتبارنامه‌ها" },
        { id: "voice", en: "Voice", fa: "صدا" },
      ]} />
      {tab === "providers" ? <ProviderManagement /> : tab === "credentials" ? <CredentialManagement /> : tab === "voice" ? (
        <VoiceManagement />
      ) : !connected ? <EngineEmpty /> : (
        <div>
          <div className="list">
            <Row icon="models" title={t("Config v3", "پیکربندی v3")}
              detail={<span dir="auto">{facts.config.detail}</span>}
              end={<Badge tone={checkTone(facts.config.state)}>{checkLabel(facts.config.state, lang)}</Badge>} />
            <Row icon="lock" title={t("Credentials", "اعتبارنامه‌ها")}
              detail={<span dir="auto">{facts.credentials.detail}</span>}
              end={<Badge tone={checkTone(facts.credentials.state)}>{checkLabel(facts.credentials.state, lang)}</Badge>} />
          </div>
          <p className="hint">{t("Engine v0.6 routes by topology in deskdive.toml version = 3: brain_only (one HTTP vision model), split (brain + actor), full_duplex (realtime voice/vision) or hybrid. Doctor reports config and credential presence only — it does not list providers, models or roles, so Desktop does not invent a role table.",
            "موتور v0.6 در deskdive.toml با version = 3 بر اساس توپولوژی مسیریابی می‌کند: brain_only (یک مدل بینایی HTTP)، split (مغز + عامل)، full_duplex (صدا/بینایی بلادرنگ) یا hybrid. گزارش doctor فقط وضعیت پیکربندی و حاضر بودن اعتبارنامه را می‌گوید و ارائه‌دهنده، مدل یا نقش فهرست نمی‌کند؛ پس Desktop جدول نقش جعل نمی‌کند.")}</p>
          <div className="btn-row">
            <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await runKind("doctor_auth"); setBusy(false); }}>
              <Icon name="refresh" size={15} />{t("Check config & credentials (doctor --auth)", "بررسی پیکربندی و اعتبارنامه (doctor --auth)")}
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
  const [loading, setLoading] = useState(false);
  const [lastStop, setLastStop] = useState("");

  const stop = () => {
    if (loading) return;
    askConfirm({
      title: t("Stop active Engine session?", "نشست فعال موتور متوقف شود؟"),
      body: t("This runs deskdive stop: an active session is halted over local IPC and held inputs are released. If no session answers, the Engine still releases local inputs. Moving your mouse or pressing a key also takes over instantly.",
        "این کار deskdive stop را اجرا می‌کند: نشست فعال از طریق IPC محلی متوقف و ورودی‌های نگه‌داشته رها می‌شوند. اگر نشستی پاسخ ندهد، موتور همچنان ورودی‌های محلی را رها می‌کند. حرکت موس یا فشردن کلید هم بلافاصله کنترل را برمی‌گرداند."),
      confirmLabel: t("Stop session", "توقف نشست"),
      cancelLabel: t("Cancel", "انصراف"),
      onConfirm: async () => {
        setLoading(true);
        try {
          const result = await stopEngineTask(prefs.enginePath);
          const message = result.ipcConnected === false
            ? t("No active session answered; held inputs released locally.", "نشست فعالی پاسخ نداد؛ ورودی‌های نگه‌داشته به‌صورت محلی رها شدند.")
            : t("Engine session stopped; held inputs released.", "نشست موتور متوقف شد؛ ورودی‌های نگه‌داشته رها شدند.");
          setLastStop(message + (result.heldAfter !== null ? ` held_after=${result.heldAfter}` : ""));
          pushToast(result.ok ? "success" : "error", message);
        } catch (error) {
          const message = redact(error instanceof Error ? error.message : String(error)).slice(0, 500);
          setLastStop(message);
          pushToast("error", t("Stop failed", "توقف ناموفق بود"), message);
        } finally {
          setLoading(false);
        }
      },
    });
  };

  return (
    <div className="session-controls">
      <div className="session-controls-head">
        <div>
          <strong>{t("Engine session", "نشست موتور")}</strong>
          <p>{t("Engine v0.6 has no daemon and no pause/resume/reset or live status API for Desktop. Sessions start one-shot (task, agent or MCP) and stop instantly on physical takeover or deskdive stop.",
            "موتور v0.6 دیمن ندارد و برای Desktop API مکث/ادامه/بازنشانی یا وضعیت زنده ندارد. نشست‌ها تک‌مرحله‌ای شروع می‌شوند (کار، عامل یا MCP) و با کنترل فیزیکی یا deskdive stop بلافاصله متوقف می‌شوند.")}</p>
        </div>
        <div className="session-controls-status">
          <Badge tone={connected ? "success" : "neutral"}>
            {connected ? t("Engine found", "موتور پیدا شد") : t("Unavailable", "در دسترس نیست")}
          </Badge>
        </div>
      </div>
      {lastStop && <p className="note" dir="auto">{lastStop}</p>}
      <div className="btn-row session-controls-actions">
        <button className="btn btn-danger" onClick={stop} disabled={loading || !bridge || !connected}>
          <Icon name="stop" size={14} />
          {loading ? t("Stopping…", "در حال توقف…") : t("Stop Engine session", "توقف نشست موتور")}
        </button>
      </div>
    </div>
  );
}

export function Activity() {
  const { t, history } = useApp();
  const [tab, setTab] = useTab("activity", "sessions");
  const meta = head("activity");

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
        <UnsupportedNotice
          titleEn="No event stream in Engine v0.6"
          titleFa="جریان رویداد در موتور v0.6 نیست"
          bodyEn="Engine v0.6.0-rc1 removed the events command and the session-event IPC Desktop streamed. There is no supported live event feed to show, so Desktop does not simulate one. Commands run from this window are listed under Sessions."
          bodyFa="موتور v0.6.0-rc1 فرمان events و IPC رویداد نشست را که Desktop پخش می‌کرد حذف کرده است. خوراک زندهٔ رویداد پشتیبانی‌شده‌ای برای نمایش وجود ندارد، پس Desktop آن را شبیه‌سازی نمی‌کند. فرمان‌های اجراشده از این پنجره زیر «نشست‌ها» فهرست شده‌اند."
        />
      )}
      {tab === "memory" && <MemoryManagement />}
    </section>
  );
}

/* --------------------------------- Connect -------------------------------- */
const HOST_LABELS: Record<ConnectHost, [string, string]> = {
  "claude-code": ["Claude Code", "Claude Code"],
  codex: ["Codex", "Codex"],
  "gemini-cli": ["Gemini CLI", "Gemini CLI"],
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
  { kind: "stop", en: "Stop Engine session", fa: "توقف نشست موتور" },
  { kind: "mcp_config", en: "Print MCP config", fa: "چاپ پیکربندی MCP" },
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
          <p className="note">{t("Registration status is unknown: Engine v0.6 has no host-status read API, so Desktop cannot verify current registration after a restart. Badges below show only the last operation run from this window, with the config file path the Engine reported. The six MCP tools (desktop_observe, desktop_act, overlay_annotate, session_status, session_resume, session_stop) are for the connected coding agent; Desktop never spawns a general MCP session of its own.",
            "وضعیت ثبت نامشخص است: موتور v0.6 API خواندن وضعیت میزبان ندارد، پس Desktop نمی‌تواند ثبت فعلی را بعد از راه‌اندازی دوباره تأیید کند. نشان‌های زیر فقط آخرین عملیات همین پنجره‌اند، همراه مسیر فایل پیکربندی که موتور گزارش کرده است. شش ابزار MCP ‏(desktop_observe، desktop_act، overlay_annotate، session_status، session_resume، session_stop) برای عامل کدنویسی متصل‌اند؛ Desktop نشست عمومی MCP خودش را اجرا نمی‌کند.")}</p>
          <div className="list">
            {CONNECT_HOSTS.map((host) => {
              const last = history.find((r) => r.kind === `connect:${host}` || r.kind === `disconnect:${host}`);
              const lastWasDisconnect = last?.kind.startsWith("disconnect:");
              return (
                <Row key={host} icon="integrations" title={HOST_LABELS[host][0]}
                  detail={<span className="mono" dir="ltr">deskdive connect / disconnect {host}</span>}
                  end={<>
                    {last && <Badge tone={last.ok ? "success" : "error"}>{last.ok
                      ? lastWasDisconnect ? t("Last action: disconnect", "آخرین عملیات: قطع اتصال") : t("Last action: connect", "آخرین عملیات: اتصال")
                      : t("Last action failed", "آخرین عملیات ناموفق")} · {formatDateTime(last.at)}</Badge>}
                    <button className="btn btn-small" disabled={!connected || busy !== null} onClick={() => askConnect(host)}>
                      {busy === host ? t("Working…", "در حال انجام…") : t("Connect", "وصل کن")}
                    </button>
                    <button className="btn btn-small btn-ghost" disabled={!connected || busy !== null} onClick={() => askDisconnect(host)}>
                      {t("Disconnect", "قطع اتصال")}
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
    pushToast("success", t("Redacted diagnostics exported", "عیب‌یابی پاک‌سازی‌شده بیرون داده شد"), bytes(new TextEncoder().encode(text).length));
  };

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
            <Row icon="safety" title={t("Engine policy is authoritative", "سیاست موتور مرجع است")}
              detail={t("Boundaries live in Engine config v3 ([boundaries] private_apps, blocked_apps, blocked_regions) and apply when the next session starts. There are no confirmation popups or implicit password-manager lockouts in v0.6 — list restricted apps explicitly. Desktop does not offer local safety presets that pretend to change Engine policy.",
                "مرزها در پیکربندی v3 موتور هستند ([boundaries] با private_apps، blocked_apps، blocked_regions) و از نشست بعدی اعمال می‌شوند. در v0.6 پنجرهٔ تأیید یا قفل ضمنی مدیر رمز وجود ندارد — برنامه‌های محدود را صریح فهرست کنید. Desktop پیش‌تنظیم محلیِ ایمنی که وانمود کند سیاست موتور را تغییر می‌دهد ارائه نمی‌کند.")}
              end={<button className="btn btn-small" onClick={() => setTab("settings")}>{t("Engine settings (config v3)", "تنظیمات موتور (پیکربندی v3)")}</button>} />
            <Row icon="shieldCheck" title={t("Task modes", "حالت‌های کار")}
              detail={t("Run acts on the desktop; Plan observes without injecting input; Guide renders overlays only. The default comes from [control] task_kind in config v3 and can be chosen per task on Home.",
                "حالت Run روی دسکتاپ اقدام می‌کند؛ Plan بدون تزریق ورودی مشاهده می‌کند؛ Guide فقط پوشش نمایش می‌دهد. پیش‌فرض از [control] task_kind در پیکربندی v3 می‌آید و برای هر کار در خانه قابل انتخاب است.")} />
          </div>
          <h2 className="section-title">{t("Boundaries", "مرزها")}</h2>
          <div className="list">
            <Row icon="lock" title={t("No shell, allowlisted commands only", "بدون shell، فقط فرمان‌های مجاز")}
              detail={<span className="mono" dir="ltr">--version · --help · --json doctor [--auth] · --json self-check · --json stop · mcp --print-config · connect/disconnect &lt;host&gt; · --json run|plan|guide -t &lt;task&gt; · --json record (typed)</span>} />
            <Row icon="eye" title={t("Physical takeover wins", "توقف فیزیکی برنده است")}
              detail={t("Moving your mouse or pressing a key cancels queued work and releases held inputs immediately; deskdive stop and the HUD Stop do the same. There is no confirmation popup to dismiss.", "حرکت موس یا فشردن کلید، کار در صف را لغو و ورودی‌های نگه‌داشته را بلافاصله رها می‌کند؛ deskdive stop و دکمهٔ Stop در HUD هم همین کار را می‌کنند. پنجرهٔ تأییدی برای بستن وجود ندارد.")} />
            <Row icon="shieldCheck" title={t("Secrets are redacted before display", "رازها قبل از نمایش پاک‌سازی می‌شوند")}
              detail={t("Known token/key shapes are stripped from output before display or export; still review exports before sharing.", "شکل‌های شناخته‌شدهٔ توکن و کلید قبل از نمایش یا صدور حذف می‌شوند؛ با این حال قبل از اشتراک، خروجی را بررسی کنید.")} />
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
        <>
          <EngineRuntimeSettingsPanel />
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
        </>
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
