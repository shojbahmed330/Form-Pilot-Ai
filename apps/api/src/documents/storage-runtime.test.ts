import { describe, expect, it } from "vitest";
import { loadDocumentAccessDependencies } from "./runtime.js";
import { loadDocumentStorageRuntime } from "./storage-runtime.js";

const serviceKey = "synthetic-service-role-key-123456";
const accountKey = btoa("0123456789abcdef0123456789abcdef");

describe("document storage provider runtime", () => {
  it("defaults to Supabase Storage and selects Azure Blob when configured", () => {
    const supabase = loadDocumentStorageRuntime({
      SUPABASE_URL: "https://project.supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    });
    expect(supabase.provider).toBe("supabase");
    expect(typeof supabase.storage.upload).toBe("function");
    expect(typeof supabase.storage.download).toBe("function");

    const azure = loadDocumentStorageRuntime({
      DOCUMENT_STORAGE_PROVIDER: "azure",
      AZURE_STORAGE_ACCOUNT_NAME: "formpilotdocs",
      AZURE_STORAGE_ACCOUNT_KEY: accountKey,
    });
    expect(azure.provider).toBe("azure");
    expect(typeof azure.storage.upload).toBe("function");

    expect(() => loadDocumentStorageRuntime({ DOCUMENT_STORAGE_PROVIDER: "azure" })).toThrow(
      /AZURE_STORAGE_ACCOUNT_NAME/,
    );
    expect(() => loadDocumentStorageRuntime({ DOCUMENT_STORAGE_PROVIDER: "gcs" })).toThrow(
      /supabase or azure/,
    );
  });

  it("issues Azure SAS read URLs through the document access dependency runtime", async () => {
    const deps = loadDocumentAccessDependencies(
      {
        SUPABASE_URL: "https://project.supabase.test",
        SUPABASE_SERVICE_ROLE_KEY: serviceKey,
        DOCUMENT_STORAGE_PROVIDER: "azure",
        AZURE_STORAGE_ACCOUNT_NAME: "formpilotdocs",
        AZURE_STORAGE_ACCOUNT_KEY: accountKey,
      },
      { now: () => new Date("2026-12-20T10:00:00.000Z") },
    );
    expect(deps).toBeDefined();
    const signed = await deps!.issuer.createSignedUrl({
      bucket: "customer-document-clean",
      objectPath: "customers/c1/passport.pdf",
      expiresInSeconds: 300,
    });
    expect(signed.url).toContain(
      "https://formpilotdocs.blob.core.windows.net/customer-document-clean/customers/c1/passport.pdf?",
    );
    expect(signed.url).toContain("sp=r");
    expect(signed.url).not.toContain(accountKey);
    expect(signed.expiresAt).toBe("2026-12-20T10:05:00.000Z");
  });
});
