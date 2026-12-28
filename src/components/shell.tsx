import { Icon } from "../icons";
import { ROUTES, ROUTE_META } from "../routes";
import { useApp } from "../state/AppState";
import { Badge, cx } from "./ui";

export function EngineBadge() {
  const { t, connected, probing, probe } = useApp();
  if (probing) return <Badge>{t("Checking engine…", "بررسی موتور…")}</Badge>;
  if (connected) return <Badge tone="success">{t("Engine ready", "موتور آماده است")}{probe?.version ? ` · ${probe.version}` : ""}</Badge>;
  return <Badge tone="warning">{t("Engine not connected", "موتور وصل نیست")}</Badge>;
}

export function Sidebar() {
  const { t, route, navigate, prefs, setPrefs, mobileNavOpen, setMobileNavOpen } = useApp();
  const collapsed = prefs.sidebarCollapsed;
  return (
    <aside className={cx("sidebar", collapsed && "is-collapsed", mobileNavOpen && "is-open")}>
      <div className="brand">
        <span className="brand-orb" aria-hidden="true" />
        {!collapsed && (
          <span className="brand-text">
            <strong className="hand">{t("DeskDive", "دسک‌دایو")}</strong>
            <small>{t("Desktop", "دسکتاپ")}</small>
          </span>
        )}
        <button className="icon-btn brand-toggle" aria-label={t("Toggle sidebar", "جمع‌کردن نوار کناری")}
          onClick={() => setPrefs({ sidebarCollapsed: !collapsed })}>
          <Icon name="panelLeft" size={16} />
        </button>
      </div>
      <nav className="nav" aria-label={t("Sections", "بخش‌ها")}>
        {ROUTES.map((id) => {
          const meta = ROUTE_META[id];
          return (
            <button key={id} className={cx("nav-item", route === id && "is-active")}
              aria-current={route === id ? "page" : undefined}
              title={collapsed ? t(meta.titleEn, meta.titleFa) : undefined}
              onClick={() => { navigate(id); setMobileNavOpen(false); }}>
              <Icon name={meta.icon} size={18} />
              {!collapsed && <span>{t(meta.titleEn, meta.titleFa)}</span>}
            </button>
          );
        })}
      </nav>
      <div className="sidebar-foot">
        {!collapsed && <EngineBadge />}
        <a className="nav-item nav-bar-link" href="#/bar" title={t("Floating bar", "نوار شناور")}>
          <Icon name="sparkle" size={18} />
          {!collapsed && <span>{t("Floating bar", "نوار شناور")}</span>}
        </a>
      </div>
    </aside>
  );
}

export function TopBar() {
  const { t, prefs, setPrefs, refreshEngine, probing, setMobileNavOpen, route } = useApp();
  const meta = route !== "bar" ? ROUTE_META[route] : null;
  return (
    <div className="topbar">
      <button className="icon-btn only-mobile" aria-label={t("Open menu", "باز کردن منو")} onClick={() => setMobileNavOpen(true)}>
        <Icon name="menu" size={18} />
      </button>
      <span className="topbar-title">{meta ? t(meta.titleEn, meta.titleFa) : ""}</span>
      <span className="topbar-spacer" />
      <button className="icon-btn" aria-label={t("Refresh engine status", "تازه‌سازی وضعیت موتور")}
        onClick={() => void refreshEngine()} disabled={probing}>
        <Icon name="refresh" size={16} className={probing ? "spin" : undefined} />
      </button>
      <button className="btn btn-small" onClick={() => setPrefs({ lang: prefs.lang === "fa" ? "en" : "fa" })}>
        <Icon name="globe" size={15} />{prefs.lang === "fa" ? "English" : "فارسی"}
      </button>
      <button className="icon-btn" aria-label={prefs.theme === "dark" ? t("Light theme", "پوستهٔ روشن") : t("Dark theme", "پوستهٔ تیره")}
        onClick={() => setPrefs({ theme: prefs.theme === "dark" ? "light" : "dark" })}>
        <Icon name={prefs.theme === "dark" ? "sun" : "moon"} size={16} />
      </button>
    </div>
  );
}
