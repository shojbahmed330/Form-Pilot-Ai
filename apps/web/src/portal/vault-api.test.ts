import { beforeEach, describe, expect, it, vi } from "vitest";

const customerId = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  rpc: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: { getUser: mocks.getUser },
    from: (table: string) => {
      if (table !== "customer_identities") {
        throw new Error(`Unexpected table ${table}`);
      }
      return {
        select: () => ({
          limit: () => ({
            maybeSingle: async () => ({
              data: { id: customerId, status: "active" },
              error: null,
            }),
          }),
        }),
      };
    },
    storage: {
      from: () => ({
        upload: mocks.upload,
        remove: mocks.remove,
      }),
    },
    rpc: mocks.rpc,
  },
}));

import { PortalDataError, uploadVaultDocument, validateVaultUploadFile } from "./api";

function testFile(name: string, type: string): File {
  const file = new File([new Uint8Array([1, 2, 3])], name, { type });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  return file;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  mocks.upload.mockResolvedValue({ error: null });
  mocks.remove.mockResolvedValue({ error: null });
  mocks.rpc.mockResolvedValue({
    data: {
      document_id: "doc-1",
      document_version_id: "version-1",
      version: 1,
      scan_status: "pending",
    },
    error: null,
  });
  vi.stubGlobal("crypto", {
    randomUUID: () => "uuid-1",
    subtle: {
      digest: vi.fn(async () => new Uint8Array(32).fill(0xab).buffer),
    },
  });
});

describe("vault upload client", () => {
  it("validates file type and size limits", () => {
    expect(validateVaultUploadFile(new File(["a"], "a.txt", { type: "text/plain" }))).toMatch(
      /choose a pdf/i,
    );
    expect(validateVaultUploadFile(new File([], "empty.pdf", { type: "application/pdf" }))).toMatch(
      /non-empty/i,
    );
  });

  it("uploads to quarantine and registers immutable version metadata", async () => {
    const file = testFile("passport.pdf", "application/pdf");

    const result = await uploadVaultDocument(file, "passport");

    expect(mocks.upload).toHaveBeenCalledWith(`${customerId}/uuid-1.pdf`, file, {
      contentType: "application/pdf",
      upsert: false,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("customer_register_document_version", {
      p_document_id: null,
      p_category: "passport",
      p_scope: "vault",
      p_reusable: true,
      p_mime_type: "application/pdf",
      p_size_bytes: file.size,
      p_sha256: "ab".repeat(32),
      p_storage_path: `${customerId}/uuid-1.pdf`,
      p_expires_at: null,
    });
    expect(result).toEqual({
      documentId: "doc-1",
      documentVersionId: "version-1",
      version: 1,
      scanStatus: "pending",
    });
  });

  it("removes the quarantined upload when registration RPC fails", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "document_storage_path_invalid" },
    });
    const file = testFile("passport.pdf", "application/pdf");

    await expect(uploadVaultDocument(file, "passport")).rejects.toBeInstanceOf(PortalDataError);
    expect(mocks.remove).toHaveBeenCalledWith([`${customerId}/uuid-1.pdf`]);
  });
});
