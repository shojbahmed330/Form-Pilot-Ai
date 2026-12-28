import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: { getSession: mocks.getSession },
  },
}));

import { PortalDataError, uploadVaultDocument, validateVaultUploadFile } from "./api";

function testFile(name: string, type: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("VITE_API_BASE_URL", "https://api.formpilot.test");
  mocks.getSession.mockResolvedValue({
    data: { session: { access_token: "synthetic-access-token" } },
    error: null,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("vault upload client (API-mediated)", () => {
  it("validates file type and size limits", () => {
    expect(validateVaultUploadFile(new File(["a"], "a.txt", { type: "text/plain" }))).toMatch(
      /choose a pdf/i,
    );
    expect(validateVaultUploadFile(new File([], "empty.pdf", { type: "application/pdf" }))).toMatch(
      /non-empty/i,
    );
    expect(validateVaultUploadFile(testFile("cv.docx", ""))).toBeNull();
  });

  it("uploads a Word .docx CV with the resolved MIME type", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          documentId: "doc-cv",
          documentVersionId: "version-cv",
          version: 1,
          scanStatus: "pending",
        },
        201,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const file = testFile("cv.docx", "");

    await uploadVaultDocument(file, "cv");

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(headers["x-document-category"]).toBe("cv");
  });

  it("uploads through the Backend API with the authenticated session and no direct Storage call", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          documentId: "doc-1",
          documentVersionId: "version-1",
          version: 1,
          scanStatus: "pending",
          sha256: "ab".repeat(32),
          sizeBytes: 3,
          mimeType: "application/pdf",
        },
        201,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const file = testFile("passport.pdf", "application/pdf");

    const result = await uploadVaultDocument(file, "passport");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.formpilot.test/v1/documents/upload");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(file);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer synthetic-access-token");
    expect(headers["Content-Type"]).toBe("application/pdf");
    expect(headers["x-document-category"]).toBe("passport");
    expect(headers["x-document-scope"]).toBe("vault");
    expect(headers["x-document-reusable"]).toBe("true");
    expect(result).toEqual({
      documentId: "doc-1",
      documentVersionId: "version-1",
      version: 1,
      scanStatus: "pending",
    });
  });

  it("sends existing document ID when replacing a version", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          documentId: "doc-existing",
          documentVersionId: "version-2",
          version: 2,
          scanStatus: "pending",
        },
        201,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await uploadVaultDocument(
      testFile("replacement.pdf", "application/pdf"),
      "passport",
      "doc-existing",
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)["x-document-id"]).toBe("doc-existing");
  });

  it("surfaces consent required and API failures safely", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ error: { code: "consent_required", message: "Consent required" } }, 422),
      ),
    );
    await expect(
      uploadVaultDocument(testFile("passport.pdf", "application/pdf"), "passport"),
    ).rejects.toThrow(/Document storage consent is required/i);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "dependency_unavailable" } }, 503)),
    );
    await expect(
      uploadVaultDocument(testFile("passport.pdf", "application/pdf"), "passport"),
    ).rejects.toBeInstanceOf(PortalDataError);
  });

  it("fails closed when the upload API base URL is missing", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      uploadVaultDocument(testFile("passport.pdf", "application/pdf"), "passport"),
    ).rejects.toThrow(/upload API is not configured/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
