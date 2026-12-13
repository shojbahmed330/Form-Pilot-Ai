import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    conditions: ["source"],
  },
  test: {
    projects: ["apps/web", "apps/api", "apps/worker", "packages/shared", "packages/testing"],
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
