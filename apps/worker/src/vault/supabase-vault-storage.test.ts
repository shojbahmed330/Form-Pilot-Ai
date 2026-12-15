import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupabaseVaultStorage, VaultStorageError } from "./supabase-vault-storage.js";

const baseUrl = "http://127.0.0.1:54321";
const serviceRoleKey = "service-role-key-that-is-long-enough";
const sourcePath = "customer-1/passport.pdf";
const cleanPath = "customer-1/clean/passport-v1.pdf";

let tempRoot: string;

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), "formpilot-vault-"));
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

function createStorage(responses: Response[], maxBytes?: number) {
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();

    if (next === undefined) {
      throw new Error("Unexpected fetch call");
    }

    return next;
  });

  return {
    storage: new SupabaseVaultStorage({
      url: baseUrl,
      serviceRoleKey,
      tempRoot,
      fetchImpl,
      ...(maxBytes === undefined ? {} : { maxBytes }),
    }),
    fetchImpl,
  };
}

describe("SupabaseVaultStorage", () => {
  it("downloads a quarantine object to a temp file and cleans it up", async () => {
    const { storage, fetchImpl } = createStorage([
      new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
    ]);

    const { tempFilePath } = await storage.downloadToTemp({
      bucket: "customer-document-quarantine",
      path: sourcePath,
    });

    expect(new Uint8Array(await readFile(tempFilePath))).toEqual(new Uint8Array([1, 2, 3]));
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      `${baseUrl}/storage/v1/object/customer-document-quarantine/${sourcePath}`,
    );

    await storage.cleanup(tempFilePath);
    await expect(access(tempFilePath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects missing objects without leaking the object path", async () => {
    const { storage } = createStorage([new Response("", { status: 404 })]);
    let message = "";

    try {
      await storage.downloadToTemp({
        bucket: "customer-document-quarantine",
        path: sourcePath,
      });
    } catch (error) {
      expect(error).toBeInstanceOf(VaultStorageError);
      message = error instanceof Error ? error.message : "unknown";
    }

    expect(message).toContain("storage_not_found");
    expect(message).not.toContain(sourcePath);
    expect(message).not.toContain(serviceRoleKey);
  });

  it("rejects oversized downloads before reading the body", async () => {
    const { storage } = createStorage(
      [
        new Response(new Uint8Array([1]), {
          status: 200,
          headers: { "Content-Length": "999999" },
        }),
      ],
      10,
    );

    await expect(
      storage.downloadToTemp({
        bucket: "customer-document-quarantine",
        path: sourcePath,
      }),
    ).rejects.toMatchObject({ code: "storage_object_too_large" });
  });

  it("promotes an object with the Storage move API", async () => {
    const { storage, fetchImpl } = createStorage([new Response("{}", { status: 200 })]);

    await storage.promote({
      sourceBucket: "customer-document-quarantine",
      sourcePath,
      targetBucket: "customer-document-vault",
      targetPath: cleanPath,
    });

    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(`${baseUrl}/storage/v1/object/move`);
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      bucketId: "customer-document-quarantine",
      sourceKey: sourcePath,
      destinationBucket: "customer-document-vault",
      destinationKey: cleanPath,
    });
  });

  it("fails promotion on a non-success response", async () => {
    const { storage } = createStorage([new Response("", { status: 500 })]);

    await expect(
      storage.promote({
        sourceBucket: "customer-document-quarantine",
        sourcePath,
        targetBucket: "customer-document-vault",
        targetPath: cleanPath,
      }),
    ).rejects.toMatchObject({ code: "storage_request_failed" });
  });

  it("rejects path traversal before any network call", async () => {
    const { storage, fetchImpl } = createStorage([]);

    await expect(
      storage.downloadToTemp({
        bucket: "customer-document-quarantine",
        path: "../escape.pdf",
      }),
    ).rejects.toMatchObject({ code: "storage_path_invalid" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
