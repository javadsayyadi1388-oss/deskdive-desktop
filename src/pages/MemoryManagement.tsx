import { useCallback, useEffect, useState } from "react";
import { Icon } from "../icons";
import { manageEngineMemory, redact } from "../engine/adapter";
import type { MemoryResult } from "../engine/types";
import { useApp } from "../state/AppState";

function displayToken(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  return "—";
}

/** Engine-backed Memory UI. Memory text stays ephemeral and is never logged. */
export function MemoryManagement() {
  const { t, bridge, connected, prefs, askConfirm, pushToast } = useApp();
  const [snapshot, setSnapshot] = useState<MemoryResult | null>(null);
  const [entry, setEntry] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (action: "list" | "reload" = "list", quiet = false) => {
    if (!bridge || !connected) return;
    setLoading(true);
    if (!quiet) setError("");
    try {
      const result = await manageEngineMemory({
        action,
        profile: snapshot?.profile ?? null,
      }, prefs.enginePath);
      setSnapshot(result);
      setError("");
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 600);
      if (!quiet) setError(message);
    } finally {
      setLoading(false);
    }
  }, [bridge, connected, prefs.enginePath, snapshot?.profile]);

  useEffect(() => {
    if (!bridge || !connected) {
      setSnapshot(null);
      return;
    }
    void load("list");
  }, [bridge, connected, prefs.enginePath]);

  const addEntry = async () => {
    const value = entry.trim();
    if (!value || loading) return;
    setLoading(true);
    setError("");
    try {
      const result = await manageEngineMemory({
        action: "add",
        entry: value,
        profile: snapshot?.profile ?? null,
      }, prefs.enginePath);
      setSnapshot(result);
      setEntry("");
      pushToast("success", t("Memory updated", "حافظه به‌روزرسانی شد"),
        t("DeskDive Engine accepted the new entry.", "موتور DeskDive مورد جدید را پذیرفت."));
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 600);
      setError(message);
      pushToast("error", t("Could not add memory", "افزودن به حافظه ناموفق بود"), message);
    } finally {
      setLoading(false);
    }
  };

  const forgetEntry = (index: number) => {
    const selected = snapshot?.entries[index];
    if (!snapshot || selected == null) return;
    askConfirm({
      title: t("Forget this memory entry?", "این مورد از حافظه فراموش شود؟"),
      body: t("DeskDive Engine will remove this entry from the selected profile. The latest revision is checked to prevent deleting against stale data.",
        "موتور DeskDive این مورد را از پروفایل انتخاب‌شده حذف می‌کند. نسخهٔ آخر حافظه بررسی می‌شود تا دادهٔ قدیمی روی تغییر جدید اعمال نشود."),
      confirmLabel: t("Forget entry", "فراموش‌کردن مورد"),
      cancelLabel: t("Cancel", "انصراف"),
      onConfirm: async () => {
        setLoading(true);
        setError("");
        try {
          const result = await manageEngineMemory({
            action: "forget",
            profile: snapshot.profile,
            revision: snapshot.revision,
            index,
          }, prefs.enginePath);
          setSnapshot(result);
          pushToast("success", t("Memory entry removed", "مورد حافظه حذف شد"));
        } catch (reason) {
          const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 600);
          setError(message);
          pushToast("error", t("Memory changed or could not be updated", "حافظه تغییر کرده یا به‌روزرسانی نشد"), message);
          // A revision conflict means another writer changed the profile. Refresh
          // the snapshot so the user can review the new entries before retrying.
          void load("list", true);
        } finally {
          setLoading(false);
        }
      },
    });
  };

  if (!bridge || !connected) {
    return (
      <div className="memory-manager-unavailable">
        <Icon name="lock" size={18}/>
        <strong>{t("Engine unavailable", "موتور در دسترس نیست")}</strong>
        <p>{t("Connect the pinned DeskDive Engine to read or change its Memory profile.",
          "برای خواندن یا تغییر پروفایل حافظه، موتور DeskDive را متصل کنید.")}</p>
      </div>
    );
  }

  return (
    <section className="memory-manager">
      <header className="memory-manager-header">
        <div>
          <strong>{t("Engine Memory", "حافظهٔ موتور")}</strong>
          <p>{t("Profile-scoped memory stored and validated by DeskDive Engine.",
            "حافظهٔ وابسته به پروفایل که توسط موتور DeskDive ذخیره و اعتبارسنجی می‌شود.")}</p>
        </div>
        <button className="btn btn-small" disabled={loading} onClick={() => void load("reload")}>
          <Icon name="refresh" size={14}/>{t("Reload", "بارگذاری مجدد")}
        </button>
      </header>

      {error && <p className="note note-error" dir="auto">{error}</p>}

      {snapshot && (
        <div className="memory-manager-meta">
          <div><small>{t("PROFILE", "پروفایل")}</small><strong dir="ltr">{displayToken(snapshot.profile)}</strong></div>
          <div><small>{t("REVISION", "نسخه")}</small><code dir="ltr">{displayToken(snapshot.revision)}</code></div>
          <div><small>{t("ENTRIES", "موارد")}</small><strong>{snapshot.entries.length}</strong></div>
        </div>
      )}

      <form className="memory-manager-form" onSubmit={(event) => { event.preventDefault(); void addEntry(); }}>
        <label htmlFor="memory-entry">{t("Add a memory entry", "افزودن مورد به حافظه")}</label>
        <textarea
          id="memory-entry"
          value={entry}
          onChange={(event) => setEntry(event.target.value)}
          maxLength={1500}
          rows={3}
          disabled={loading}
          placeholder={t("Write a concise preference or fact for this Engine profile…",
            "ترجیح یا نکته‌ای کوتاه برای این پروفایل موتور بنویسید…")}
        />
        <div className="memory-manager-form-footer">
          <small>{entry.length}/1500 · {t("The Engine rejects sensitive-looking content.", "موتور محتوای شبیه اطلاعات حساس را رد می‌کند.")}</small>
          <button className="btn btn-primary btn-small" type="submit" disabled={loading || !entry.trim()}>
            <Icon name="plus" size={14}/>{loading ? t("Saving…", "در حال ذخیره…") : t("Add memory", "افزودن به حافظه")}
          </button>
        </div>
      </form>

      <div className="memory-manager-list-header">
        <strong>{t("Stored entries", "موارد ذخیره‌شده")}</strong>
        <span>{snapshot?.entries.length ?? "—"}</span>
      </div>
      {loading && !snapshot
        ? <p className="memory-manager-empty">{t("Loading Engine Memory…", "در حال دریافت حافظهٔ موتور…")}</p>
        : !snapshot
          ? <p className="memory-manager-empty">{t("Memory could not be loaded; this is not an empty profile. Use Reload to retry.", "حافظه دریافت نشد؛ این به معنای خالی‌بودن پروفایل نیست. برای تلاش دوباره بارگذاری مجدد را بزنید.")}</p>
          : snapshot.entries.length
          ? <ol className="memory-manager-list">
              {snapshot.entries.map((value, index) => (
                <li className="memory-manager-row" key={`${displayToken(snapshot.profile)}-${index}-${value.slice(0, 24)}`}>
                  <span className="memory-manager-index">{String(index + 1).padStart(2, "0")}</span>
                  <span className="memory-manager-entry" dir="auto">{value}</span>
                  <button className="btn btn-small btn-danger" disabled={loading} onClick={() => forgetEntry(index)}
                    aria-label={t(`Forget memory entry ${index + 1}`, `فراموش‌کردن مورد ${index + 1}`)}>
                    <Icon name="trash" size={13}/>
                  </button>
                </li>
              ))}
            </ol>
          : <p className="memory-manager-empty">{t("No entries in this Engine profile yet.", "هنوز موردی در این پروفایل حافظه وجود ندارد.")}</p>}

      <p className="memory-manager-note">
        {t("Memory text is kept only in this view while open; Desktop does not save it to local preferences or command history. Full-document editing remains in the Engine's configured editor; use Reload after editing it externally.",
          "متن حافظه فقط تا زمان بازبودن این نما در رابط نگه داشته می‌شود و در تنظیمات محلی یا تاریخچهٔ فرمان‌ها ذخیره نمی‌شود. ویرایش کامل سند همچنان از ویرایشگر تنظیم‌شدهٔ موتور انجام می‌شود؛ پس از ویرایش بیرونی از بارگذاری مجدد استفاده کنید.")}
      </p>
    </section>
  );
}
