import { Icon } from "../icons";
import { ROUTES, ROUTE_META, type Route } from "../routes";
import { useApp } from "../state/AppState";
import { Badge, cx } from "./ui";
import { openDynamicNotch } from "../engine/adapter";

export function EngineBadge() {
  const { t, connected, probing, probe } = useApp();
  if (probing) return <Badge>{t("Checking engine…", "بررسی موتور…")}</Badge>;
  if (connected) return <Badge tone="success">{t("Engine ready", "موتور آماده است")}{probe?.version ? ` · ${probe.version}` : ""}</Badge>;
  return <Badge tone="warning">{t("Engine not connected", "موتور وصل نیست")}</Badge>;
}

/** Horizontal workspace navigation; the fixed vertical sidebar is no longer used. */
export function WorkspaceDock() {
  const { t, route, navigate, pushToast } = useApp();
  const items: Route[] = [...ROUTES];
  return (
    <nav className="workspace-dock" aria-label={t("Workspace navigation", "ناوبری فضای کاری")}>
      {items.map((id) => {
        const meta = ROUTE_META[id];
        const active = route === id;
        return (
          <button key={id} className={cx("workspace-dock-item", active && "is-active")}
            aria-current={active ? "page" : undefined}
            title={t(meta.titleEn, meta.titleFa)}
            onClick={() => navigate(id)}>
            <Icon name={meta.icon} size={19} />
            <span>{t(meta.titleEn, meta.titleFa)}</span>
          </button>
        );
      })}
      <span className="workspace-dock-separator" />
      <button className="workspace-dock-item workspace-dock-notch"
        title={t("Open independent Dynamic Notch", "بازکردن نوار هوشمند مستقل")}
        onClick={() => void openDynamicNotch().catch((error) =>
          pushToast("error", t("Could not open Dynamic Notch", "بازکردن نوار ناموفق بود"),
            error instanceof Error ? error.message : String(error)))}>
        <Icon name="command" size={19}/>
        <span>{t("Notch", "نوار")}</span>
      </button>
    </nav>
  );
}

/** Top-level controls stay light; contextual details live in the optional inspector. */
export function TopBar({ onOpenInspector, onOpenCommandPalette }: { onOpenInspector: () => void; onOpenCommandPalette: () => void }) {
  const { t, prefs, setPrefs, refreshEngine, probing, route } = useApp();
  const meta = route !== "bar" ? ROUTE_META[route] : null;
  return (
    <header className="topbar workbench-topbar">
      <div className="workbench-brand">
        <span className="workbench-brand-mark"><Icon name="command" size={17}/></span>
        <span className="workbench-brand-name">DeskDive</span>
      </div>
      <span className="workbench-topbar-divider"/>
      <div className="workbench-breadcrumb">
        <span>{t("WORKSPACE", "فضای کاری")}</span>
        <strong>{meta ? t(meta.titleEn, meta.titleFa) : ""}</strong>
      </div>
      <span className="topbar-spacer"/>
      <EngineBadge/>
      <button className="icon-btn" data-command-palette-trigger="true" aria-keyshortcuts="Control+K Meta+K"
        aria-label={t("Open command palette", "باز کردن فهرست فرمان‌ها")}
        title={t("Command palette · Ctrl+K / Cmd+K", "فهرست فرمان‌ها · Ctrl+K / Cmd+K")}
        onClick={onOpenCommandPalette}><Icon name="command" size={17}/></button>
      <button className="icon-btn" aria-label={t("Open context inspector", "باز کردن اطلاعات زمینه‌ای")}
        title={t("Context inspector", "اطلاعات زمینه‌ای")} onClick={onOpenInspector}>
        <Icon name="panelRight" size={17}/>
      </button>
      <button className="icon-btn" aria-label={t("Refresh engine status", "تازه‌سازی وضعیت موتور")}
        onClick={() => void refreshEngine()} disabled={probing}>
        <Icon name="refresh" size={16} className={probing ? "spin" : undefined}/>
      </button>
      <button className="btn btn-small" onClick={() => setPrefs({ lang: prefs.lang === "fa" ? "en" : "fa" })}>
        <Icon name="globe" size={15}/>{prefs.lang === "fa" ? "English" : "فارسی"}
      </button>
      <button className="icon-btn" aria-label={prefs.theme === "dark" ? t("Light theme", "پوستهٔ روشن") : t("Dark theme", "پوستهٔ تیره")}
        onClick={() => setPrefs({ theme: prefs.theme === "dark" ? "light" : "dark" })}>
        <Icon name={prefs.theme === "dark" ? "sun" : "moon"} size={16}/>
      </button>
    </header>
  );
}

export function ContextInspector({ onClose }: { onClose: () => void }) {
  const { t, route, navigate, connected, probe, probing } = useApp();
  const meta = route !== "bar" ? ROUTE_META[route] : null;
  return (
    <aside className="context-inspector" aria-label={t("Context inspector", "بازرس زمینه‌ای")}>
      <div className="context-inspector-head">
        <div>
          <span className="context-eyebrow">{t("CONTEXT", "زمینه")}</span>
          <strong>{t("Workspace inspector", "اطلاعات فضای کاری")}</strong>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label={t("Close inspector", "بستن پنل")}>
          <Icon name="x" size={17}/>
        </button>
      </div>
      {meta && (
        <section className="context-section">
          <span className="context-eyebrow">{t("CURRENT SPACE", "فضای فعلی")}</span>
          <div className="context-current">
            <Icon name={meta.icon} size={19}/>
            <div><strong>{t(meta.titleEn, meta.titleFa)}</strong><p>{t(meta.descEn, meta.descFa)}</p></div>
          </div>
        </section>
      )}
      <section className="context-section">
        <span className="context-eyebrow">{t("ENGINE STATUS", "وضعیت موتور")}</span>
        {probing ? <Badge>{t("Checking…", "در حال بررسی…")}</Badge>
          : connected ? <Badge tone="success">{t("Connected", "متصل")}</Badge>
          : <Badge tone="warning">{t("Not connected", "متصل نیست")}</Badge>}
        {probe?.version && <code className="context-version">{probe.version}</code>}
        <p className="context-muted">{t("Actions, approvals and physical safety remain controlled by the Engine.", "اجرا، تأییدها و ایمنی فیزیکی همچنان تحت کنترل موتور هستند.")}</p>
      </section>
      <section className="context-section">
        <span className="context-eyebrow">{t("QUICK ACCESS", "دسترسی سریع")}</span>
        <button className="context-link" onClick={() => navigate("activity", "sessions")}>
          <Icon name="sessions" size={16}/>{t("Sessions & recording", "نشست‌ها و ضبط")}
          <Icon name="chevronRight" size={14}/>
        </button>
        <button className="context-link" onClick={() => navigate("system", "diagnostics")}>
          <Icon name="diagnostics" size={16}/>{t("Diagnostics", "عیب‌یابی")}
          <Icon name="chevronRight" size={14}/>
        </button>
        <button className="context-link" onClick={() => navigate("connect")}>
          <Icon name="integrations" size={16}/>{t("Connections", "اتصالات")}
          <Icon name="chevronRight" size={14}/>
        </button>
      </section>
      <section className="context-section context-shortcut">
        <span className="context-eyebrow">{t("DESKTOP SHORTCUT", "میانبر دسکتاپ")}</span>
        <div><strong>Ctrl + Alt + G</strong><span>{t("Open Dynamic Notch", "باز کردن نوار هوشمند")}</span></div>
      </section>
    </aside>
  );
}
