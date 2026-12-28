import { useEffect } from "react";
import FloatingBar from "./bar/FloatingBar";
import { Sidebar, TopBar } from "./components/shell";
import { ConfirmDialog, ToastViewport } from "./components/ui";
import Onboarding from "./onboarding/Onboarding";
import { Activity, Connect, Home, Live, ModelsVoice, System } from "./pages/Sections";
import { useApp } from "./state/AppState";

const PAGES = { home: Home, live: Live, models: ModelsVoice, activity: Activity, connect: Connect, system: System };

export default function App() {
  const { route, onboardingOpen, mobileNavOpen, setMobileNavOpen, refreshEngine, navigate } = useApp();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === ",") { e.preventDefault(); navigate("system", "settings"); }
      if (mod && e.key.toLowerCase() === "r") { e.preventDefault(); void refreshEngine(); }
      if (e.key === "Escape" && mobileNavOpen) setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen, navigate, refreshEngine, setMobileNavOpen]);

  // The floating bar is its own route: the Tauri bar window loads #/bar,
  // and it is demo-able in the browser at the same hash.
  if (route === "bar") {
    return (
      <>
        <FloatingBar />
        <ToastViewport />
      </>
    );
  }

  const Page = PAGES[route];
  return (
    <div className="shell">
      <Sidebar />
      {mobileNavOpen && (
        <div className="scrim" style={{ zIndex: 20 }} onClick={() => setMobileNavOpen(false)} aria-hidden="true" />
      )}
      <div className="shell-main">
        <TopBar />
        <main className="content" id="main">
          <Page />
        </main>
      </div>
      {onboardingOpen && <Onboarding />}
      <ConfirmDialog />
      <ToastViewport />
    </div>
  );
}
