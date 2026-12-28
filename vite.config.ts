import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Vite config for the browser build and the Tauri webview build.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
});
