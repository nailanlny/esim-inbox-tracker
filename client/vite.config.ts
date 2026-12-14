import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Never drift to 5174 when 5173 is taken: the API only allows this origin (CORS), so a UI on
    // another port can't log in. Better to fail loudly.
    strictPort: true,
  },
});
