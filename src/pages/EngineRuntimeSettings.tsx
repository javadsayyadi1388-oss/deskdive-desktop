import { ConfigV3Snippet, UnsupportedNotice } from "./Unsupported";

/**
 * Engine v0.6 removed the daemon-owned RuntimeSettings IPC. Execution
 * mode, HUD and safety boundaries are config v3 values ([control], [ui],
 * [boundaries]) read when a session starts; Desktop shows the exact
 * shape instead of toggles that would not reach the Engine.
 */
export function EngineRuntimeSettingsPanel() {
  return (
    <UnsupportedNotice
      titleEn="Engine settings live in config v3"
      titleFa="تنظیمات موتور در پیکربندی v3 هستند"
      bodyEn="Engine v0.6.0-rc1 removed the live runtime-settings API, so Desktop cannot read or change Engine mode, pacing, HUD or mute while it runs. Set task_kind (run, plan or guide) under [control], HUD style/anchor/scale under [ui], and private/blocked apps and regions under [boundaries] in deskdive.toml version = 3; they apply when the next Engine session starts. There are no confirmation popups in v0.6 — moving your mouse or pressing a key takes over instantly, and deskdive stop releases held inputs."
      bodyFa="موتور v0.6.0-rc1 API تنظیمات زندهٔ اجرایی را حذف کرده است، پس Desktop نمی‌تواند هنگام اجرا حالت، سرعت، HUD یا بی‌صدا را بخواند یا تغییر دهد. task_kind (run، plan یا guide) را زیر [control]، سبک/جای/مقیاس HUD را زیر [ui] و برنامه‌ها و نواحی خصوصی/مسدود را زیر [boundaries] در deskdive.toml با version = 3 تنظیم کنید؛ از نشست بعدی موتور اعمال می‌شوند. در v0.6 پنجرهٔ تأیید وجود ندارد — حرکت موس یا فشردن کلید بلافاصله کنترل را برمی‌گرداند و deskdive stop ورودی‌های نگه‌داشته را رها می‌کند."
    >
      <ConfigV3Snippet
        lines={`[control]
task_kind = "run" # "run" | "plan" | "guide"
model_timeout_secs = 60

[boundaries]
private_apps = ["1Password", "KeePassXC"]
blocked_apps = []
blocked_regions = []

[ui]
hud_style = "pill"
hud_anchor = "top-right"
hud_scale = 1.0`}
      />
    </UnsupportedNotice>
  );
}
