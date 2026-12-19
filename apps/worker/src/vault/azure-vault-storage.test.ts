import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AzureVaultStorage } from "./azure-vault-storage.js";

const accountKey = btoa("0123456789abcdef0123456789abcdef");
const pdfBytes = Buffer.from("%PDF-1.4 synthetic");

describe("AzureVaultStorage", () => {
  it("downloads quarantine blobs to an isolated temp file and promotes clean blobs via copy", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "formpilot-azure-vault-"));
    try {
      const calls: Array<{ method: string; url: string }> = [];
      const storage = new AzureVaultStorage({
        accountName: "formpilotdocs",
        accountKey,
        tempRoot,
        randomId: () => "11111111-1111-4111-8111-111111111111",
        fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
          const url = new URL(String(input));
          calls.push({ method: init?.method ?? "GET", url: url.toString() });
          if (init?.method === "GET") {
            return new Response(pdfBytes, {
              status: 200,
              headers: { "content-type": "application/pdf" },
            });
          }
          if (init?.method === "PUT") {
            return new Response(null, { status: 201 });
          }
          return new Response(null, { status: 404 });
        }) as typeof fetch,
      });

      const downloaded = await storage.downloadToTemp({
        bucket: "customer-document-quarantine",
        path: "cust/doc.pdf",
      });
      expect(await readFile(downloaded.tempFilePath)).toEqual(pdfBytes);
      expect(downloaded.tempFilePath.startsWith(tempRoot)).toBe(true);

      await storage.promote({
        sourceBucket: "customer-document-quarantine",
        sourcePath: "cust/doc.pdf",
        targetBucket: "customer-document-clean",
        targetPath: "cust/clean/doc.pdf",
      });
      expect(
        calls.some(
          (call) =>
            call.method === "PUT" &&
            call.url.includes("/customer-document-clean/cust/clean/doc.pdf"),
        ),
      ).toBe(true);

      await storage.cleanup(downloaded.tempFilePath);
      await expect(readFile(downloaded.tempFilePath)).rejects.toThrow();
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it("rejects traversal paths and fails closed on empty objects", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "formpilot-azure-vault-"));
    try {
      const storage = new AzureVaultStorage({
        accountName: "formpilotdocs",
        accountKey,
        tempRoot,
        fetchImpl: (async () => new Response(new Uint8Array(0), { status: 200 })) as typeof fetch,
      });
      await expect(
        storage.downloadToTemp({ bucket: "customer-document-quarantine", path: "../secret" }),
      ).rejects.toMatchObject({ code: "storage_path_invalid" });
      await expect(
        storage.downloadToTemp({ bucket: "customer-document-quarantine", path: "cust/empty.pdf" }),
      ).rejects.toMatchObject({ code: "storage_object_empty" });
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});
