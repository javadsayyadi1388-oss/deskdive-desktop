import { useCallback, useEffect, useState } from "react";
import { Icon } from "../icons";
import {
  getEngineRuntimeSettings,
  updateEngineRuntimeSettings,
  redact,
} from "../engine/adapter";
import type {
  EngineRuntimeSettings,
  EngineRuntimeSettingsPatch,
  EngineExecutionMode,
  EngineActionPacing,
  EngineHudAnchor,
  EngineHudStyle,
  EngineLocale,
} from "../engine/types";
import { useApp } from "../state/AppState";

export function EngineRuntimeSettingsPanel() {
  const { t, bridge, connected, prefs, askConfirm, pushToast } = useApp();
  const [settings, setSettings] = useState<EngineRuntimeSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyField, setBusyField] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async (quiet = false) => {
    if (!bridge || !connected) return;
    setLoading(true);
    if (!quiet) setError("");
    try {
      const result = await getEngineRuntimeSettings(prefs.enginePath);
      setSettings(result.settings);
      setError("");
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 800);
      if (!quiet) setError(message);
    } finally { setLoading(false); }
  }, [bridge, connected, prefs.enginePath]);

  useEffect(() => {
    if (!bridge || !connected) {
      setSettings(null);
      return;
    }
    void load(true);
  }, [bridge, connected, prefs.enginePath]);

  const apply = async (field: string, patch: EngineRuntimeSettingsPatch) => {
    if (busyField) return;
    setBusyField(field);
    setError("");
    try {
      const result = await updateEngineRuntimeSettings(patch, prefs.enginePath);
      setSettings(result.settings);
      pushToast("success", t("Engine setting updated", "تنظیم موتور به‌روزرسانی شد"),
        t("DeskDive Engine accepted and returned the new settings revision.",
          "موتور DeskDive تنظیم جدید را پذیرفت و نسخهٔ تازهٔ تنظیمات را برگرداند."));
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 800);
      setError(message);
      pushToast("error", t("Could not update Engine settings", "به‌روزرسانی تنظیمات موتور ناموفق بود"), message);
    } finally { setBusyField(null); }
  };

  const changeMode = (mode: EngineExecutionMode) => {
    if (!settings || settings.mode === mode) return;
    const descriptions: Record<EngineExecutionMode, [string, string]> = {
      standard: ["Use standard execution mode", "حالت اجرای استاندارد فعال شود"],
      step_confirm: ["Require step-by-step confirmation", "تأیید مرحله‌به‌مرحله الزامی شود"],
      dry_run: ["Switch to dry-run mode", "حالت اجرای آزمایشی فعال شود"],
      guide: ["Switch to guided mode", "حالت راهنمایی فعال شود"],
    };
    const [en, fa] = descriptions[mode];
    askConfirm({
      title: t("Change Engine execution mode?", "حالت اجرای موتور تغییر کند؟"),
      body: t(
        `${en}. This changes the Engine's actual runtime behavior and is not only a Desktop preference.`,
        `${fa}. این تغییر رفتار واقعی موتور را عوض می‌کند و فقط یک ترجیح ظاهری Desktop نیست.`,
      ),
      confirmLabel: t("Apply mode", "اعمال حالت"),
      cancelLabel: t("Cancel", "انصراف"),
      onConfirm: () => void apply("mode", { mode }),
    });
  };

  if (!bridge || !connected) {
    return (
      <div className="runtime-settings-unavailable">
        <Icon name="lock" size={18}/>
        <strong>{t("Engine runtime settings unavailable", "تنظیمات اجرایی موتور در دسترس نیست")}</strong>
        <p>{t("Connect the pinned DeskDive Engine to read and update its authoritative runtime configuration.",
          "برای خواندن و تغییر تنظیمات اجرایی واقعی، موتور DeskDive را متصل کنید.")}</p>
      </div>
    );
  }

  return (
    <section className="runtime-settings-panel">
      <header className="runtime-settings-heading">
        <div>
          <span className="workspace-eyebrow">{t("ENGINE-OWNED CONFIGURATION", "پیکربندی متعلق به موتور")}</span>
          <h3>{t("Runtime settings", "تنظیمات زمان اجرا")}</h3>
          <p>{t("Values are read from and written to the Engine daemon. Changes are not stored as Desktop-only preferences.",
            "مقادیر از دیمن موتور خوانده و در همان‌جا ذخیره می‌شوند؛ این تغییرات ترجیح محلی و صرفاً ظاهری Desktop نیستند.")}</p>
        </div>
        <button className="btn btn-small" onClick={() => void load()} disabled={loading || Boolean(busyField)}>
          <Icon name="refresh" size={14}/>{loading ? t("Refreshing…", "در حال تازه‌سازی…") : t("Refresh", "تازه‌سازی")}
        </button>
      </header>

      {error && <p className="note note-error" dir="auto">{error}</p>}
      {!settings ? (
        <div className="runtime-settings-loading">{loading ? t("Reading Engine settings…", "در حال خواندن تنظیمات موتور…") : t("No Engine settings snapshot is available.", "گزارش تنظیمات موتور در دسترس نیست.")}</div>
      ) : (
        <>
          <div className="runtime-settings-revision">
            <span>{t("ENGINE SETTINGS REVISION", "نسخهٔ تنظیمات موتور")}</span>
            <code>{settings.revision}</code>
          </div>

          <div className="runtime-settings-grid">
            <section className="runtime-setting-card runtime-setting-mode">
              <div className="runtime-setting-card-heading">
                <div><Icon name="shieldCheck" size={17}/><strong>{t("Execution mode", "حالت اجرا")}</strong></div>
                {busyField === "mode" && <span>{t("Saving…", "در حال ذخیره…")}</span>}
              </div>
              <select value={settings.mode} disabled={Boolean(busyField)} onChange={(event) => changeMode(event.target.value as EngineExecutionMode)}>
                <option value="standard">{t("Standard", "استاندارد")}</option>
                <option value="step_confirm">{t("Step confirmation", "تأیید مرحله‌ای")}</option>
                <option value="dry_run">{t("Dry run", "اجرای آزمایشی")}</option>
                <option value="guide">{t("Guided", "راهنمایی‌شده")}</option>
              </select>
              <small>{t("Changes the Engine's actual control mode. Always requires confirmation.",
                "حالت کنترل واقعی موتور را تغییر می‌دهد و همیشه نیازمند تأیید است.")}</small>
            </section>

            <section className="runtime-setting-card">
              <div className="runtime-setting-card-heading">
                <div><Icon name="diagnostics" size={17}/><strong>{t("Action pacing", "سرعت اقدام")}</strong></div>
                {busyField === "pacing" && <span>{t("Saving…", "در حال ذخیره…")}</span>}
              </div>
              <select value={settings.pacing} disabled={Boolean(busyField)}
                onChange={(event) => void apply("pacing", { pacing: event.target.value as EngineActionPacing })}>
                <option value="calm">{t("Calm", "آرام")}</option>
                <option value="standard">{t("Standard", "استاندارد")}</option>
                <option value="fast">{t("Fast", "سریع")}</option>
              </select>
              <small>{t("Adjusts the pacing used by Engine actions.", "سرعت اجرای عملیات موتور را تنظیم می‌کند.")}</small>
            </section>

            <section className="runtime-setting-card">
              <div className="runtime-setting-card-heading">
                <div><Icon name="arrowRight" size={17}/><strong>{t("Motion trail", "رد حرکت")}</strong></div>
              </div>
              <button className={settings.motion_trail ? "runtime-switch is-on" : "runtime-switch"}
                disabled={Boolean(busyField)}
                aria-pressed={settings.motion_trail}
                onClick={() => void apply("motion_trail", { motion_trail: !settings.motion_trail })}>
                <span>{settings.motion_trail ? t("Enabled", "فعال") : t("Disabled", "غیرفعال")}</span>
                <i/>
              </button>
              <small>{t("Controls the Engine's visual pointer motion trail.", "نمایش رد بصری حرکت اشاره‌گر موتور را کنترل می‌کند.")}</small>
            </section>

            <section className="runtime-setting-card">
              <div className="runtime-setting-card-heading">
                <div><Icon name="panelRight" size={17}/><strong>{t("HUD style", "ظاهر HUD")}</strong></div>
              </div>
              <select value={settings.hud_style} disabled={Boolean(busyField)}
                onChange={(event) => void apply("hud_style", { hud_style: event.target.value as EngineHudStyle })}>
                <option value="companion">{t("Companion", "همراه")}</option>
                <option value="pill">{t("Pill", "کپسولی")}</option>
                <option value="tray-only">{t("Tray only", "فقط سینی سیستم")}</option>
              </select>
              <small>{t("Changes the Engine's own approval HUD presentation.", "نمایش HUD تأیید خود موتور را تغییر می‌دهد.")}</small>
            </section>

            <section className="runtime-setting-card">
              <div className="runtime-setting-card-heading">
                <div><Icon name="monitor" size={17}/><strong>{t("HUD anchor", "جایگاه HUD")}</strong></div>
              </div>
              <select value={settings.hud_anchor} disabled={Boolean(busyField)}
                onChange={(event) => void apply("hud_anchor", { hud_anchor: event.target.value as EngineHudAnchor })}>
                {(["top-left", "top-right", "middle-left", "middle-right", "bottom-left", "bottom-right"] as EngineHudAnchor[]).map((value) => (
                  <option value={value} key={value}>{t(value.replaceAll("-", " "), value.replaceAll("-", " "))}</option>
                ))}
              </select>
              <small>{t("Sets where the Engine's HUD is anchored.", "محل قرارگیری HUD موتور را تعیین می‌کند.")}</small>
            </section>

            <section className="runtime-setting-card">
              <div className="runtime-setting-card-heading">
                <div><Icon name="mic" size={17}/><strong>{t("Engine mute", "بی‌صداکردن موتور")}</strong></div>
              </div>
              <button className={settings.muted ? "runtime-switch is-on" : "runtime-switch"}
                disabled={Boolean(busyField)}
                aria-pressed={settings.muted}
                onClick={() => void apply("muted", { muted: !settings.muted })}>
                <span>{settings.muted ? t("Muted", "بی‌صدا") : t("Sound enabled", "صدا فعال")}</span><i/>
              </button>
              <small>{t("Engine-owned audio mute state; separate from Windows volume.", "وضعیت بی‌صداکردن صوت در خود موتور؛ جدا از صدای ویندوز.")}</small>
            </section>

            <section className="runtime-setting-card">
              <div className="runtime-setting-card-heading">
                <div><Icon name="globe" size={17}/><strong>{t("Engine locale", "زبان موتور")}</strong></div>
              </div>
              <select value={settings.locale} disabled={Boolean(busyField)}
                onChange={(event) => void apply("locale", { locale: event.target.value as EngineLocale })}>
                {(["en", "zh-CN", "ja", "ko", "es", "pt-BR", "ru", "de", "tr"] as EngineLocale[]).map((value) => (
                  <option value={value} key={value}>{value}</option>
                ))}
              </select>
              <small>{t("This is the Engine-supported locale, independent of the Desktop interface language.",
                "این زبان مورد پشتیبانی موتور است و مستقل از زبان رابط Desktop است.")}</small>
            </section>
          </div>

          <p className="runtime-settings-boundary">
            {t("Security boundary: this Engine API does not expose free-form review-policy or allowlist editing. Desktop does not invent those controls. High-impact approvals remain inside the Engine HUD.",
              "مرز امنیتی: این API موتور امکان ویرایش آزاد سیاست بازبینی یا فهرست مجاز را ارائه نمی‌کند؛ بنابراین Desktop چنین کنترل‌هایی را جعل نمی‌کند. تأیید عملیات پراثر همچنان در HUD خود موتور باقی می‌ماند.")}
          </p>
        </>
      )}
    </section>
  );
}
