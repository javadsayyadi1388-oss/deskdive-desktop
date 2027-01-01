import { ConfigV3Snippet, UnsupportedNotice } from "./Unsupported";

/**
 * Engine v0.6 removed the `provider` and `credential` CLI groups.
 * Providers and routing now live in `deskdive.toml` (`version = 3`) and
 * secrets are referenced by environment-variable name (`api_key_env`) —
 * Desktop never writes that file and never holds a secret value.
 */
export function ProviderManagement() {
  return (
    <UnsupportedNotice
      titleEn="Providers moved to config v3"
      titleFa="ارائه‌دهنده‌ها به پیکربندی v3 منتقل شدند"
      bodyEn="Engine v0.6.0-rc1 removed the provider management CLI, so Desktop cannot list or edit providers. Define them in deskdive.toml (version = 3) under [providers.<name>] and route them under [routing] with a topology (brain_only, split, full_duplex or hybrid), then run doctor --auth in Connect → Engine commands to verify. Back up any v0.5.x config first; the old version = 1 file is not read by the new Engine."
      bodyFa="موتور v0.6.0-rc1 فرمان مدیریت ارائه‌دهنده را حذف کرده است، پس Desktop نمی‌تواند آن‌ها را فهرست یا ویرایش کند. آن‌ها را در deskdive.toml با version = 3 زیر [providers.<name>] تعریف و زیر [routing] با یک توپولوژی (brain_only، split، full_duplex یا hybrid) مسیریابی کنید؛ سپس از «اتصال‌ها ← فرمان‌های موتور» گزینهٔ doctor --auth را برای بررسی اجرا کنید. پیش از آن از پیکربندی v0.5.x نسخهٔ پشتیبان بگیرید؛ فایل قدیمی version = 1 را موتور جدید نمی‌خواند."
    >
      <ConfigV3Snippet
        lines={`version = 3

[providers.local]
kind = "openai-compat"
endpoint = "http://127.0.0.1:11434/v1"
model = "your-local-vision-model"

[routing]
topology = "brain_only"
brain = { provider = "local" }`}
      />
    </UnsupportedNotice>
  );
}

export function CredentialManagement() {
  return (
    <UnsupportedNotice
      titleEn="Credentials are environment variables now"
      titleFa="اعتبارنامه‌ها اکنون متغیر محیطی‌اند"
      bodyEn="Engine v0.6.0-rc1 removed the credential CLI. A provider references its key by name only — api_key_env — and the value stays in your environment, never in Desktop, never in the config file, and never in a command argument. Run doctor --auth to check that configured credentials are present; the Engine reports presence only, never values."
      bodyFa="موتور v0.6.0-rc1 فرمان credential را حذف کرده است. ارائه‌دهنده کلیدش را فقط با نام ارجاع می‌دهد — api_key_env — و مقدار آن در محیط سیستم شما می‌ماند؛ نه در Desktop، نه در فایل پیکربندی و نه در آرگومان فرمان. برای بررسی حاضر بودن اعتبارنامه‌ها doctor --auth را اجرا کنید؛ موتور فقط حاضر بودن را گزارش می‌کند، نه مقدار را."
    >
      <ConfigV3Snippet
        lines={`[providers.deepseek]
kind = "openai-compat"
endpoint = "https://api.deepseek.com/v1"
model = "deepseek-chat"
api_key_env = "DEEPSEEK_API_KEY"`}
      />
    </UnsupportedNotice>
  );
}
