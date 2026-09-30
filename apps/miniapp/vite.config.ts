import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

const disabledMockModuleId = "\0flumen-mock-data-disabled";

function optionalMockData(enabled: boolean): Plugin {
  return {
    name: "flumen-optional-mock-data",
    enforce: "pre",
    resolveId(source) {
      if (!enabled && source === "@flumen/mock-data") return disabledMockModuleId;
      return null;
    },
    load(id) {
      if (id !== disabledMockModuleId) return null;
      return "export function createMockCatalog() { throw new Error('Mock data is disabled'); }";
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const mockDataEnabled = env.VITE_USE_MOCK_DATA === "true";

  return {
    plugins: [optionalMockData(mockDataEnabled), react()],
    server: {
      port: 5174,
      host: "0.0.0.0",
      // Cloudflare quick tunnel (Telegram Mini App on phone).
      allowedHosts: true,
    },
  };
});
