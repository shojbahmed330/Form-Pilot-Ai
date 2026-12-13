import { describe, expect, it } from "vitest";
import { StorageApiError, SupabaseStorageAdapter } from "./supabase-storage.js";

const url = "https://project.supabase.co";
const serviceRoleKey = "test-service-role-key-0123456789abcdef";

type RecordedRequest = {
  url: string;
  method: string;
  headers: Headers;
  body?: string;
};

function createFetch(handler: (request: RecordedRequest) => Response | Promise<Response>): {
  fetchImpl: typeof fetch;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const recorded: RecordedRequest = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      ...(typeof init?.body === "string" ? { body: init.body } : {}),
    };
    requests.push(recorded);
    return handler(recorded);
  }) as typeof fetch;

  return { fetchImpl, requests };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Supabase Storage adapter", () => {
  it("lists pages and classifies virtual folders", async () => {
    const { fetchImpl, requests } = createFetch((request) => {
      const body = JSON.parse(request.body ?? "{}") as { offset: number };

      if (body.offset === 0) {
        return json([
          { name: "nested", id: null, metadata: null },
          { name: "passport.pdf", id: "1", metadata: { size: 10 } },
        ]);
      }

      return json([{ name: "proof.pdf", id: "2", metadata: { size: 20 } }]);
    });
    const adapter = new SupabaseStorageAdapter({ url, serviceRoleKey, fetchImpl });

    const first = await adapter.list({ bucket: "docs", prefix: "customers/1", limit: 2 });
    const second = await adapter.list({
      bucket: "docs",
      prefix: "customers/1",
      ...(first.nextCursor === undefined ? {} : { cursor: first.nextCursor }),
      limit: 2,
    });

    expect(first.entries).toEqual([
      { path: "customers/1/nested", kind: "folder" },
      { path: "customers/1/passport.pdf", kind: "object" },
    ]);
    expect(first.nextCursor).toBe("2");
    expect(second.entries).toEqual([{ path: "customers/1/proof.pdf", kind: "object" }]);
    expect(second.nextCursor).toBeUndefined();
    expect(requests[0]?.headers.get("apikey")).toBe(serviceRoleKey);
    expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${serviceRoleKey}`);
    expect(requests[0]?.url).not.toContain(serviceRoleKey);
  });

  it("rejects delete batches larger than 1000 objects", async () => {
    const { fetchImpl } = createFetch(() => json([]));
    const adapter = new SupabaseStorageAdapter({ url, serviceRoleKey, fetchImpl });
    const paths = Array.from({ length: 1001 }, (_, index) => `path-${index}`);

    await expect(adapter.remove({ bucket: "docs", paths })).rejects.toThrow(/1000/);
  });

  it("maps a successful delete response and treats a missing entry idempotently", async () => {
    const { fetchImpl, requests } = createFetch(() => json([{ name: "a.pdf" }]));
    const adapter = new SupabaseStorageAdapter({ url, serviceRoleKey, fetchImpl });

    const results = await adapter.remove({ bucket: "docs", paths: ["a.pdf", "b.pdf"] });

    expect(results).toEqual([
      { path: "a.pdf", status: "deleted" },
      { path: "b.pdf", status: "absent" },
    ]);
    expect(requests[0]?.method).toBe("DELETE");
    expect(JSON.parse(requests[0]?.body ?? "{}")).toEqual({ prefixes: ["a.pdf", "b.pdf"] });
  });

  it("treats an already-missing object as absent when delete fails", async () => {
    const { fetchImpl } = createFetch((request) => {
      if (request.method === "DELETE") {
        return json({ message: "not found" }, 404);
      }

      return new Response(null, { status: 404 });
    });
    const adapter = new SupabaseStorageAdapter({ url, serviceRoleKey, fetchImpl });

    await expect(adapter.remove({ bucket: "docs", paths: ["missing.pdf"] })).resolves.toEqual([
      { path: "missing.pdf", status: "absent" },
    ]);
  });

  it("keeps an object as failed when delete fails but the object still exists", async () => {
    const { fetchImpl } = createFetch((request) => {
      if (request.method === "DELETE") {
        return json({ message: "conflict" }, 409);
      }

      return new Response(null, { status: 200 });
    });
    const adapter = new SupabaseStorageAdapter({ url, serviceRoleKey, fetchImpl });

    await expect(adapter.remove({ bucket: "docs", paths: ["a.pdf"] })).resolves.toEqual([
      { path: "a.pdf", status: "failed", errorCode: "storage_delete_failed" },
    ]);
  });

  it("reports object existence and surfaces authorization errors", async () => {
    const { fetchImpl } = createFetch((request) => {
      if (request.url.endsWith("/present.pdf")) {
        return new Response(null, { status: 200 });
      }

      if (request.url.endsWith("/missing.pdf")) {
        return new Response(null, { status: 404 });
      }

      if (request.url.endsWith("/blank-400.pdf")) {
        return new Response("", { status: 400 });
      }

      if (request.url.endsWith("/error-400.pdf")) {
        return new Response(JSON.stringify({ message: "bad request" }), { status: 400 });
      }

      return new Response(null, { status: 403 });
    });
    const adapter = new SupabaseStorageAdapter({ url, serviceRoleKey, fetchImpl });

    expect(await adapter.exists({ bucket: "docs", path: "present.pdf" })).toBe(true);
    expect(await adapter.exists({ bucket: "docs", path: "missing.pdf" })).toBe(false);
    expect(await adapter.exists({ bucket: "docs", path: "blank-400.pdf" })).toBe(false);
    await expect(adapter.exists({ bucket: "docs", path: "forbidden.pdf" })).rejects.toBeInstanceOf(
      StorageApiError,
    );
    await expect(adapter.exists({ bucket: "docs", path: "error-400.pdf" })).rejects.toBeInstanceOf(
      StorageApiError,
    );
  });

  it("reads bucket versioning state", async () => {
    const { fetchImpl } = createFetch(() => json({ versioning_status: "ENABLED" }));
    const adapter = new SupabaseStorageAdapter({ url, serviceRoleKey, fetchImpl });

    expect(await adapter.getBucketVersioning("docs")).toBe("enabled");
  });

  it("rejects unsafe endpoints and missing service credentials", () => {
    expect(
      () =>
        new SupabaseStorageAdapter({
          url: "http://project.supabase.co",
          serviceRoleKey,
          fetchImpl: fetch,
        }),
    ).toThrow(/HTTPS/);
    expect(
      () =>
        new SupabaseStorageAdapter({
          url,
          serviceRoleKey: "short",
          fetchImpl: fetch,
        }),
    ).toThrow(/service-role key/);
  });
});
