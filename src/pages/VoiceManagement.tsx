import { useCallback, useEffect, useState } from "react";
import { Icon } from "../icons";
import { manageEngineVoice, redact } from "../engine/adapter";
import type { ManagementResult } from "../engine/types";
import { useApp } from "../state/AppState";

interface MicrophoneInfo { id: string; name: string; }
interface MicrophoneList { microphones?: MicrophoneInfo[]; }
interface MicrophoneTest {
  device?: MicrophoneInfo;
  sample_rate_hz?: number;
  packets?: number;
  peak?: number;
  status?: "no_packets" | "stalled" | "silent" | "active";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function VoiceManagement() {
  const { t, bridge, connected, prefs, pushToast } = useApp();
  const [devices, setDevices] = useState<MicrophoneInfo[]>([]);
  const [selected, setSelected] = useState("");
  const [loadingList, setLoadingList] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<MicrophoneTest | null>(null);
  const [loaded, setLoaded] = useState(false);

  const loadDevices = useCallback(async () => {
    if (!bridge || !connected) return;
    setLoadingList(true);
    setError("");
    try {
      const result: ManagementResult = await manageEngineVoice({ action: "list" }, prefs.enginePath);
      const data = asRecord(result.data) as MicrophoneList;
      if (!Array.isArray(data.microphones)) throw new Error("Engine microphone response did not contain the documented device list.");
      const next = Array.isArray(data.microphones)
        ? data.microphones.filter((item): item is MicrophoneInfo =>
            Boolean(item && typeof item.id === "string" && typeof item.name === "string"))
        : [];
      setDevices(next);
      setSelected((current) => next.some((device) => device.id === current) ? current : "");
      setReport(null);
      setLoaded(true);
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 600);
      setError(message);
      setDevices([]);
    } finally {
      setLoadingList(false);
    }
  }, [bridge, connected, prefs.enginePath]);

  useEffect(() => { void loadDevices(); }, [loadDevices]);

