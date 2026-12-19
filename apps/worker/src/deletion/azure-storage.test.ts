import { describe, expect, it } from "vitest";
import { AzureStorageAdapter } from "./azure-storage.js";

const accountKey = btoa("0123456789abcdef0123456789abcdef");

function adapter() {
  return new AzureStorageAdapter({
    accountName: "formpilotdocs",
    accountKey,
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      if (url.searchParams.get("comp") === "properties") {
        return new Response(
          "<StorageServiceProperties><VersioningEnabled>false</VersioningEnabled></StorageServiceProperties>",
          { status: 200 },
        );
      }
      if (url.searchParams.get("comp") === "list") {
        return new Response(
          "<EnumerationResults><Blobs><Blob><Name>customers/c1/a.pdf</Name></Blob><Blob><Name>customers/c1/b.png</Name></Blob></Blobs><NextMarker>m2</NextMarker></EnumerationResults>",
          { status: 200 },
        );
      }
      if (method === "HEAD") {
        return new Response(null, { status: url.pathname.endsWith("/missing") ? 404 : 200 });
      }
      if (method === "DELETE") return new Response(null, { status: 202 });
      return new Response(null, { status: 404 });
    }) as typeof fetch,
  });
}

describe("AzureStorageAdapter", () => {
  it("lists/deletes/exists and reports blob versioning safely", async () => {
    const storage = adapter();
    await expect(storage.getBucketVersioning("customer-document-clean")).resolves.toBe("disabled");
    await expect(
      storage.list({ bucket: "customer-document-clean", prefix: "customers/c1/", limit: 10 }),
    ).resolves.toEqual({
      entries: [
        { path: "customers/c1/a.pdf", kind: "object" },
        { path: "customers/c1/b.png", kind: "object" },
      ],
      nextCursor: "m2",
    });
    await expect(
      storage.exists({ bucket: "customer-document-clean", path: "customers/c1/a.pdf" }),
    ).resolves.toBe(true);
    await expect(
      storage.exists({ bucket: "customer-document-clean", path: "missing" }),
    ).resolves.toBe(false);
    await expect(
      storage.remove({
        bucket: "customer-document-clean",
        paths: ["customers/c1/a.pdf", "missing"],
      }),
    ).resolves.toEqual([
      { path: "customers/c1/a.pdf", status: "deleted" },
      { path: "missing", status: "absent" },
    ]);
    await expect(
      storage.remove({ bucket: "customer-document-clean", paths: ["../bad"] }),
    ).resolves.toEqual([
      { path: "../bad", status: "failed", errorCode: "storage_delete_invalid_path" },
    ]);
  });
});
