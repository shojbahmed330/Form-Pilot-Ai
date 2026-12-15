import { describe, expect, it } from "vitest";
import { loadDocumentAccessDependencies } from "./runtime.js";

describe("loadDocumentAccessDependencies", () => {
  it("leaves document access disabled when Supabase is not configured", () => {
    expect(loadDocumentAccessDependencies({})).toBeUndefined();
    expect(
      loadDocumentAccessDependencies({ SUPABASE_URL: "   ", SUPABASE_SERVICE_ROLE_KEY: "  " }),
    ).toBeUndefined();
  });

  it("wires both adapters when Supabase is configured", () => {
    const deps = loadDocumentAccessDependencies({
      SUPABASE_URL: "http://127.0.0.1:54321",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-key-that-is-long-enough",
    });

    expect(deps).toBeDefined();
    expect(typeof deps?.repository.findDocument).toBe("function");
    expect(typeof deps?.repository.canStaffReadDocument).toBe("function");
    expect(typeof deps?.issuer.createSignedUrl).toBe("function");
  });

  it("fails startup when only one Supabase setting is present", () => {
    expect(() =>
      loadDocumentAccessDependencies({
        SUPABASE_URL: "http://127.0.0.1:54321",
      }),
    ).toThrow(/configured together/i);
    expect(() =>
      loadDocumentAccessDependencies({
        SUPABASE_SERVICE_ROLE_KEY: "service-role-key-that-is-long-enough",
      }),
    ).toThrow(/configured together/i);
  });

  it("does not echo secret values in validation errors", () => {
    const secret = "short";
    let message = "";

    try {
      loadDocumentAccessDependencies({
        SUPABASE_URL: "http://127.0.0.1:54321",
        SUPABASE_SERVICE_ROLE_KEY: secret,
      });
    } catch (error) {
      message = error instanceof Error ? error.message : "unknown";
    }

    expect(message).not.toContain(secret);
  });
});
