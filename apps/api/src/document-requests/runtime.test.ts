import { describe, expect, it } from "vitest";
import { loadDocumentRequestDependencies } from "./runtime.js";

describe("loadDocumentRequestDependencies", () => {
  it("leaves document requests disabled when nothing is configured", () => {
    expect(loadDocumentRequestDependencies({})).toBeUndefined();
    expect(
      loadDocumentRequestDependencies({
        SUPABASE_URL: " ",
        SUPABASE_SERVICE_ROLE_KEY: " ",
        DOCUMENT_REQUEST_QR_BASE_URL: " ",
      }),
    ).toBeUndefined();
  });

  it("wires the service when Supabase and the QR base URL are configured", () => {
    const service = loadDocumentRequestDependencies({
      SUPABASE_URL: "http://127.0.0.1:54321",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-key-that-is-long-enough",
      DOCUMENT_REQUEST_QR_BASE_URL: "https://app.formpilot.test",
    });

    expect(service).toBeDefined();
    expect(typeof service?.createDocumentRequest).toBe("function");
    expect(typeof service?.issueUploadToken).toBe("function");
    expect(typeof service?.resolveUploadToken).toBe("function");
  });

  it("fails startup when any one setting is missing", () => {
    const base = {
      SUPABASE_URL: "http://127.0.0.1:54321",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-key-that-is-long-enough",
      DOCUMENT_REQUEST_QR_BASE_URL: "https://app.formpilot.test",
    };

    for (const missing of Object.keys(base)) {
      const env: Record<string, string> = { ...base };
      delete env[missing];

      expect(() => loadDocumentRequestDependencies(env)).toThrow(/configured together/i);
    }
  });

  it("rejects a non-HTTPS QR base URL", () => {
    expect(() =>
      loadDocumentRequestDependencies({
        SUPABASE_URL: "http://127.0.0.1:54321",
        SUPABASE_SERVICE_ROLE_KEY: "service-role-key-that-is-long-enough",
        DOCUMENT_REQUEST_QR_BASE_URL: "http://app.formpilot.test",
      }),
    ).toThrow(/HTTPS/i);
  });

  it("does not echo the service-role key in validation errors", () => {
    const secret = "short-secret";
    let message = "";

    try {
      loadDocumentRequestDependencies({
        SUPABASE_URL: "http://127.0.0.1:54321",
        SUPABASE_SERVICE_ROLE_KEY: secret,
        DOCUMENT_REQUEST_QR_BASE_URL: "https://app.formpilot.test",
      });
    } catch (error) {
      message = error instanceof Error ? error.message : "unknown";
    }

    expect(message).not.toContain(secret);
  });
});
