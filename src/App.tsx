import { useEffect, useState } from "react";
import FloatingBar from "./bar/FloatingBar";
import CommandPalette from "./components/CommandPalette";
import { ContextInspector, TopBar, WorkspaceDock } from "./components/shell";
import { ConfirmDialog, ToastViewport } from "./components/ui";
import Onboarding from "./onboarding/Onboarding";
import { Activity, Connect, Home, Live, ModelsVoice, System } from "./pages/Sections";
import { useApp } from "./state/AppState";

const PAGES = { home: Home, live: Live, models: ModelsVoice, activity: Activity, connect: Connect, system: System };

export default function App() {
  const { route, onboardingOpen, refreshEngine, navigate, confirm } = useApp();
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const editing = Boolean(target?.isContentEditable || target?.closest("input, textarea, select, [role='textbox']"));
      const mod = event.ctrlKey || event.metaKey;
      const modalOpen = onboardingOpen || confirm !== null || commandPaletteOpen;
      // The Notch window must never navigate away from #/bar, modals own the
      // keyboard, and editor/browser shortcuts stay untouched while typing.
      if (route === "bar" || modalOpen || event.isComposing || event.altKey) return;
      if (!editing && mod && !event.shiftKey && !event.repeat && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandPaletteOpen(true);
      }
      if (!editing && mod && !event.shiftKey && event.key === ",") { event.preventDefault(); navigate("system", "settings"); }
      if (!editing && mod && !event.shiftKey && event.key.toLowerCase() === "r") { event.preventDefault(); void refreshEngine(); }
      if (event.key === "Escape" && !editing) setInspectorOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, refreshEngine, route, onboardingOpen, confirm, commandPaletteOpen]);

  // The Dynamic Notch is a separate Tauri webview window at #/bar.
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
    <div className="workbench-shell">
      <div className="workbench-main">
        <TopBar onOpenInspector={() => setInspectorOpen((open) => !open)} onOpenCommandPalette={() => setCommandPaletteOpen(true)} />
        <main className="content workbench-content" id="main">
          <Page />
        </main>
        <WorkspaceDock />
      </div>
      {inspectorOpen && (
        <>
          <button className="inspector-scrim" aria-label="Close inspector" onClick={() => setInspectorOpen(false)} />
          <ContextInspector onClose={() => setInspectorOpen(false)} />
        </>
      )}
      {onboardingOpen && <Onboarding />}
      {commandPaletteOpen && <CommandPalette onClose={() => setCommandPaletteOpen(false)} />}
      <ConfirmDialog />
      <ToastViewport />
    </div>
  );
}
