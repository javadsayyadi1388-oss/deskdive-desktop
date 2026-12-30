import { useEffect, useState } from "react";
import { Icon } from "../icons";
import { controlEngineRecording, queryEngineActivity, redact, redactValue } from "../engine/adapter";
import type { Json, ManagementResult } from "../engine/types";
import {
  filterHistoryRecords,
  paginateItems,
  recordingStatusRecord,
  reportedRecordingActive,
} from "./activity-utils";
import { useApp } from "../state/AppState";

type ActivityTab = "history" | "usage" | "recording";
type UnknownRecord = Record<string, unknown>;
const HISTORY_PAGE_SIZE = 20;

interface HistoryStep {
  action?: string;
  disposition?: string;
  offset_ms?: number;
  display_ref?: number;
  confirmed?: boolean;
  dry_run?: boolean;
}
interface HistoryRecord {
  timestamp_ms?: number;
  session_id?: string;
  generation_id?: number;
  turn_id?: number;
  state?: string;
  elapsed_ms?: number;
  steps?: HistoryStep[];
}
interface UsageRoute {
  role?: string;
  provider?: string;
  model?: string;
  input_tokens?: number;
  cached_tokens?: number;
  output_tokens?: number;
  known_micro_usd?: number;
  has_unknown_pricing?: boolean;
  bytes_avoided?: number;
  decider_calls_saved?: number;
}
interface UsageSummary {
  records?: number;
  input_tokens?: number;
  text_input_tokens?: number;
  image_input_tokens?: number;
  audio_input_tokens?: number;
  cached_tokens?: number;
  output_tokens?: number;
  text_output_tokens?: number;
  audio_output_tokens?: number;
  images_sent?: number;
  frames_skipped?: number;
  decider_calls_saved?: number;
  bytes_avoided?: number;
  known_micro_usd?: number;
  has_unknown_pricing?: boolean;
  by_route?: UsageRoute[];
}

function recordOf(value: unknown): UnknownRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord : {};
}
function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function safeJson(value: unknown): string {
  try { return JSON.stringify(redactValue(value as Json), null, 2).slice(0, 5000); }
  catch { return redact(String(value)).slice(0, 5000); }
}
function formatTokens(value: unknown): string {
  const number = optionalNumber(value);
  return number == null ? "—" : number.toLocaleString();
}
function formatDuration(ms: unknown): string {
  const value = numberOf(ms);
  if (value < 1000) return `${Math.round(value)} ms`;
  const total = Math.round(value / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}
function formatTimestamp(value: unknown): string {
  const timestamp = optionalNumber(value);
  return timestamp == null ? "—" : new Date(timestamp).toLocaleString();
}
function formatUsd(microUsd: unknown): string {
  const value = optionalNumber(microUsd);
  return value == null ? "—" : new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD", maximumFractionDigits: 6,
  }).format(value / 1_000_000);
}
function stateLabel(state: unknown, t: (en: string, fa: string) => string): string {
  const value = String(state ?? "unknown").toLowerCase();
  const labels: Record<string, [string, string]> = {
    ready: ["Ready", "آماده"], listening: ["Listening", "در حال شنیدن"],
    running: ["Running", "در حال اجرا"], paused: ["Paused", "مکث‌شده"],
    reviewing: ["Reviewing", "در حال بررسی"], completed: ["Completed", "تکمیل‌شده"],
    terminated: ["Terminated", "پایان‌یافته"], failed: ["Failed", "ناموفق"],
    cancelled: ["Cancelled", "لغوشده"], blocked: ["Blocked", "مسدود"],
  };
  const pair = labels[value];
  return pair ? t(pair[0], pair[1]) : value.replaceAll("_", " ");
}

