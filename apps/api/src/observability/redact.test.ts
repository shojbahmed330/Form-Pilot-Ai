import { describe, expect, it } from "vitest";
import { REDACT_CENSOR, REDACT_PATHS } from "./redact";

describe("log redaction paths", () => {
  it("covers credentials, tokens, and document data", () => {
    const paths = REDACT_PATHS.join(" ");

    expect(paths).toContain("authorization");
    expect(paths).toContain("cookie");
    expect(paths).toContain("token");
    expect(paths).toContain("secret");
    expect(paths).toContain("apiKey");
    expect(paths).toContain("serviceRoleKey");
    expect(paths).toContain("document");
    expect(REDACT_CENSOR).toBe("[REDACTED]");
  });
});
