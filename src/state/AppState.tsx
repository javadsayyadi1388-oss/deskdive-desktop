import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  EngineError, connectHost as bridgeConnect, disconnectHost as bridgeDisconnect, extractFacts, isBridge, parseConnectOutcome, probeEngine,
  redact, redactValue, runEngine, safeJson, startEventStream,
  type ConnectHost, type EventStreamHandle,
} from "../engine/adapter";
import type { EngineCommandKind, EngineEvent, EngineFacts, EngineProbe, EngineRunResult, Json } from "../engine/types";
import { parseRoute, type Route } from "../routes";

export type Theme = "light" | "dark";
export type Lang = "fa" | "en";
export type BarMode = "do" | "show";
export type SafetyPreset = "careful" | "balanced" | "faster";

export interface PointerSettings { trail: number; radius: number; ripple: boolean; ring: boolean; }
export interface AppPrefs {
  theme: Theme; lang: Lang; sidebarCollapsed: boolean; enginePath: string;
  pointer: PointerSettings; onboardingDone: boolean; safety: SafetyPreset; barMode: BarMode;
}
export interface ToastItem { id: string; tone: "info" | "success" | "warning" | "error"; title: string; detail?: string; }
export interface ConfirmRequest { title: string; body: string; confirmLabel: string; cancelLabel: string; onConfirm: () => void | Promise<void>; }
export interface RunRecord {
  id: string; kind: string; command: string; at: string; ok: boolean;
  code: number | null; durationMs: number; timedOut?: boolean; stdout: string; stderr: string;
}

export const PREFS_KEY = "deskdive-desktop.gui.v2";
export const DEFAULT_PREFS: AppPrefs = {
  theme: "dark", lang: "fa", sidebarCollapsed: false, enginePath: "",
  pointer: { trail: 18, radius: 26, ripple: true, ring: true },
  onboardingDone: false, safety: "balanced", barMode: "show",
};
export const COMMAND_LINES: Record<EngineCommandKind, string> = {
  probe: "deskdive --version", help: "deskdive --help",
  doctor: "deskdive doctor --json", doctor_auth: "deskdive doctor --json --auth",
  self_check: "deskdive self-check",
};

function readPrefs(): AppPrefs {
  let prefs = { ...DEFAULT_PREFS };
  try {
    const raw = localStorage.getItem(PREFS_KEY) ?? localStorage.getItem("deskdive-desktop.gui.v1");
    if (raw) {
      const p = JSON.parse(raw) as Partial<AppPrefs>;
      prefs = {
        theme: p.theme === "light" ? "light" : "dark",
        lang: p.lang === "en" ? "en" : "fa",
        sidebarCollapsed: Boolean(p.sidebarCollapsed),
        enginePath: typeof p.enginePath === "string" ? p.enginePath : "",
        pointer: { ...DEFAULT_PREFS.pointer, ...(p.pointer ?? {}) },
        onboardingDone: Boolean(p.onboardingDone),
        safety: p.safety === "careful" || p.safety === "faster" ? p.safety : "balanced",
        barMode: p.barMode === "do" ? "do" : "show",
      };
    }
  } catch { /* keep defaults */ }
  // Explicit URL overrides (deep links / screenshots): ?lang=en&theme=dark
  const q = new URLSearchParams(window.location.search);
  if (q.get("lang") === "en" || q.get("lang") === "fa") prefs.lang = q.get("lang") as Lang;
  if (q.get("theme") === "dark" || q.get("theme") === "light") prefs.theme = q.get("theme") as Theme;
  return prefs;
}

let seq = 0;
const newId = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

