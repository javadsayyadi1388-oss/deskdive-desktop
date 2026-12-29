import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { AppProvider } from "./state/AppState";
import "./styles.css";
import "./living-workspace.css";

const container = document.getElementById("root");
if (!container) throw new Error("Root element was not found");

createRoot(container).render(
  <StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </StrictMode>,
);
