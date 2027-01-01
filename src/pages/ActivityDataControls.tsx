import { useState } from "react";
import { Badge, Row } from "../components/ui";
import { recordEngineDesktop, redact } from "../engine/adapter";
import { formatDuration } from "../engine/format";
import type { EngineRecordResult } from "../engine/types";
import { Icon } from "../icons";
import { useApp } from "../state/AppState";
import { UnsupportedNotice } from "./Unsupported";

/**
 * Engine v0.6 recording is one-shot: `deskdive --json record -o <path>
 * --duration-secs <n> --fps <n>` via system ffmpeg. The old
 * start/status/stop lifecycle and the history/usage CLI groups were
 * removed, so there is no recording status to poll and no history or
 * usage data to show — Desktop says so instead of inventing either.
 */
export function ActivityDataControls() {
  const { t, connected, prefs, pushToast, facts } = useApp();
  const [durationSecs, setDurationSecs] = useState(5);
  const [fps, setFps] = useState(15);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<EngineRecordResult | null>(null);
  const [error, setError] = useState("");

  const record = async () => {
    if (busy || !connected) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const next = await recordEngineDesktop(durationSecs, fps, prefs.enginePath);
      setResult(next);
      pushToast(
        "success",
        t("Recording saved", "ضبط ذخیره شد"),
        t(
          `${next.framesWritten} frames written by the Engine.`,
          `${next.framesWritten} قاب توسط موتور نوشته شد.`,
        ),
      );
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 900);
      setError(message);
      pushToast("error", t("Recording failed", "ضبط ناموفق بود"), message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="list">
        <Row
          icon="monitor"
          title={t("Record desktop (one-shot)", "ضبط دسکتاپ (تک‌مرحله‌ای)")}
          detail={t(
            "The Engine records for the chosen duration via system ffmpeg and saves an MP4 in your Videos folder (Downloads if Videos is unavailable). Nothing records in the background; there is no start/stop lifecycle in Engine v0.6.",
            "موتور برای مدت انتخاب‌شده با ffmpeg سیستم ضبط می‌کند و MP4 را در پوشهٔ Videos شما ذخیره می‌کند (اگر Videos در دسترس نباشد، Downloads). هیچ ضبط پس‌زمینه‌ای وجود ندارد؛ در موتور v0.6 چرخهٔ شروع/توقف نیست.",
          )}
          end={
            <>
              <label>
                <span className="sr-only">{t("Duration seconds", "مدت به ثانیه")}</span>
                <select
                  value={durationSecs}
                  onChange={(event) => setDurationSecs(Number(event.target.value))}
                  disabled={busy}
                  aria-label={t("Duration seconds", "مدت به ثانیه")}
                >
                  {[3, 5, 10, 30, 60].map((value) => (
                    <option key={value} value={value}>{value}s</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="sr-only">fps</span>
                <select
                  value={fps}
                  onChange={(event) => setFps(Number(event.target.value))}
                  disabled={busy}
                  aria-label="fps"
                >
                  {[5, 10, 15, 24, 30].map((value) => (
                    <option key={value} value={value}>{value} fps</option>
                  ))}
                </select>
              </label>
              <button className="btn btn-primary" disabled={busy || !connected} onClick={() => void record()}>
                <Icon name="play" size={15} />
                {busy ? t("Recording…", "در حال ضبط…") : t("Record", "ضبط")}
              </button>
            </>
          }
        />
        <Row
          icon="diagnostics"
          title="ffmpeg"
          detail={<span dir="auto">{facts.ffmpeg.detail}</span>}
          end={<Badge tone={facts.ffmpeg.state === "pass" ? "success" : facts.ffmpeg.state === "fail" ? "error" : "neutral"}>{facts.ffmpeg.state}</Badge>}
        />
      </div>
      {error && <p className="note note-error" dir="auto">{error}</p>}
      {result && (
        <p className="note" dir="auto">
          {t("Saved", "ذخیره شد")}: <span className="mono" dir="ltr">{result.outputPath}</span>
          {" · "}{result.framesWritten} {t("frames", "قاب")}
          {" · "}{(result.fileBytes / 1024 / 1024).toFixed(2)} MiB
          {" · "}{formatDuration(result.durationMs)}
        </p>
      )}
      <UnsupportedNotice
        titleEn="History and usage are not exposed by Engine v0.6"
        titleFa="تاریخچه و مصرف در موتور v0.6 در دسترس نیست"
        bodyEn="Engine v0.6.0-rc1 removed the history and usage commands. Desktop shows only the commands run from this window (below); it does not estimate token use or cost."
        bodyFa="موتور v0.6.0-rc1 فرمان‌های history و usage را حذف کرده است. Desktop فقط فرمان‌های اجراشده از همین پنجره را (در ادامه) نشان می‌دهد و مصرف توکن یا هزینه را حدس نمی‌زند."
      />
    </div>
  );
}
