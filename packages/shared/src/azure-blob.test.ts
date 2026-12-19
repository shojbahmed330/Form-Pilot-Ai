import { describe, expect, it } from "vitest";
import { AzureBlobClient, AzureBlobError } from "./azure-blob";

const accountKey = btoa("0123456789abcdef0123456789abcdef");

function createClient(handler: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  const client = new AzureBlobClient({
    accountName: "formpilotdocs",
    accountKey,
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      return handler(url, init);
    }) as typeof fetch,
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
  return { client, calls };
}

describe("AzureBlobClient", () => {
  it("downloads blobs with Shared Key auth headers and validated paths", async () => {
    const { client, calls } = createClient(
      () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        }),
    );

    const result = await client.download({
      container: "customer-document-clean",
      path: "customer one/file.pdf",
    });
    expect(Array.from(result.bytes)).toEqual([1, 2, 3]);
    expect(result.contentType).toBe("application/pdf");
    const call = calls[0]!;
    expect(call.url.hostname).toBe("formpilotdocs.blob.core.windows.net");
    expect(call.url.pathname).toBe("/customer-document-clean/customer%20one/file.pdf");
    const headers = new Headers(call.init?.headers);
    expect(headers.get("x-ms-version")).toBe("2023-11-03");
    expect(headers.get("x-ms-date")).toBe("Sun, 20 Dec 2026 10:00:00 GMT");
    expect(headers.get("authorization")).toMatch(/^SharedKey formpilotdocs:[A-Za-z0-9+/]+={0,2}$/);
    expect(call.url.toString()).not.toContain(accountKey);
    expect(headers.get("authorization")).not.toContain(accountKey);

    await expect(
      client.download({ container: "customer-document-clean", path: "../secret" }),
    ).rejects.toBeInstanceOf(AzureBlobError);
  });

  it("uploads blobs and promotes via download+upload", async () => {
    const uploaded: Uint8Array[] = [];
    const { client, calls } = createClient((_url, init) => {
      if (init?.method === "GET") {
        return new Response(new Uint8Array([4, 5, 6]), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      if (init?.method === "PUT") {
        const body = init.body as Uint8Array;
        uploaded.push(body);
        return new Response(null, { status: 201 });
      }
      return new Response(null, { status: 404 });
    });

    await client.copy({
      sourceContainer: "customer-document-quarantine",
      sourcePath: "customer/source.png",
      targetContainer: "customer-document-clean",
      targetPath: "customer/target.png",
    });

    expect(uploaded).toHaveLength(1);
    expect(Array.from(uploaded[0]!)).toEqual([4, 5, 6]);
    const put = calls.find((call) => call.init?.method === "PUT")!;
    expect(put.url.pathname).toBe("/customer-document-clean/customer/target.png");
    const headers = new Headers(put.init?.headers);
    expect(headers.get("x-ms-blob-type")).toBe("BlockBlob");
    expect(headers.get("content-type")).toBe("image/png");
    expect(headers.get("content-length")).toBe("3");
  });

  it("checks existence, lists blobs, reports versioning, and removes objects", async () => {
    const { client } = createClient((url, init) => {
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: url.pathname.endsWith("/missing") ? 404 : 200,
        });
      }
      if (url.pathname.endsWith("/customer-document-clean") && init?.method === "GET") {
        return new Response(
          "<EnumerationResults><Blobs><Blob><Name>cust/a.pdf</Name></Blob><Blob><Name>cust/b.png</Name></Blob></Blobs><NextMarker>next-token</NextMarker></EnumerationResults>",
          { status: 200 },
        );
      }
      if (url.pathname === "/" && url.searchParams.get("comp") === "properties") {
        return new Response(
          "<StorageServiceProperties><VersioningEnabled>true</VersioningEnabled></StorageServiceProperties>",
          {
            status: 200,
          },
        );
      }
      if (init?.method === "DELETE") return new Response(null, { status: 202 });
      return new Response(null, { status: 404 });
    });

    await expect(
      client.exists({ container: "customer-document-clean", path: "cust/a.pdf" }),
    ).resolves.toBe(true);
    await expect(
      client.exists({ container: "customer-document-clean", path: "missing" }),
    ).resolves.toBe(false);
    await expect(
      client.listBlobs({ container: "customer-document-clean", prefix: "cust/", limit: 2 }),
    ).resolves.toEqual({ entries: ["cust/a.pdf", "cust/b.png"], nextMarker: "next-token" });
    await expect(client.getContainerVersioning("customer-document-clean")).resolves.toBe("enabled");
    await expect(
      client.remove({ container: "customer-document-clean", path: "cust/a.pdf" }),
    ).resolves.toBeUndefined();
  });

  it("creates short-lived read-only service SAS URLs without exposing the account key", async () => {
    const { client } = createClient(() => undefined as never);
    const signed = await client.createReadSignedUrl({
      container: "customer-document-clean",
      path: "customer/file.pdf",
      expiresInSeconds: 300,
    });
    const url = new URL(signed.url);
    expect(url.origin).toBe("https://formpilotdocs.blob.core.windows.net");
    expect(url.pathname).toBe("/customer-document-clean/customer/file.pdf");
    expect(url.searchParams.get("sp")).toBe("r");
    expect(url.searchParams.get("sr")).toBe("b");
    expect(url.searchParams.get("spr")).toBe("https");
    expect(url.searchParams.get("st")).toBe("2026-12-20T09:59:00Z");
    expect(url.searchParams.get("se")).toBe("2026-12-20T10:05:00Z");
    expect(url.searchParams.get("sig")).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(signed.expiresAt).toBe("2026-12-20T10:05:00.000Z");
    expect(signed.url).not.toContain(accountKey);
    expect(signed.url).not.toContain("w=");
  });
});
