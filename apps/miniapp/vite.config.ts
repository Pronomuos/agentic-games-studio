import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    host: "0.0.0.0",
    // Cloudflare quick tunnel (Telegram Mini App on phone).
    allowedHosts: true,
  },
});
