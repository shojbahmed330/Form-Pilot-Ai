import { describe, expect, it } from "vitest";
import { asUuid, isUuid } from "./ids";

describe("UUID helpers", () => {
  it("brands a valid UUID", () => {
    const value = asUuid("00000000-0000-4000-8000-000000000001");
    expect(isUuid(value)).toBe(true);
  });

  it("rejects invalid UUIDs", () => {
    expect(() => asUuid("not-a-uuid")).toThrow();
    expect(isUuid("not-a-uuid")).toBe(false);
  });
});
