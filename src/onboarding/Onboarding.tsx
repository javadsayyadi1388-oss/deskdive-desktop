import { useState } from "react";
import { ENGINE_RELEASES } from "../engine/adapter";
import { Icon } from "../icons";
import { useApp } from "../state/AppState";
import { Badge, cx } from "../components/ui";

/** Six-step first-run flow (plan phase 6). Dismissible; completion in prefs. */
export default function Onboarding() {
  const { t, prefs, setPrefs, connected, probing, refreshEngine, setOnboardingOpen, navigate, runKind } = useApp();
  const [step, setStep] = useState(0);
  const [micState, setMicState] = useState<"idle" | "ok" | "denied">("idle");
  const [testing, setTesting] = useState(false);

  const finish = () => {
    setPrefs({ onboardingDone: true });
    setOnboardingOpen(false);
  };
  const skip = () => { setPrefs({ onboardingDone: true }); setOnboardingOpen(false); };

  const testMic = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setMicState("ok");
    } catch { setMicState("denied"); }
  };

  const steps: Array<{ title: string; body: React.ReactNode }> = [
    {
      title: t("Welcome to DeskDive", "به دسک‌دایو خوش آمدید"),
      body: (<>
        <p>{t("DeskDive works on this computer. Your screen, files and settings stay here; the engine only reaches a model provider you configure.",
          "دسک‌دایو روی همین کامپیوتر کار می‌کند. صفحه، فایل‌ها و تنظیمات شما همین‌جا می‌ماند؛ موتور فقط به ارائه‌دهندهٔ مدلی وصل می‌شود که خودتان تنظیم کنید.")}</p>
        <div className="btn-row">
          <button className={cx("btn", prefs.lang === "fa" && "btn-primary")} onClick={() => setPrefs({ lang: "fa" })}>فارسی</button>
          <button className={cx("btn", prefs.lang === "en" && "btn-primary")} onClick={() => setPrefs({ lang: "en" })}>English</button>
        </div>
      </>),
    },
    {
      title: t("Find the engine", "پیدا کردن موتور"),
      body: (<>
        {connected
          ? <p><Badge tone="success">{t("Engine found and answering", "موتور پیدا شد و پاسخ می‌دهد")}</Badge></p>
          : <p>{t("The DeskDive engine was not found from here. Install it from the official releases, then check again. In a browser tab the engine can never be reached — use the installed desktop app.",
              "موتور دسک‌دایو از اینجا پیدا نشد. آن را از انتشارهای رسمی نصب کنید و دوباره بررسی کنید. در زبانهٔ مرورگر موتور هرگز در دسترس نیست — از برنامهٔ دسکتاپ نصب‌شده استفاده کنید.")}</p>}
        <div className="btn-row">
          <button className="btn btn-primary" onClick={() => void refreshEngine()} disabled={probing}>
            <Icon name="refresh" size={15} />{probing ? t("Checking…", "در حال بررسی…") : t("Check again", "بررسی دوباره")}
          </button>
          <a className="btn" href={ENGINE_RELEASES} target="_blank" rel="noreferrer">
            <Icon name="external" size={15} />{t("Official releases", "انتشارهای رسمی")}
          </a>
        </div>
      </>),
    },
    {
      title: t("Choose a model", "انتخاب مدل"),
      body: (<>
        <p>{t("Configure a provider in deskdive.toml version = 3 (local Ollama or a cloud model); keys are referenced by api_key_env and this window never stores them. Doctor --auth checks config and credential presence.",
          "ارائه‌دهنده را در deskdive.toml با version = 3 تنظیم کنید (اولمای محلی یا مدل ابری)؛ کلیدها با api_key_env ارجاع داده می‌شوند و این پنجره آن‌ها را نگه نمی‌دارد. گزینهٔ doctor --auth پیکربندی و حاضر بودن اعتبارنامه را بررسی می‌کند.")}</p>
        <div className="btn-row">
          <button className="btn" disabled={!connected || testing} onClick={async () => {
            setTesting(true); await runKind("doctor_auth"); setTesting(false);
          }}>
            {testing ? t("Testing…", "در حال تست…") : t("Test with doctor --auth", "تست با doctor --auth")}
          </button>
          {!connected && <span className="hint">{t("Needs a connected engine.", "به موتور متصل نیاز دارد.")}</span>}
        </div>
      </>),
    },
    {
      title: t("Permissions, when needed", "مجوزها، هنگام نیاز"),
      body: (<>
        <p>{t("Microphone is asked only for browser dictation in the Notch. Engine voice needs a full_duplex/hybrid topology in config v3. Moving your mouse or pressing a key takes over instantly — there is no confirmation popup in Engine v0.6.",
          "میکروفون فقط برای دیکتهٔ مرورگر در نوار خواسته می‌شود. صدای موتور به توپولوژی full_duplex یا hybrid در پیکربندی v3 نیاز دارد. حرکت موس یا فشردن کلید بلافاصله کنترل را برمی‌گرداند — در موتور v0.6 پنجرهٔ تأیید وجود ندارد.")}</p>
        <div className="btn-row">
          <button className="btn" onClick={() => void testMic()}><Icon name="mic" size={15} />{t("Test microphone", "تست میکروفون")}</button>
          {micState === "ok" && <Badge tone="success">{t("Browser microphone access works (this is browser dictation, not Engine voice)", "دسترسی میکروفون مرورگر کار می‌کند (این دیکتهٔ مرورگر است، نه صدای موتور)")}</Badge>}
          {micState === "denied" && <Badge tone="warning">{t("Microphone blocked — you can allow it later", "میکروفون مسدود است — بعداً می‌توانید اجازه دهید")}</Badge>}
        </div>
      </>),
    },
    {
      title: t("One safe trial task", "یک کار آزمایشی امن"),
      body: (<>
        <p>{t("Try a harmless Plan task first — it observes without injecting input. Run acts, Guide only overlays. Tasks are passed as a CLI argument in Engine v0.6, so do not paste secrets into them.",
          "اول یک کار بی‌خطر با حالت Plan امتحان کنید — بدون تزریق ورودی مشاهده می‌کند. حالت Run اقدام می‌کند و Guide فقط پوشش نمایش می‌دهد. کارها در موتور v0.6 به‌صورت آرگومان فرمان داده می‌شوند، پس رازها را در آن‌ها نگذارید.")}</p>
      </>),
    },
    {
      title: t("You're set", "تمام شد"),
      body: (<>
        <p>{t("The Dynamic Notch lives at the top center of your screen (Ctrl+Alt+G in the desktop app, Esc collapses it). Everything else is in the six sections here.",
          "نوار Dynamic Notch بالای وسط صفحهٔ شماست (در برنامهٔ دسکتاپ Ctrl+Alt+G، با Esc جمع می‌شود). بقیهٔ چیزها در همین شش بخش است.")}</p>
        <div className="btn-row">
          <a className="btn" href="#/bar" onClick={() => finish()}>{t("See the floating bar", "دیدن نوار شناور")}</a>
          <button className="btn" onClick={() => { finish(); navigate("home"); }}>{t("Go home", "رفتن به خانه")}</button>
        </div>
      </>),
    },
  ];

  const current = steps[step];
  return (
    <div className="scrim">
      <div className="dialog onboarding" role="dialog" aria-modal="true" aria-label={current.title}>
        <div className="onboarding-dots" aria-hidden="true">
          {steps.map((_, i) => <span key={i} className={cx("dot", i === step && "is-active", i < step && "is-done")} />)}
        </div>
        <p className="onboarding-step">{t(`Step ${step + 1} of ${steps.length}`, `قدم ${step + 1} از ${steps.length}`)}</p>
        <h2 className="dialog-title hand">{current.title}</h2>
        <div className="dialog-body onboarding-body">{current.body}</div>
        <div className="onboarding-foot">
          <button className="btn btn-ghost" onClick={skip}>{t("Skip for now", "فعلاً رد کن")}</button>
          <span className="bar-card-spacer" />
          {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>{t("Back", "قبلی")}</button>}
          {step < steps.length - 1
            ? <button className="btn btn-primary" onClick={() => setStep(step + 1)}>{t("Continue", "ادامه")}</button>
            : <button className="btn btn-primary" onClick={finish}>{t("Finish", "پایان")}</button>}
        </div>
      </div>
    </div>
  );
}
