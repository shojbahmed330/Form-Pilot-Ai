import { describe, expect, it, vi } from "vitest";
import { SupabaseSignedUrlIssuer } from "./supabase-signed-url-issuer.js";

const baseUrl = "http://127.0.0.1:54321";
const serviceRoleKey = "service-role-key-that-is-long-enough";
const objectPath = "11111111-1111-4111-8111-111111111111/clean/passport.pdf";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createIssuer(responses: Response[], now = new Date("2026-12-15T10:00:00.000Z")) {
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();

    if (next === undefined) {
      throw new Error("Unexpected fetch call");
    }

    return next;
  });

  return {
    issuer: new SupabaseSignedUrlIssuer({
      url: baseUrl,
      serviceRoleKey,
      fetchImpl,
      now: () => now,
    }),
    fetchImpl,
  };
}

describe("SupabaseSignedUrlIssuer", () => {
  it("issues a short-lived URL for a clean vault object", async () => {
    const { issuer, fetchImpl } = createIssuer([
      response({ signedURL: `/object/sign/customer-document-vault/${objectPath}?token=abc` }),
    ]);

    await expect(
      issuer.createSignedUrl({
        bucket: "customer-document-vault",
        objectPath,
        expiresInSeconds: 300,
      }),
    ).resolves.toEqual({
      url: `${baseUrl}/storage/v1/object/sign/customer-document-vault/${objectPath}?token=abc`,
      expiresAt: "2026-12-15T10:05:00.000Z",
    });

    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      `${baseUrl}/storage/v1/object/sign/customer-document-vault/${objectPath}`,
    );
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ expiresIn: 300 });
  });

  it("accepts an absolute signed URL without re-prefixing it", async () => {
    const { issuer } = createIssuer([
      response({ signedURL: "https://cdn.example.invalid/signed?token=abc" }),
    ]);

    await expect(
      issuer.createSignedUrl({
        bucket: "customer-document-vault",
        objectPath,
        expiresInSeconds: 60,
      }),
    ).resolves.toMatchObject({
      url: "https://cdn.example.invalid/signed?token=abc",
      expiresAt: "2026-12-15T10:01:00.000Z",
    });
  });

  it("rejects invalid bucket, path, lifetime, and response shapes", async () => {
    const { issuer } = createIssuer([response({ signedURL: "" })]);

    await expect(
      issuer.createSignedUrl({
        bucket: "../escape",
        objectPath,
        expiresInSeconds: 300,
      }),
    ).rejects.toThrow(/bucket/i);
    await expect(
      issuer.createSignedUrl({
        bucket: "customer-document-vault",
        objectPath: "../escape.pdf",
        expiresInSeconds: 300,
      }),
    ).rejects.toThrow(/path/i);
    await expect(
      issuer.createSignedUrl({
        bucket: "customer-document-vault",
        objectPath,
        expiresInSeconds: 0,
      }),
    ).rejects.toThrow(/lifetime/i);
    await expect(
      issuer.createSignedUrl({
        bucket: "customer-document-vault",
        objectPath,
        expiresInSeconds: 300,
      }),
    ).rejects.toThrow(/signed URL/i);
  });
});
