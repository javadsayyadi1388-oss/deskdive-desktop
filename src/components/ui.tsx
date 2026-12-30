import { useEffect, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { useApp } from "../state/AppState";
import type { CheckState } from "../engine/types";

export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

export type Tone = "neutral" | "accent" | "success" | "warning" | "error";
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}><span className="badge-dot" aria-hidden="true" />{children}</span>;
}
export function checkTone(state: CheckState): Tone {
  return state === "pass" ? "success" : state === "fail" ? "error" : state === "warning" ? "warning" : "neutral";
}
export function checkLabel(state: CheckState, lang: "en" | "fa"): string {
  const map: Record<CheckState, [string, string]> = {
    pass: ["OK", "سالم"], fail: ["Problem", "مشکل"], warning: ["Check", "بررسی"],
    unknown: ["Not reported", "گزارش نشده"], "not-applicable": ["—", "—"],
  };
  return map[state][lang === "fa" ? 1 : 0];
}

export function PageHead({ title, desc, actions }: { title: string; desc?: string; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div><h1 className="page-title">{title}</h1>{desc && <p className="page-desc">{desc}</p>}</div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Tabs({ tabs, active, onChange }: {
  tabs: Array<{ id: string; en: string; fa: string }>; active: string; onChange: (id: string) => void;
}) {
  const { t } = useApp();
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button key={tab.id} role="tab" aria-selected={active === tab.id}
          className={cx("tab", active === tab.id && "is-active")} onClick={() => onChange(tab.id)}>
          {t(tab.en, tab.fa)}
        </button>
      ))}
    </div>
  );
}

export function Row({ icon, title, detail, end, onClick }: {
  icon?: IconName; title: ReactNode; detail?: ReactNode; end?: ReactNode; onClick?: () => void;
}) {
  const inner = (<>
    {icon && <span className="row-icon"><Icon name={icon} size={17} /></span>}
    <span className="row-main"><span className="row-title">{title}</span>{detail && <span className="row-detail">{detail}</span>}</span>
    {end && <span className="row-end">{end}</span>}
  </>);
  return onClick
    ? <button className="row row-button" onClick={onClick}>{inner}</button>
    : <div className="row">{inner}</div>;
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title hand">{title}</p>
      {body && <p className="empty-body">{body}</p>}
      {action}
    </div>
  );
}

/** Honest disconnected state used everywhere the engine would supply data. */
export function EngineEmpty({ what }: { what?: string }) {
  const { t, navigate, refreshEngine, probing, setOnboardingOpen } = useApp();
  return (
    <EmptyState
      title={t("Engine not connected", "موتور وصل نیست")}
      body={what ?? t(
        "Nothing is shown here until the DeskDive engine answers. Open the installed DeskDive Desktop app, or check the engine path in System settings.",
        "تا وقتی موتور دسک‌دایو پاسخ ندهد چیزی اینجا نمایش داده نمی‌شود. برنامهٔ نصب‌شده را باز کنید یا مسیر موتور را در تنظیمات سیستم بررسی کنید.")}
      action={(
        <div className="btn-row">
          <button className="btn btn-primary" onClick={() => void refreshEngine()} disabled={probing}>
            <Icon name="refresh" size={15} />{probing ? t("Checking…", "در حال بررسی…") : t("Check again", "بررسی دوباره")}
          </button>
          <button className="btn" onClick={() => setOnboardingOpen(true)}>{t("Setup guide", "راهنمای راه‌اندازی")}</button>
          <button className="btn btn-ghost" onClick={() => navigate("system", "settings")}>{t("Engine path", "مسیر موتور")}</button>
        </div>
      )}
    />
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label}
      className={cx("switch", checked && "is-on")} onClick={() => onChange(!checked)}>
      <span className="switch-thumb" />
    </button>
  );
}

export function ConfirmDialog() {
  const { confirm, closeConfirm } = useApp();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!confirm) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Focus the safe action first; destructive confirms must not be one
    // accidental Enter away.
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeConfirm(); return; }
      if (event.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])");
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      previous?.focus();
    };
  }, [confirm, closeConfirm]);
  if (!confirm) return null;
  return (
    <div className="scrim" onClick={closeConfirm}>
      <div ref={dialogRef} className="dialog" role="alertdialog" aria-modal="true" aria-label={confirm.title} onClick={(e) => e.stopPropagation()}>
        <h2 className="dialog-title">{confirm.title}</h2>
        <p className="dialog-body">{confirm.body}</p>
        <div className="btn-row btn-row-end">
          <button ref={cancelRef} className="btn" onClick={closeConfirm}>{confirm.cancelLabel}</button>
          <button className="btn btn-primary" onClick={() => { closeConfirm(); void confirm.onConfirm(); }}>{confirm.confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

export function ToastViewport() {
  const { toasts } = useApp();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.tone}`}>
          <strong>{toast.title}</strong>
          {toast.detail && <span dir="auto">{toast.detail}</span>}
        </div>
      ))}
    </div>
  );
}
