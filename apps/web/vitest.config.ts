import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { sharedSourceAliases } from "../../vitest.shared";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: sharedSourceAliases,
    conditions: ["source"],
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./src/test/setup.ts",
    css: false,
  },
});