export function ActivityDataControls() {
  const { t, bridge, connected, prefs, askConfirm, pushToast } = useApp();
  const [tab, setTab] = useState<ActivityTab>("history");
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<HistoryRecord[] | null>(null);
  const [historyFilter, setHistoryFilter] = useState("");
  const [historyPage, setHistoryPage] = useState(0);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loadedDays, setLoadedDays] = useState<{ history?: number; usage?: number }>({});

  const filteredHistory = history === null ? [] : filterHistoryRecords(history, historyFilter);
  const historyPageCount = Math.max(1, Math.ceil(filteredHistory.length / HISTORY_PAGE_SIZE));
  const visibleHistoryPage = Math.min(historyPage, historyPageCount - 1);
  const visibleHistory = paginateItems(filteredHistory, visibleHistoryPage, HISTORY_PAGE_SIZE);
  const historyRangeStart = filteredHistory.length ? visibleHistoryPage * HISTORY_PAGE_SIZE + 1 : 0;
  const historyRangeEnd = Math.min((visibleHistoryPage + 1) * HISTORY_PAGE_SIZE, filteredHistory.length);
  const [recording, setRecording] = useState<UnknownRecord | null>(null);
  const [recordingActive, setRecordingActive] = useState<boolean | null>(null);
  const [error, setError] = useState("");

  const getRecordingStatus = async (quiet = false) => {
    if (!bridge || !connected) return;
    try {
      const result = await controlEngineRecording({ action: "status" }, prefs.enginePath);
      const data = recordingStatusRecord(result.data);
      const active = reportedRecordingActive(result.data);
      setRecording(data);
      setRecordingActive(active);
      setError("");
    } catch (reason) {
      setRecordingActive(null);
      setRecording(null);
      if (!quiet) setError(redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 600));
    }
  };

  useEffect(() => {
    if (!bridge || !connected) return;
    void getRecordingStatus(true);
    const timer = window.setInterval(() => { void getRecordingStatus(true); }, 5000);
    return () => window.clearInterval(timer);
  }, [bridge, connected, prefs.enginePath]);

  const loadQuery = async (area: "history" | "usage") => {
    setLoading(true);
    setError("");
    try {
      const result = await queryEngineActivity({ area, days }, prefs.enginePath);
      const data = result.data;
      if (area === "history") {
        if (!Array.isArray(data)) throw new Error("Engine history response was not a record array.");
        const records = data
          .filter((item) => Boolean(item && typeof item === "object" && !Array.isArray(item)))
          .map((item) => recordOf(item)) as HistoryRecord[];
        setHistory(records);
        setLoadedDays((prev) => ({ ...prev, history: days }));
        setHistoryPage(0);
      } else {
        const summary = recordOf(data);
        if (!("records" in summary) || !("by_route" in summary)) {
          throw new Error("Engine usage response did not contain the documented summary fields.");
        }
        setUsage(summary as UsageSummary);
        setLoadedDays((prev) => ({ ...prev, usage: days }));
      }
    } catch (reason) {
      setError(redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 600));
    } finally { setLoading(false); }
  };

  const startRecording = () => askConfirm({
    title: t("Start Engine recording?", "ضبط موتور شروع شود؟"),
    body: t("The Engine will begin recording according to its local recording policy. The status indicator is based on the Engine response.",
      "موتور طبق سیاست ضبط محلی خودش ضبط را آغاز می‌کند. نشانگر وضعیت فقط بر اساس پاسخ موتور است."),
    confirmLabel: t("Start recording", "شروع ضبط"),
    cancelLabel: t("Cancel", "انصراف"),
    onConfirm: () => void runRecording("start"),
  });
  const stopRecording = () => askConfirm({
    title: t("Stop Engine recording?", "ضبط موتور متوقف شود؟"),
    body: t("This asks the Engine to stop and finalize its current recording.", "این فرمان از موتور می‌خواهد ضبط فعلی را متوقف و نهایی کند."),
    confirmLabel: t("Stop recording", "توقف ضبط"),
    cancelLabel: t("Cancel", "انصراف"),
    onConfirm: () => void runRecording("stop"),
  });
  const runRecording = async (action: "start" | "stop") => {
    setLoading(true);
    setError("");
    try {
      await controlEngineRecording({ action }, prefs.enginePath);
      await getRecordingStatus(true);
      pushToast("success",
        action === "start" ? t("Recording start accepted", "درخواست شروع ضبط پذیرفته شد") : t("Recording stop accepted", "درخواست توقف ضبط پذیرفته شد"),
        t("The Engine owns the recording state and output.", "وضعیت و خروجی ضبط در اختیار موتور است."));
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 600);
      setError(message);
      pushToast("error", t("Recording operation failed", "عملیات ضبط ناموفق بود"), message);
    } finally { setLoading(false); }
  };

  const activeText = recordingActive === true
    ? t("Recording active", "ضبط فعال است")
    : recordingActive === false
      ? t("Recording idle", "ضبط غیرفعال است")
      : t("Recording status unavailable", "وضعیت ضبط در دسترس نیست");
  const recordingIndicatorClass = recordingActive === true
    ? "recording-indicator is-active"
    : recordingActive === null
      ? "recording-indicator is-unknown"
      : "recording-indicator";
  if (!bridge || !connected) {
    return <div className="activity-data-unavailable"><Icon name="lock" size={18}/><strong>{t("Engine unavailable", "موتور در دسترس نیست")}</strong><p>{t("Connect the Engine to read History, Usage or Recording state.", "برای مشاهده تاریخچه، مصرف یا وضعیت ضبط، موتور را متصل کنید.")}</p></div>;
  }

  return (
    <section className="activity-data-card">
      <header className="activity-data-header">
        <div><strong>{t("Engine activity data", "داده‌های فعالیت موتور")}</strong><p>{t("History and usage are read from the local Engine ledger. Recording remains under Engine policy.", "تاریخچه و مصرف از دفتر ثبت محلی موتور خوانده می‌شوند؛ ضبط تحت سیاست خود موتور است.")}</p></div>
        <span className={recordingIndicatorClass}><i/>{activeText}</span>
      </header>
      <div className="activity-data-tabs">
        {(["history", "usage", "recording"] as ActivityTab[]).map((id) => (
          <button key={id} className={tab === id ? "is-active" : ""} onClick={() => setTab(id)}>
            {id === "history" ? t("History", "تاریخچه") : id === "usage" ? t("Usage", "مصرف") : t("Recording", "ضبط")}
          </button>
        ))}
      </div>
      {error && <p className="note note-error" dir="auto">{error}</p>}
      {tab !== "recording" ? (
        <div className="activity-data-query">
          <label>{t("Range", "بازه")}
            <select value={days} onChange={(e) => { setDays(Number(e.target.value)); setHistory(null); setUsage(null); }}>
              <option value={7}>{t("Last 7 days", "۷ روز گذشته")}</option>
              <option value={30}>{t("Last 30 days", "۳۰ روز گذشته")}</option>
              <option value={90}>{t("Last 90 days", "۹۰ روز گذشته")}</option>
              <option value={180}>{t("Last 180 days", "۱۸۰ روز گذشته")}</option>
              <option value={365}>{t("Last 365 days", "۳۶۵ روز گذشته")}</option>
            </select>
          </label>
          <button className="btn btn-small btn-primary" disabled={loading} onClick={() => void loadQuery(tab)}>
            <Icon name="refresh" size={14}/>{loading ? t("Loading…", "در حال دریافت…") : t("Load", "دریافت")}
          </button>
          {loadedDays[tab] != null && <small>{t(`Loaded range: last ${loadedDays[tab]} days (client-side paging over the bounded Engine response)`, `بازهٔ دریافت‌شده: ${loadedDays[tab]} روز گذشته (صفحه‌بندی محلی روی پاسخ محدود موتور)`)}</small>}
        </div>
      ) : (
        <div className="recording-actions">
          <button className="btn btn-small" disabled={loading} onClick={() => void getRecordingStatus()}><Icon name="refresh" size={14}/>{t("Refresh status", "تازه‌سازی وضعیت")}</button>
          {recordingActive === false ? (
            <button className="btn btn-small btn-primary" disabled={loading} onClick={startRecording}><Icon name="mic" size={13}/>{t("Start recording", "شروع ضبط")}</button>
          ) : recordingActive === true ? (
            <button className="btn btn-small btn-danger" disabled={loading} onClick={stopRecording}><Icon name="stop" size={13}/>{t("Stop recording", "توقف ضبط")}</button>
          ) : (
            <span className="recording-status-warning">{t("Refresh until the Engine reports idle or recording before changing its state.", "تا زمانی که موتور وضعیت idle یا recording را گزارش نکرده، امکان تغییر وضعیت ضبط فعال نمی‌شود.")}</span>
          )}
        </div>
      )}

      {tab === "history" && (
        <div className="activity-history-list">
          {history === null ? (
            <p className="activity-data-empty">{t("Load Engine history to see real sessions and action metadata.", "برای مشاهده نشست‌ها و متادیتای اقدامات واقعی، تاریخچه را دریافت کنید.")}</p>
          ) : history.length === 0 ? (
            <p className="activity-data-empty">{t("No history records were returned for this range.", "برای این بازه سابقه‌ای از موتور دریافت نشد.")}</p>
          ) : (
            <>
              <div className="activity-history-tools">
                <label>
                  <span>{t("Filter Engine history", "فیلتر تاریخچهٔ موتور")}</span>
                  <input
                    type="search"
                    value={historyFilter}
                    onChange={(event) => {
                      setHistoryFilter(event.target.value);
                      setHistoryPage(0);
                    }}
                    placeholder={t("Search state, session, turn or action…", "جست‌وجوی وضعیت، نشست، نوبت یا اقدام…")}
                  />
                </label>
                <small>
                  {filteredHistory.length
                    ? t(
                        `Showing ${historyRangeStart}–${historyRangeEnd} of ${filteredHistory.length} matching records`,
                        `نمایش ${historyRangeStart} تا ${historyRangeEnd} از ${filteredHistory.length} رکورد منطبق`,
                      )
                    : t("No records match this filter.", "رکوردی با این فیلتر منطبق نیست.")}
                </small>
              </div>
              {filteredHistory.length === 0 ? (
                <p className="activity-data-empty">{t("Try another search term or clear the filter.", "عبارت دیگری را جست‌وجو کنید یا فیلتر را پاک کنید.")}</p>
              ) : visibleHistory.map((record, index) => (
                <details className="activity-history-record" key={`${record.session_id || "no-session"}-${record.generation_id ?? 0}-${record.turn_id ?? (historyRangeStart + index)}`}>
                  <summary>
                    <span className="activity-history-state">{stateLabel(record.state, t)}</span>
                    <span className="activity-history-summary">
                      <strong>{formatTimestamp(record.timestamp_ms)}</strong>
                      <small dir="ltr">{record.session_id ? redact(record.session_id).slice(0, 8) : "—"} · {t("Turn", "نوبت")} {record.turn_id ?? "—"}</small>
                    </span>
                    <span className="activity-history-duration">{formatDuration(record.elapsed_ms)}</span>
                    <span className="activity-history-steps">{record.steps?.length ?? 0} {t("steps", "گام")}</span>
                  </summary>
                  <div className="activity-history-detail">
                    <div className="activity-history-meta">
                      <span>{t("Generation", "نسل")}: <code>{record.generation_id ?? "—"}</code></span>
                      <span>{t("Session", "نشست")}: <code dir="ltr">{record.session_id ? redact(record.session_id) : "—"}</code></span>
                    </div>
                    {record.steps?.length ? (
                      <ol>
                        {record.steps.slice(0, 100).map((step, stepIndex) => (
                          <li key={stepIndex}>
                            <strong>{redact(String(step.action ?? "unknown")).replaceAll("_", " ")}</strong>
                            <span>{redact(String(step.disposition ?? "—")).replaceAll("_", " ")}</span>
                            <small>{formatDuration(step.offset_ms)} · {step.confirmed ? t("confirmed", "تأییدشده") : t("not confirmed", "تأییدنشده")} {step.dry_run ? "· dry-run" : ""}</small>
                          </li>
                        ))}
                      </ol>
                    ) : <p>{t("This record contains no step metadata.", "این رکورد متادیتای گام ندارد.")}</p>}
                  </div>
                </details>
              ))}
              {filteredHistory.length > HISTORY_PAGE_SIZE && (
                <nav className="activity-history-pagination" aria-label={t("History pages", "صفحه‌های تاریخچه")}>
                  <button
                    className="btn btn-small"
                    type="button"
                    disabled={visibleHistoryPage === 0}
                    onClick={() => setHistoryPage((page) => Math.max(0, page - 1))}
                  >{t("Previous", "قبلی")}</button>
                  <span>{t(`Page ${visibleHistoryPage + 1} of ${historyPageCount}`, `صفحهٔ ${visibleHistoryPage + 1} از ${historyPageCount}`)}</span>
                  <button
                    className="btn btn-small"
                    type="button"
                    disabled={visibleHistoryPage >= historyPageCount - 1}
                    onClick={() => setHistoryPage((page) => Math.min(historyPageCount - 1, page + 1))}
                  >{t("Next", "بعدی")}</button>
                </nav>
              )}
            </>
          )}
        </div>
      )}

      {tab === "usage" && (
        <div className="activity-usage-view">
          {usage === null
            ? <p className="activity-data-empty">{t("Load Engine usage to see the metrics actually reported by its ledger.", "برای مشاهده معیارهای واقعی دفتر مصرف موتور، داده‌ها را دریافت کنید.")}</p>
            : <>
              <div className="activity-usage-metrics">
                {([
                  [t("Records", "رکوردها"), usage.records],
                  [t("Input tokens", "توکن ورودی"), usage.input_tokens],
                  [t("Cached tokens", "توکن کش‌شده"), usage.cached_tokens],
                  [t("Output tokens", "توکن خروجی"), usage.output_tokens],
                  [t("Images sent", "تصاویر ارسال‌شده"), usage.images_sent],
                  [t("Frames skipped", "فریم‌های ردشده"), usage.frames_skipped],
                ] as const).map(([label, value]) => (
                  <div key={label}><small>{label}</small><strong>{formatTokens(value)}</strong></div>
                ))}
              </div>
              <div className="activity-usage-cost">
                <div><small>{t("KNOWN COST", "هزینهٔ شناخته‌شده")}</small><strong>{formatUsd(usage.known_micro_usd)}</strong></div>
                <p>{usage.has_unknown_pricing === false && typeof usage.known_micro_usd === "number"
                  ? t("All returned records have known pricing.", "قیمت همهٔ رکوردهای گزارش‌شده مشخص است.")
                  : t("Pricing is partly unknown or unreported; the known cost is not the complete total.", "قیمت بخشی نامشخص یا گزارش‌نشده است؛ هزینهٔ شناخته‌شده هزینهٔ کل قطعی نیست.")}</p>
              </div>
              <div className="activity-usage-routes">
                <h3>{t("Usage by provider and role", "مصرف بر اساس ارائه‌دهنده و نقش")}</h3>
                {usage.by_route?.length ? usage.by_route.map((route, index) => (
                  <div className="activity-usage-route" key={`${route.role}-${route.provider}-${route.model}-${index}`}>
                    <div><strong>{route.provider ? redact(route.provider) : "—"}</strong><small>{route.role ? redact(route.role) : "—"} · {route.model ? redact(route.model) : "—"}</small></div>
                    <span>{formatTokens(route.input_tokens)} / {formatTokens(route.output_tokens)} <small>{t("in / out", "ورودی / خروجی")}</small></span>
                    <strong>{route.has_unknown_pricing === false && typeof route.known_micro_usd === "number" ? formatUsd(route.known_micro_usd) : `${formatUsd(route.known_micro_usd)} + ?`}</strong>
                  </div>
                )) : <p className="activity-data-empty">{t("No provider route breakdown was returned.", "تفکیکی برای مسیرهای ارائه‌دهنده برنگشت.")}</p>}
              </div>
            </>}
        </div>
      )}

      {tab === "recording" && (
        <div className="activity-recording-status">
          <span className={recordingIndicatorClass}><i/>{activeText}</span>
          {recording
            ? <pre className="activity-recording-json" dir="auto">{safeJson(recording)}</pre>
            : <p className="activity-data-empty">{t("The Engine has not returned recording status yet.", "موتور هنوز وضعیت ضبط را برنگردانده است.")}</p>}
        </div>
      )}
    </section>
  );
}
