import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon, type IconName } from "../icons";
import { ROUTE_META, ROUTES, type Route } from "../routes";
import { openDynamicNotch } from "../engine/adapter";
import { useApp } from "../state/AppState";

export interface CommandPaletteItem {
  id: string;
  en: string;
  fa: string;
  keywords: string[];
  icon: IconName;
  run: () => void;
}

/** Fold Arabic/Persian letter variants and ZWNJ so fa search matches either keyboard. */
export function normalizeSearchText(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase()
    .replaceAll("ي", "ی").replaceAll("ك", "ک").replaceAll("ة", "ه")
    .replaceAll("‌", " ").replace(/\s+/g, " ").trim();
}

/** Pure, case-insensitive filtering shared with the palette regression tests. */
export function filterCommands(items: CommandPaletteItem[], query: string): CommandPaletteItem[] {
  const needle = normalizeSearchText(query);
  if (!needle) return items;
  return items.filter((item) =>
    [item.en, item.fa, ...item.keywords]
      .some((value) => normalizeSearchText(value).includes(needle)),
  );
}

export default function CommandPalette({ onClose }: { onClose: () => void }) {
  const { t, navigate, refreshEngine, runKind, toggleStream, streamState, pushToast } = useApp();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const commands = useMemo<CommandPaletteItem[]>(() => [
    ...ROUTES.map((route: Route) => ({
      id: "workspace-" + route,
      en: "Open " + ROUTE_META[route].titleEn + " workspace",
      fa: "باز کردن فضای کاری " + ROUTE_META[route].titleFa,
      keywords: [ROUTE_META[route].titleEn, ROUTE_META[route].titleFa, ROUTE_META[route].descEn, ROUTE_META[route].descFa],
      icon: ROUTE_META[route].icon,
      run: () => navigate(route),
    })),
    {
      id: "open-settings",
      en: "Open System settings",
      fa: "باز کردن تنظیمات سیستم",
      keywords: ["preferences", "settings", "تنظیمات"],
      icon: "settings",
      run: () => navigate("system", "settings"),
    },
    {
      id: "refresh-engine",
      en: "Refresh Engine status",
      fa: "به‌روزرسانی وضعیت موتور",
      keywords: ["connection", "health", "refresh", "اتصال", "سلامت"],
      icon: "refresh",
      run: () => { void refreshEngine(); },
    },
    {
      id: "run-doctor",
      en: "Run Engine health diagnostics",
      fa: "اجرای عیب‌یابی سلامت موتور",
      keywords: ["doctor", "health", "diagnostics", "سلامت", "عیب‌یابی"],
      icon: "diagnostics",
      run: () => { void runKind("doctor"); },
    },
    {
      id: "run-auth-diagnostics",
      en: "Run Engine authentication diagnostics",
      fa: "اجرای عیب‌یابی احراز هویت موتور",
      keywords: ["doctor auth", "credentials", "authentication", "اعتبارنامه"],
      icon: "shieldCheck",
      run: () => { void runKind("doctor_auth"); },
    },
    {
      id: "run-self-check",
      en: "Run Engine self-check",
      fa: "اجرای بررسی داخلی موتور",
      keywords: ["self check", "self_check", "verify", "بررسی"],
      icon: "check",
      run: () => { void runKind("self_check"); },
    },
    {
      id: "toggle-events",
      en: streamState === "running" ? "Stop live Engine events" : "Start live Engine events",
      fa: streamState === "running" ? "توقف رویدادهای زنده موتور" : "شروع رویدادهای زنده موتور",
      keywords: ["activity", "events", "stream", "timeline", "رویداد", "فعالیت"],
      icon: "monitoring",
      run: () => { void toggleStream(); },
    },
    {
      id: "open-notch",
      en: "Open Dynamic Notch",
      fa: "باز کردن Dynamic Notch",
      keywords: ["command bar", "floating bar", "notch", "نوار فرمان"],
      icon: "command",
      run: () => {
        void openDynamicNotch().catch((error) =>
          pushToast("error", t("Could not open Dynamic Notch", "بازکردن نوار هوشمند ناموفق بود"),
            error instanceof Error ? error.message : String(error)));
      },
    },
  ], [navigate, pushToast, refreshEngine, runKind, streamState, t, toggleStream]);

  const results = useMemo(() => filterCommands(commands, query), [commands, query]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    searchRef.current?.focus();
    return () => {
      // Return keyboard focus to whatever opened the palette (Ctrl+K keeps
      // the user's place; the topbar trigger is only a fallback).
      if (previous && document.contains(previous)) previous.focus();
      else document.querySelector<HTMLElement>("[data-command-palette-trigger='true']")?.focus();
    };
  }, []);

  useEffect(() => {
    document.getElementById("command-palette-option-" + selectedIndex)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  useEffect(() => {
    setSelectedIndex((current) => Math.min(current, Math.max(0, results.length - 1)));
  }, [results.length]);

  const execute = (item: CommandPaletteItem) => {
    onClose();
    item.run();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === "ArrowDown" && results.length) {
      event.preventDefault();
      setSelectedIndex((index) => (index + 1) % results.length);
      return;
    }
    if (event.key === "ArrowUp" && results.length) {
      event.preventDefault();
      setSelectedIndex((index) => (index - 1 + results.length) % results.length);
      return;
    }
    if (event.key === "Enter" && event.target instanceof HTMLInputElement && results[selectedIndex]) {
      event.preventDefault();
      execute(results[selectedIndex]);
      return;
    }
    if (event.key === "Tab") {
      const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
        "input:not([disabled]), button:not([disabled])",
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <div className="command-palette-scrim" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div
        ref={panelRef}
        className="command-palette-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-palette-title"
        onKeyDown={onKeyDown}
      >
        <div className="command-palette-heading">
          <div className="command-palette-title-wrap">
            <Icon name="command" size={18}/>
            <strong id="command-palette-title">{t("Command palette", "فهرست فرمان‌ها")}</strong>
          </div>
          <kbd>Esc</kbd>
        </div>
        <label className="command-palette-search">
          <Icon name="search" size={17}/>
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setSelectedIndex(0); }}
            placeholder={t("Search workspaces and supported actions…", "جست‌وجوی فضاهای کاری و فرمان‌های مجاز…")}
            aria-label={t("Search commands", "جست‌وجوی فرمان‌ها")}
            aria-autocomplete="list"
            aria-controls="command-palette-results"
            aria-activedescendant={results.length ? "command-palette-option-" + selectedIndex : undefined}
          />
          <kbd>Ctrl / ⌘ K</kbd>
        </label>
        <div className="command-palette-results" id="command-palette-results" role="listbox"
          aria-label={t("Available commands", "فرمان‌های موجود")}>
          {results.length ? results.map((item, index) => (
            <button
              type="button"
              role="option"
              aria-selected={index === selectedIndex}
              id={"command-palette-option-" + index}
              key={item.id}
              className="command-palette-item"
              onMouseEnter={() => setSelectedIndex(index)}
              onClick={() => execute(item)}
            >
              <Icon name={item.icon} size={17}/>
              <span>{t(item.en, item.fa)}</span>
              <Icon name="chevronRight" size={14} className="command-palette-item-arrow"/>
            </button>
          )) : (
            <div className="command-palette-empty" role="status">
              {t("No matching commands.", "فرمانی با این عبارت پیدا نشد.")}
            </div>
          )}
        </div>
        <div className="command-palette-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> {t("Navigate", "حرکت")}</span>
          <span><kbd>Enter</kbd> {t("Run command", "اجرای فرمان")}</span>
          <span><kbd>Ctrl / ⌘ ,</kbd> {t("Settings", "تنظیمات")}</span>
          <span><kbd>Ctrl / ⌘ R</kbd> {t("Refresh Engine", "به‌روزرسانی موتور")}</span>
          <span>{t("Only supported actions are listed", "فقط فرمان‌های پشتیبانی‌شده نمایش داده می‌شوند")}</span>
        </div>
      </div>
    </div>
  );
}
