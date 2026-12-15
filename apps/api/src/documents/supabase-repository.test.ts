import { describe, expect, it, vi } from "vitest";
import { SupabaseDocumentAccessRepository } from "./supabase-repository.js";

const baseUrl = "http://127.0.0.1:54321";
const serviceRoleKey = "service-role-key-that-is-long-enough";
const documentId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const versionId = "33333333-3333-4333-8333-333333333333";
const tenantId = "44444444-4444-4444-8444-444444444444";
const authUserId = "55555555-5555-4555-8555-555555555555";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createRepository(responses: Response[]) {
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();

    if (next === undefined) {
      throw new Error("Unexpected fetch call");
    }

    return next;
  });

  return {
    repository: new SupabaseDocumentAccessRepository({
      url: baseUrl,
      serviceRoleKey,
      fetchImpl,
    }),
    fetchImpl,
  };
}

describe("SupabaseDocumentAccessRepository", () => {
  it("maps a clean current version to the clean vault bucket", async () => {
    const { repository, fetchImpl } = createRepository([
      response([
        {
          id: documentId,
          customer_id: customerId,
          status: "active",
          current_version_id: versionId,
        },
      ]),
      response([
        {
          id: versionId,
          scan_status: "clean",
          storage_bucket: "customer-document-quarantine",
          storage_path: `${customerId}/passport.pdf`,
          clean_storage_bucket: "customer-document-vault",
          clean_storage_path: `${customerId}/clean/passport-v1.pdf`,
        },
      ]),
    ]);

    await expect(repository.findDocument(documentId)).resolves.toEqual({
      documentId,
      customerId,
      status: "active",
      scanStatus: "clean",
      bucket: "customer-document-vault",
      objectPath: `${customerId}/clean/passport-v1.pdf`,
    });

    const firstUrl = String(fetchImpl.mock.calls[0]?.[0]);
    const secondUrl = String(fetchImpl.mock.calls[1]?.[0]);
    expect(firstUrl).toContain("/rest/v1/customer_documents?");
    expect(firstUrl).toContain(`id=eq.${documentId}`);
    expect(secondUrl).toContain("/rest/v1/customer_document_versions?");
    expect(secondUrl).toContain(`id=eq.${versionId}`);
  });

  it("returns quarantine metadata for a pending version", async () => {
    const { repository } = createRepository([
      response([
        {
          id: documentId,
          customer_id: customerId,
          status: "active",
          current_version_id: versionId,
        },
      ]),
      response([
        {
          id: versionId,
          scan_status: "pending",
          storage_bucket: "customer-document-quarantine",
          storage_path: `${customerId}/passport.pdf`,
          clean_storage_bucket: null,
          clean_storage_path: null,
        },
      ]),
    ]);

    await expect(repository.findDocument(documentId)).resolves.toMatchObject({
      scanStatus: "pending",
      bucket: "customer-document-quarantine",
      objectPath: `${customerId}/passport.pdf`,
    });
  });

  it("fails closed when a clean row lacks clean storage fields", async () => {
    const { repository } = createRepository([
      response([
        {
          id: documentId,
          customer_id: customerId,
          status: "active",
          current_version_id: versionId,
        },
      ]),
      response([
        {
          id: versionId,
          scan_status: "clean",
          storage_bucket: "customer-document-quarantine",
          storage_path: `${customerId}/passport.pdf`,
          clean_storage_bucket: null,
          clean_storage_path: null,
        },
      ]),
    ]);

    await expect(repository.findDocument(documentId)).resolves.toMatchObject({
      scanStatus: "error",
      bucket: "customer-document-quarantine",
    });
  });

  it("returns undefined for an unknown document", async () => {
    const { repository } = createRepository([response([])]);

    await expect(repository.findDocument(documentId)).resolves.toBeUndefined();
  });

  it("treats any deletion request as pending", async () => {
    const pending = createRepository([response([{ id: "request-1" }])]);
    const clear = createRepository([response([])]);

    await expect(pending.repository.isDeletionPending(customerId)).resolves.toBe(true);
    await expect(clear.repository.isDeletionPending(customerId)).resolves.toBe(false);
  });

  it("treats a missing or inactive identity as unavailable", async () => {
    const missing = createRepository([response([])]);
    const suspended = createRepository([response([{ status: "suspended" }])]);
    const active = createRepository([response([{ status: "active" }])]);

    await expect(missing.repository.isCustomerDeleted(customerId)).resolves.toBe(true);
    await expect(suspended.repository.isCustomerDeleted(customerId)).resolves.toBe(true);
    await expect(active.repository.isCustomerDeleted(customerId)).resolves.toBe(false);
  });

  it("calls the trusted staff access RPC with the server-derived context", async () => {
    const { repository, fetchImpl } = createRepository([response(true)]);

    await expect(
      repository.canStaffReadDocument({
        customerId,
        tenantId,
        authUserId,
        role: "operator",
      }),
    ).resolves.toBe(true);

    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      `${baseUrl}/rest/v1/rpc/document_staff_can_read`,
    );
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      p_customer_id: customerId,
      p_auth_user_id: authUserId,
      p_organization_id: tenantId,
    });
  });

  it("rejects a non-boolean staff access response", async () => {
    const { repository } = createRepository([response({ allowed: true })]);

    await expect(
      repository.canStaffReadDocument({
        customerId,
        tenantId,
        authUserId,
        role: "operator",
      }),
    ).rejects.toThrow(/invalid response/i);
  });
});