  const testMicrophone = async () => {
    if (!bridge || !connected || testing) return;
    setTesting(true);
    setError("");
    setReport(null);
    try {
      const result: ManagementResult = await manageEngineVoice({
        action: "test",
        device: selected || null,
      }, prefs.enginePath);
      const reportData = asRecord(result.data) as MicrophoneTest;
      if (!reportData.status || !["no_packets", "stalled", "silent", "active"].includes(reportData.status)) {
        throw new Error("Engine microphone test did not return a documented status.");
      }
      setReport(reportData);
      pushToast("success", t("Microphone test completed", "آزمون میکروفون انجام شد"),
        t("DeskDive Engine returned a local audio diagnostic. No recording was saved or uploaded.",
          "موتور DeskDive گزارش صوتی محلی را برگرداند؛ هیچ ضبطی ذخیره یا آپلود نشد."));
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 600);
      setError(message);
      pushToast("error", t("Microphone test failed", "آزمون میکروفون ناموفق بود"), message);
    } finally {
      setTesting(false);
    }
  };

  if (!bridge || !connected) {
    return (
      <div className="voice-diagnostics-unavailable">
        <Icon name="lock" size={18}/>
        <strong>{t("Engine unavailable", "موتور در دسترس نیست")}</strong>
        <p>{t("Connect the pinned Engine to enumerate and test its local audio inputs.",
          "برای شناسایی و آزمایش ورودی‌های صوتی محلی، موتور پین‌شده را متصل کنید.")}</p>
      </div>
    );
  }

  const statusLabel = report?.status
    ? ({
        active: t("Audio input detected", "ورودی صدا شناسایی شد"),
        silent: t("Device is silent", "دستگاه بی‌صدا است"),
        stalled: t("Audio packets stalled", "بسته‌های صوتی متوقف شدند"),
        no_packets: t("No audio packets", "بستهٔ صوتی دریافت نشد"),
      } as const)[report.status] || report.status
    : "";

  const statusTone = report?.status === "active" ? "success"
    : report?.status === "silent" ? "warning" : "danger";

  return (
    <section className="voice-diagnostics">
      <header className="voice-diagnostics-heading">
        <div>
          <span className="workspace-eyebrow">{t("ENGINE AUDIO INPUT", "ورودی صوتی موتور")}</span>
          <h3>{t("Microphone diagnostics", "عیب‌یابی میکروفون")}</h3>
          <p>{t("Device enumeration and a three-second local input test, executed by DeskDive Engine.",
            "شناسایی دستگاه و آزمون سه‌ثانیه‌ای ورودی، مستقیماً توسط موتور DeskDive اجرا می‌شود.")}</p>
        </div>
        <button className="btn btn-small" onClick={() => void loadDevices()} disabled={loadingList || testing}>
          <Icon name="refresh" size={14}/>{loadingList ? t("Scanning…", "در حال شناسایی…") : t("Scan devices", "شناسایی دستگاه‌ها")}
        </button>
      </header>

      {error && <p className="note note-error" dir="auto">{error}</p>}

      <div className="voice-device-card">
        <div className="voice-device-topline">
          <span className="workspace-eyebrow">{t("AVAILABLE INPUTS", "ورودی‌های در دسترس")}</span>
          <span className="voice-device-count">{devices.length}</span>
        </div>
        <label htmlFor="engine-microphone">{t("Input device", "دستگاه ورودی")}</label>
        <select id="engine-microphone" value={selected}
          onChange={(event) => { setSelected(event.target.value); setReport(null); }}
          disabled={loadingList || testing}>
          <option value="">{t("System default", "دستگاه پیش‌فرض سیستم")}</option>
          {devices.map((device) => (
            <option key={device.id} value={device.id}>{device.name} — {device.id}</option>
          ))}
        </select>
        <small>{t("Selecting a device does not start capture. Audio is opened only when you press Test.",
          "انتخاب دستگاه ضبط را آغاز نمی‌کند؛ ورودی صوتی فقط پس از فشردن دکمهٔ آزمون باز می‌شود.")}</small>
        <div className="voice-device-actions">
          <button className="btn btn-primary" onClick={() => void testMicrophone()} disabled={testing || loadingList || !loaded}>
            <Icon name="mic" size={15}/>{testing ? t("Testing for 3 seconds…", "آزمون سه‌ثانیه‌ای…") : t("Test microphone", "آزمایش میکروفون")}
          </button>
        </div>
      </div>

      {report && (
        <section className="voice-test-result" aria-live="polite">
          <div className="voice-test-result-heading">
            <div>
              <span className="workspace-eyebrow">{t("LATEST TEST", "آخرین آزمون")}</span>
              <strong>{report.device?.name || selected || t("System default", "دستگاه پیش‌فرض")}</strong>
            </div>
            <span className={`voice-status-pill is-${statusTone}`}>{statusLabel}</span>
          </div>
          <div className="voice-test-metrics">
            <div><small>{t("PACKETS", "بسته‌ها")}</small><strong>{report.packets ?? "—"}</strong></div>
            <div><small>{t("SAMPLE RATE", "نرخ نمونه‌برداری")}</small><strong>{report.sample_rate_hz ? `${report.sample_rate_hz.toLocaleString()} Hz` : "—"}</strong></div>
            <div><small>{t("PEAK", "اوج سیگنال")}</small><strong>{report.peak ?? "—"}</strong></div>
          </div>
          <p>{t("The Engine measures audio locally for up to three seconds. The sample is not written to Recording or sent to a provider.",
            "موتور صدا را حداکثر سه ثانیه به‌صورت محلی اندازه‌گیری می‌کند. نمونه در Recording ذخیره یا برای ارائه‌دهنده ارسال نمی‌شود.")}</p>
        </section>
      )}

      <div className="voice-integration-note">
        <Icon name="info" size={16}/>
        <p>{t("This panel verifies microphone hardware only. Persistent voice conversations, speech recognition and spoken Engine responses are separate Engine session capabilities and are not represented as complete in this Desktop build.",
          "این پنل فقط سخت‌افزار میکروفون را بررسی می‌کند. مکالمهٔ صوتی پایدار، تشخیص گفتار و پاسخ صوتی موتور قابلیت‌های جداگانهٔ نشست Engine هستند و در این نسخهٔ Desktop کامل‌شده معرفی نمی‌شوند.")}</p>
      </div>
    </section>
  );
}
