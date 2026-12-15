import { describe, expect, it, vi } from "vitest";
import { SupabaseVaultScanStore, VaultScanStoreError } from "./supabase-vault-scan-store.js";

const baseUrl = "http://127.0.0.1:54321";
const serviceRoleKey = "service-role-key-that-is-long-enough";
const documentVersionId = "11111111-1111-4111-8111-111111111111";
const cleanPath = "22222222-2222-4222-8222-222222222222/clean/passport.pdf";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createStore(responses: Response[]) {
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();

    if (next === undefined) {
      throw new Error("Unexpected fetch call");
    }

    return next;
  });

  return {
    store: new SupabaseVaultScanStore({
      url: baseUrl,
      serviceRoleKey,
      fetchImpl,
    }),
    fetchImpl,
  };
}

describe("SupabaseVaultScanStore", () => {
  it("marks a version clean through the trusted RPC", async () => {
    const { store, fetchImpl } = createStore([response({ scan_status: "clean" })]);

    await store.markClean({
      jobId: "job-1",
      documentVersionId,
      cleanBucket: "customer-document-vault",
      cleanPath,
      engine: "clamav",
      checkedAt: "2026-12-15T10:00:00.000Z",
    });

    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      `${baseUrl}/rest/v1/rpc/document_scan_mark_clean`,
    );
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      p_document_version_id: documentVersionId,
      p_engine: "clamav",
      p_checked_at: "2026-12-15T10:00:00.000Z",
      p_clean_bucket: "customer-document-vault",
      p_clean_path: cleanPath,
    });
  });

  it("records blocked status and validates the response", async () => {
    const { store, fetchImpl } = createStore([response({ scan_status: "malicious" })]);

    await store.markBlocked({
      jobId: "job-1",
      documentVersionId,
      status: "malicious",
      engine: "clamav",
      checkedAt: "2026-12-15T10:00:00.000Z",
    });

    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      `${baseUrl}/rest/v1/rpc/document_scan_mark_blocked`,
    );
  });

  it("records an error and validates the response", async () => {
    const { store, fetchImpl } = createStore([response({ scan_status: "error" })]);

    await store.markError({
      jobId: "job-1",
      documentVersionId,
      engine: "clamav",
      checkedAt: "2026-12-15T10:00:00.000Z",
    });

    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      `${baseUrl}/rest/v1/rpc/document_scan_mark_error`,
    );
  });

  it("fails closed on an unexpected RPC response", async () => {
    const { store } = createStore([response({ scan_status: "pending" })]);

    await expect(
      store.markClean({
        jobId: "job-1",
        documentVersionId,
        cleanBucket: "customer-document-vault",
        cleanPath,
        engine: "clamav",
        checkedAt: "2026-12-15T10:00:00.000Z",
      }),
    ).rejects.toMatchObject({ operation: "mark_clean_invalid_response" });
  });

  it("fails closed on an RPC error without leaking IDs or the service key", async () => {
    const { store } = createStore([response({ message: "denied" }, 403)]);
    let message = "";

    try {
      await store.markError({
        jobId: "job-1",
        documentVersionId,
        engine: "clamav",
        checkedAt: "2026-12-15T10:00:00.000Z",
      });
    } catch (error) {
      expect(error).toBeInstanceOf(VaultScanStoreError);
      message = error instanceof Error ? error.message : "unknown";
    }

    expect(message).toContain("rpc_request_failed");
    expect(message).not.toContain(documentVersionId);
    expect(message).not.toContain(serviceRoleKey);
  });

  it("rejects an invalid clean bucket or path before any network call", async () => {
    const { store, fetchImpl } = createStore([]);

    await expect(
      store.markClean({
        jobId: "job-1",
        documentVersionId,
        cleanBucket: "customer-document-quarantine",
        cleanPath,
        engine: "clamav",
        checkedAt: "2026-12-15T10:00:00.000Z",
      }),
    ).rejects.toMatchObject({ operation: "scan_clean_bucket_invalid" });
    await expect(
      store.markClean({
        jobId: "job-1",
        documentVersionId,
        cleanBucket: "customer-document-vault",
        cleanPath: "../escape.pdf",
        engine: "clamav",
        checkedAt: "2026-12-15T10:00:00.000Z",
      }),
    ).rejects.toMatchObject({ operation: "scan_clean_path_invalid" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
