import { useEffect, useMemo, useState } from "react";
import { Icon } from "../icons";
import { controlEngineRecording, queryEngineActivity, redact, redactValue } from "../engine/adapter";
import type { ManagementResult } from "../engine/types";
import { useApp } from "../state/AppState";

type ActivityTab = "history" | "usage" | "recording";

function safeResult(result: ManagementResult): string {
  const clean = result.data ? redactValue(result.data) : result.output;
  try { return JSON.stringify(clean, null, 2).slice(0, 9000); }
  catch { return redact(result.output).slice(0, 9000); }
}

export function ActivityDataControls() {
  const { t, bridge, connected, prefs, askConfirm, pushToast } = useApp();
  const [tab, setTab] = useState<ActivityTab>("history");
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState("");
  const [usage, setUsage] = useState("");
  const [recording, setRecording] = useState("");
  const [recordingActive, setRecordingActive] = useState(false);
  const [error, setError] = useState("");

  const getRecordingStatus = async (quiet = false) => {
    if (!bridge || !connected) return;
    try {
      const result = await controlEngineRecording({ action: "status" }, prefs.enginePath);
      setRecording(safeResult(result));
      const data = (result.data && typeof result.data === "object" ? result.data : {}) as Record<string, unknown>;
      const state = String(data.state ?? data.status ?? "").toLowerCase();
      const active = data.active === true || data.recording === true || state === "recording" || state === "active";
      if (state || typeof data.active === "boolean" || typeof data.recording === "boolean") {
        setRecordingActive(active);
      }
      setError("");
    } catch (reason) {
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
      const output = safeResult(result);
      if (area === "history") setHistory(output);
      else setUsage(output);
    } catch (reason) {
      setError(redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 600));
    } finally { setLoading(false); }
  };

  const startRecording = () => askConfirm({
    title: t("Start Engine recording?", "ضبط موتور شروع شود؟"),
    body: t("The Engine will begin recording according to its local recording policy. The recording indicator will stay visible while the Engine reports that recording is active.",
      "موتور طبق سیاست ضبط محلی خودش ضبط را آغاز می‌کند. تا وقتی موتور فعال‌بودن ضبط را گزارش کند، نشانگر ضبط نمایش داده می‌شود."),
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
      const result = await controlEngineRecording({ action }, prefs.enginePath);
      setRecording(safeResult(result));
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

  const activeText = recordingActive ? t("Recording active", "ضبط فعال است") : t("Not reported as recording", "موتور فعال‌بودن ضبط را گزارش نمی‌کند");
  if (!bridge || !connected) {
    return <div className="activity-data-unavailable"><Icon name="lock" size={18}/><strong>{t("Engine unavailable", "موتور در دسترس نیست")}</strong><p>{t("Connect the Engine to read History, Usage or Recording state.", "برای مشاهده تاریخچه، مصرف یا وضعیت ضبط، موتور را متصل کنید.")}</p></div>;
  }
  return (
    <section className="activity-data-card">
      <header className="activity-data-header">
        <div><strong>{t("Engine activity data", "داده‌های فعالیت موتور")}</strong><p>{t("Read-only history and usage, plus the Engine recording lifecycle.", "تاریخچه و مصرف فقط‌خواندنی، به‌علاوه چرخه ضبط موتور.")}</p></div>
        <span className={recordingActive ? "recording-indicator is-active" : "recording-indicator"}><i/>{activeText}</span>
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
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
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
        </div>
      ) : (
        <div className="recording-actions">
          <button className="btn btn-small" disabled={loading} onClick={() => void getRecordingStatus()}><Icon name="refresh" size={14}/>{t("Refresh status", "تازه‌سازی وضعیت")}</button>
          {!recordingActive
            ? <button className="btn btn-small btn-primary" disabled={loading} onClick={startRecording}><Icon name="circle" size={13}/>{t("Start recording", "شروع ضبط")}</button>
            : <button className="btn btn-small btn-danger" disabled={loading} onClick={stopRecording}><Icon name="square" size={13}/>{t("Stop recording", "توقف ضبط")}</button>}
        </div>
      )}
      <pre className="activity-data-output" dir="auto">{tab === "history" ? history || t("Load Engine history to see returned events and sessions.", "برای مشاهده نشست‌ها و رویدادها، تاریخچه موتور را دریافت کنید.") : tab === "usage" ? usage || t("Load Engine usage to see the metrics actually reported by the Engine.", "برای مشاهده آمار گزارش‌شده توسط موتور، داده مصرف را دریافت کنید.") : recording || t("The Engine has not returned recording status yet.", "موتور هنوز وضعیت ضبط را برنگردانده است.")}</pre>
    </section>
  );
}