interface Ctx {
  prefs: AppPrefs; setPrefs: (patch: Partial<AppPrefs>) => void;
  lang: Lang; t: (en: string, fa: string) => string;
  route: Route | "bar"; navigate: (r: Route, tab?: string) => void;
  connected: boolean; bridge: boolean; probe: EngineProbe | null; probing: boolean;
  doctor: Json | null; doctorAt: string | null; facts: EngineFacts;
  history: RunRecord[]; events: EngineEvent[]; streamState: "idle" | "running" | "error"; streamError: string;
  refreshEngine: () => Promise<void>;
  runKind: (kind: EngineCommandKind) => Promise<EngineRunResult | null>;
  connect: (host: ConnectHost) => Promise<EngineRunResult | null>;
  disconnect: (host: ConnectHost) => Promise<EngineRunResult | null>;
  toggleStream: () => Promise<void>; clearEvents: () => void;
  toasts: ToastItem[]; pushToast: (tone: ToastItem["tone"], title: string, detail?: string) => void;
  confirm: ConfirmRequest | null; askConfirm: (c: ConfirmRequest) => void; closeConfirm: () => void;
  onboardingOpen: boolean; setOnboardingOpen: (open: boolean) => void;
  mobileNavOpen: boolean; setMobileNavOpen: (open: boolean) => void;
}
const AppCtx = createContext<Ctx | null>(null);
export function useApp(): Ctx {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error("useApp outside AppProvider");
  return ctx;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefsState] = useState<AppPrefs>(readPrefs);
  const [route, setRoute] = useState<Route | "bar">(() => parseRoute(window.location.hash));
  const [probe, setProbe] = useState<EngineProbe | null>(null);
  const [probing, setProbing] = useState(true);
  const [doctor, setDoctor] = useState<Json | null>(null);
  const [doctorAt, setDoctorAt] = useState<string | null>(null);
  const [history, setHistory] = useState<RunRecord[]>([]);
  const [events, setEvents] = useState<EngineEvent[]>([]);
  const [streamState, setStreamState] = useState<Ctx["streamState"]>("idle");
  const [streamError, setStreamError] = useState("");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const streamRef = useRef<EventStreamHandle | null>(null);
  const streamStartingRef = useRef(false);
  const bridge = isBridge();

  const t = useCallback((en: string, fa: string) => (prefs.lang === "fa" ? fa : en), [prefs.lang]);

  const setPrefs = useCallback((patch: Partial<AppPrefs>) => {
    setPrefsState((prev) => {
      const next = { ...prev, ...patch, pointer: patch.pointer ? { ...prev.pointer, ...patch.pointer } : prev.pointer };
      try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  }, []);

  // Main window and Notch are separate webviews sharing localStorage;
  // keep language/theme/engine path in sync without a reload.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === PREFS_KEY) setPrefsState(readPrefs());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.lang = prefs.lang;
    document.documentElement.dir = prefs.lang === "fa" ? "rtl" : "ltr";
    document.documentElement.dataset.theme = prefs.theme;
  }, [prefs.lang, prefs.theme]);

  useEffect(() => {
    const onHash = () => { setRoute(parseRoute(window.location.hash)); setMobileNavOpen(false); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const navigate = useCallback((r: Route, tab?: string) => {
    window.location.hash = tab ? `#/${r}?tab=${tab}` : `#/${r}`;
  }, []);

  const pushToast = useCallback((tone: ToastItem["tone"], title: string, detail?: string) => {
    const id = newId("toast");
    setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 5200);
  }, []);

  const record = useCallback((kind: string, command: string, result: EngineRunResult) => {
    setHistory((prev) => [{
      id: newId("run"), kind, command, at: new Date().toISOString(),
      ok: result.ok, code: result.code, durationMs: result.durationMs,
      timedOut: result.timedOut, stdout: redact(result.stdout), stderr: redact(result.stderr),
    }, ...prev].slice(0, 60));
  }, []);

  const runKind = useCallback(async (kind: EngineCommandKind): Promise<EngineRunResult | null> => {
    if (!bridge) {
      pushToast("warning", t("Engine not connected", "موتور وصل نیست"),
        t("Open the installed DeskDive Desktop app to run engine commands.", "برای اجرای فرمان موتور، برنامهٔ نصب‌شدهٔ دسک‌دایو را باز کنید."));
      return null;
    }
    try {
      const result = await runEngine(kind, prefs.enginePath);
      record(kind, COMMAND_LINES[kind], result);
      if (kind === "doctor" || kind === "doctor_auth") {
        const parsed = safeJson(result.stdout);
        if (parsed) { setDoctor(redactValue(parsed)); setDoctorAt(new Date().toISOString()); }
      }
      if (!result.ok) pushToast("error", t("Command failed", "فرمان ناموفق بود"), redact(result.stderr || result.stdout).slice(0, 220));
      return result;
    } catch (error) {
      const msg = error instanceof EngineError ? error.shape.userMessage : String(error);
      pushToast("error", t("Engine error", "خطای موتور"), msg);
      return null;
    }
  }, [bridge, prefs.enginePath, pushToast, record, t]);

  const refreshEngine = useCallback(async () => {
    setProbing(true);
    try {
      const result = await probeEngine(prefs.enginePath);
      setProbe(result);
      if (result.phase === "ready") {
        const doc = await runEngine("doctor", prefs.enginePath).catch(() => null);
        if (doc) {
          record("doctor", COMMAND_LINES.doctor, doc);
          const parsed = safeJson(doc.stdout);
          if (parsed) { setDoctor(redactValue(parsed)); setDoctorAt(new Date().toISOString()); }
        }
      } else {
        setDoctor(null); setDoctorAt(null);
      }
    } finally { setProbing(false); }
  }, [prefs.enginePath, record]);

  useEffect(() => { void refreshEngine(); }, [refreshEngine]);

  // First run (or engine missing on a fresh install): show onboarding once.
  useEffect(() => {
    if (!probing && !prefs.onboardingDone && route !== "bar") setOnboardingOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probing]);

  const connect = useCallback(async (host: ConnectHost): Promise<EngineRunResult | null> => {
    if (!bridge) {
      pushToast("warning", t("Engine not connected", "موتور وصل نیست"),
        t("Connecting a host needs the installed desktop app.", "اتصال میزبان به برنامهٔ دسکتاپ نصب‌شده نیاز دارد."));
      return null;
    }
    try {
      const result = await bridgeConnect(host, prefs.enginePath);
      record(`connect:${host}`, `deskdive connect ${host}`, result);
      const outcome = parseConnectOutcome(result);
      pushToast(result.ok && outcome !== "unknown" ? "success" : "error",
        !result.ok || outcome === "unknown"
          ? t(`Could not connect ${host}`, `اتصال ${host} ناموفق بود`)
          : outcome === "already_connected"
            ? t(`${host}: an entry already exists (kept as-is; it may be customized or stale)`, `${host}: ورودی از قبل وجود دارد (دست‌نخورده ماند؛ ممکن است سفارشی یا قدیمی باشد)`)
            : t(`Registered DeskDive for ${host}`, `دسک‌دایو برای ${host} ثبت شد`),
        redact(result.stderr).slice(0, 220) || undefined);
      return result;
    } catch (error) {
      pushToast("error", t("Engine error", "خطای موتور"), error instanceof EngineError ? error.shape.userMessage : String(error));
      return null;
    }
  }, [bridge, prefs.enginePath, pushToast, record, t]);

  const disconnect = useCallback(async (host: ConnectHost): Promise<EngineRunResult | null> => {
    if (!bridge) {
      pushToast("warning", t("Engine not connected", "موتور وصل نیست"),
        t("Disconnecting a host needs the installed desktop app.", "قطع اتصال میزبان به برنامهٔ دسکتاپ نصب‌شده نیاز دارد."));
      return null;
    }
    try {
      const result = await bridgeDisconnect(host, prefs.enginePath);
      record(`disconnect:${host}`, `deskdive disconnect ${host}`, result);
      const outcome = parseConnectOutcome(result);
      pushToast(result.ok && outcome !== "unknown" ? "success" : "error",
        !result.ok || outcome === "unknown"
          ? t(`Could not disconnect ${host}`, `قطع اتصال ${host} ناموفق بود`)
          : outcome === "already_disconnected"
            ? t(`${host}: no managed entry was removed (a customized entry may remain)`, `${host}: ورودی مدیریت‌شده‌ای حذف نشد (ممکن است ورودی سفارشی باقی مانده باشد)`)
            : t(`Removed DeskDive registration for ${host}`, `ثبت دسک‌دایو برای ${host} حذف شد`),
        redact(result.stderr).slice(0, 220) || undefined);
      return result;
    } catch (error) {
      pushToast("error", t("Engine error", "خطای موتور"), error instanceof EngineError ? error.shape.userMessage : String(error));
      return null;
    }
  }, [bridge, prefs.enginePath, pushToast, record, t]);


  const toggleStream = useCallback(async () => {
    if (streamStartingRef.current) return;
    if (streamRef.current) {
      await streamRef.current.stop().catch(() => undefined);
      streamRef.current = null; setStreamState("idle");
      return;
    }
    if (!bridge) {
      setStreamState("error");
      setStreamError(t("Live events need the installed desktop app and a connected engine.", "رویداد زنده به برنامهٔ دسکتاپ و موتور متصل نیاز دارد."));
      return;
    }
    streamStartingRef.current = true;
    try {
      setStreamError("");
      streamRef.current = await startEventStream(
        (event) => setEvents((prev) => prev.some((item) => item.id === event.id)
          ? prev : [event, ...prev].slice(0, 400)),
        (reason) => { streamRef.current = null; setStreamState("error"); setStreamError(reason); },
      );
      setStreamState("running");
    } catch (error) {
      setStreamState("error");
      setStreamError(error instanceof EngineError ? error.shape.userMessage : String(error));
    } finally {
      streamStartingRef.current = false;
    }
  }, [bridge, t]);

  useEffect(() => () => { void streamRef.current?.stop().catch(() => undefined); }, []);

  const value = useMemo<Ctx>(() => ({
    prefs, setPrefs, lang: prefs.lang, t, route, navigate,
    connected: probe?.phase === "ready", bridge, probe, probing,
    doctor, doctorAt, facts: extractFacts(doctor), history, events, streamState, streamError,
    refreshEngine, runKind, connect, disconnect, toggleStream,
    clearEvents: () => setEvents([]),
    toasts, pushToast, confirm,
    askConfirm: (request: ConfirmRequest) => setConfirm((current) => current ?? request),
    closeConfirm: () => setConfirm(null),
    onboardingOpen, setOnboardingOpen, mobileNavOpen, setMobileNavOpen,
  }), [prefs, setPrefs, t, route, navigate, bridge, probe, probing, doctor, doctorAt, history, events,
    streamState, streamError, refreshEngine, runKind, connect, disconnect, toggleStream, toasts, pushToast,
    confirm, onboardingOpen, mobileNavOpen]);

  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
