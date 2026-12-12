import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");

describe("API Dockerfile", () => {
  it("uses the runtime PORT for the health check", () => {
    expect(dockerfile).toContain("process.env.PORT");
    expect(dockerfile).toContain("/health");
  });
});
