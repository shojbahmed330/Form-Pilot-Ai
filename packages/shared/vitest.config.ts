import { defineConfig } from "vitest/config";
import { sharedSourceAliases } from "../../vitest.shared";

export default defineConfig({
  resolve: {
    alias: sharedSourceAliases,
    conditions: ["source"],
  },
  test: {
    environment: "node",
    globals: true,
  },
});
