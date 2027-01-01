import { UnsupportedNotice } from "./Unsupported";

/**
 * Engine v0.6 removed the memory CLI and the IPC memory surface Desktop
 * used. The Engine still keeps session memory internally, but there is
 * no supported way for Desktop to list, add or forget entries, so this
 * tab explains that instead of showing a dead editor.
 */
export function MemoryManagement() {
  return (
    <UnsupportedNotice
      titleEn="Memory is not exposed by Engine v0.6"
      titleFa="حافظه در موتور v0.6 در دسترس نیست"
      bodyEn="Engine v0.6.0-rc1 removed the memory commands and the local IPC Desktop used to read and edit profile memory. The Engine still maintains its own session memory internally, but Desktop has no supported way to list, add or forget entries — so nothing is shown here rather than a stale or simulated profile."
      bodyFa="موتور v0.6.0-rc1 فرمان‌های حافظه و IPC محلی‌ای را که Desktop برای خواندن و ویرایش حافظهٔ پروفایل استفاده می‌کرد حذف کرده است. موتور همچنان حافظهٔ نشست خودش را به‌صورت داخلی نگه می‌دارد، اما Desktop راه پشتیبانی‌شده‌ای برای فهرست‌کردن، افزودن یا حذف ورودی‌ها ندارد؛ پس به‌جای پروفایل کهنه یا شبیه‌سازی‌شده، چیزی اینجا نمایش داده نمی‌شود."
    />
  );
}
