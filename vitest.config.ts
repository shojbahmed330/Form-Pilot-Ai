import { defineConfig } from "vitest/config";
import { sharedSourceAliases } from "./vitest.shared";

export default defineConfig({
  resolve: {
    alias: sharedSourceAliases,
    conditions: ["source"],
  },
  test: {
    projects: ["apps/web", "apps/api", "apps/worker", "packages/shared", "packages/testing"],
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
