import type { IconName } from "./icons";

export const ROUTES = ["home", "live", "models", "activity", "connect", "system"] as const;
export type Route = (typeof ROUTES)[number];

export interface RouteMeta { id: Route; icon: IconName; titleEn: string; titleFa: string; descEn: string; descFa: string; }

export const ROUTE_META: Record<Route, RouteMeta> = {
  home: { id: "home", icon: "dashboard", titleEn: "Home", titleFa: "خانه", descEn: "Ask DeskDive, engine status and recent work.", descFa: "از دسک‌دایو بخواه، وضعیت موتور و کارهای اخیر." },
  live: { id: "live", icon: "desktop", titleEn: "Live", titleFa: "دسکتاپ زنده", descEn: "Desktop capture health and the pointer studio.", descFa: "سلامت ضبط دسکتاپ و استودیوی اشاره‌گر." },
  models: { id: "models", icon: "models", titleEn: "Models & Voice", titleFa: "مدل و صدا", descEn: "Model roles the engine reports, and voice readiness.", descFa: "نقش‌های مدلی که موتور گزارش می‌دهد و آمادگی صدا." },
  activity: { id: "activity", icon: "sessions", titleEn: "Activity", titleFa: "فعالیت", descEn: "Sessions, the live event stream and memory.", descFa: "نشست‌ها، جریان زندهٔ رویداد و حافظه." },
  connect: { id: "connect", icon: "integrations", titleEn: "Connect", titleFa: "اتصال‌ها", descEn: "Coding-agent hosts and real engine commands.", descFa: "میزبان‌های عامل کدنویسی و فرمان‌های واقعی موتور." },
  system: { id: "system", icon: "settings", titleEn: "System", titleFa: "سیستم", descEn: "Safety, diagnostics, settings and about.", descFa: "ایمنی، عیب‌یابی، تنظیمات و درباره." },
};

/** Legacy 14-page hashes land on their new section. */
const LEGACY: Record<string, Route> = {
  dashboard: "home", "live-desktop": "live", "pointer-studio": "live",
  "ai-models": "models", "voice-studio": "models", automation: "connect",
  sessions: "activity", memory: "activity", integrations: "connect",
  safety: "system", monitoring: "activity", diagnostics: "system",
  settings: "system", about: "system",
};

export function parseRoute(hash: string): Route | "bar" {
  const cleaned = hash.replace(/^#\/?/, "").split(/[?/]/)[0];
  if (cleaned === "bar") return "bar";
  if ((ROUTES as readonly string[]).includes(cleaned)) return cleaned as Route;
  return LEGACY[cleaned] ?? "home";
}
export function tabParam(hash: string): string | null {
  const q = hash.split("?")[1];
  return q ? new URLSearchParams(q).get("tab") : null;
}
