import { describe, expect, it } from "vitest";
import { DocumentExtractionError, DocumentExtractionService } from "./document-extraction.js";
import type { OpenRouterProvider } from "./openrouter-provider.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const jobId = "44444444-4444-4444-8444-444444444444";
const documentVersionId = "55555555-5555-4555-8555-555555555555";
const requirementSetId = "66666666-6666-4666-8666-666666666666";
const consentId = "77777777-7777-4777-8777-777777777777";
const policyVersionId = "88888888-8888-4888-8888-888888888888";
const serviceKey = "synthetic-service-role-key-123456";

function buildPdf(text: string): Buffer {
  const stream =
    text.length > 0 ? `BT /F1 12 Tf 20 250 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET` : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 2000 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(out));
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index += 1) {
    out += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "binary");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type FetchCall = { url: string; method: string; body?: unknown };

function createSupabaseFetch(options: {
  consentAllowed?: boolean;
  document?: Record<string, unknown>;
  bytes?: Buffer;
  calls: FetchCall[];
}) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    options.calls.push({ url, method, body });

    if (url.endsWith("/rest/v1/rpc/consent_check")) {
      if (options.consentAllowed === false) {
        return jsonResponse({
          allowed: false,
          reason: "revoked",
          consent_id: null,
          policy_version_id: null,
        });
      }
      return jsonResponse({
        allowed: true,
        reason: "active",
        consent_id: consentId,
        policy_version_id: policyVersionId,
      });
    }

    if (url.includes("/rest/v1/customer_document_versions?")) {
      return jsonResponse([
        options.document ?? {
          id: documentVersionId,
          document_id: "99999999-9999-4999-8999-999999999999",
          customer_id: customerId,
          scan_status: "clean",
          mime_type: "application/pdf",
          size_bytes: options.bytes?.length ?? 1000,
          sha256: "a".repeat(64),
          clean_storage_bucket: "customer-document-clean",
          clean_storage_path: `${customerId}/clean/synthetic.pdf`,
        },
      ]);
    }

    if (url.includes("/storage/v1/object/")) {
      return new Response(options.bytes ?? buildPdf("synthetic"), { status: 200 });
    }

    if (url.includes("/rest/v1/rpc/ai_run_record")) {
      return jsonResponse({ ok: true, ai_run_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    }

    if (url.includes("/rest/v1/application_fields") && method === "POST") {
      return new Response(null, { status: 201 });
    }

    throw new Error(`Unexpected Supabase request ${method} ${url}`);
  }) as typeof fetch;
}

function createProvider(outputs: unknown[]): {
  provider: OpenRouterProvider;
  calls: Array<Parameters<OpenRouterProvider["invoke"]>[0]>;
} {
  const calls: Array<Parameters<OpenRouterProvider["invoke"]>[0]> = [];
  const provider: OpenRouterProvider = {
    config: {
      enabled: true,
      provider: "openrouter",
      model: "test/vision-model",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "synthetic-openrouter-key",
      timeoutMs: 30_000,
      maxResponseBytes: 1_048_576,
      promptVersion: "v-test",
    },
    async invoke(invocation) {
      calls.push(invocation);
      const output = outputs.shift();
      if (output instanceof Error) throw output;
      return {
        provider: "openrouter",
        model: "test/vision-model",
        output: output ?? { fields: [] },
        durationMs: 12,
        tokenCount: 20,
        responseHash: "b".repeat(64),
      };
    },
  };
  return { provider, calls };
}

function createService(
  fetchImpl: ReturnType<typeof createSupabaseFetch>,
  provider: OpenRouterProvider,
  overrides: Record<string, unknown> = {},
) {
  return new DocumentExtractionService({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl,
    },
    provider,
    now: () => new Date("2026-12-20T10:00:00.000Z"),
    ...overrides,
  });
}

describe("DocumentExtractionService (model-based OCR/extraction)", () => {
  it("extracts a text-layer PDF through OpenRouter and records consent/audit metadata without raw content", async () => {
    const calls: FetchCall[] = [];
    const pdfText =
      "Synthetic Student Passport AB1234567 Date of birth 2000-04-25 Email synthetic@example.test. " +
      "This synthetic document text layer is intentionally long enough to avoid model OCR fallback during this test.";
    const fetchImpl = createSupabaseFetch({ calls, bytes: buildPdf(pdfText) });
    const { provider, calls: providerCalls } = createProvider([
      {
        fields: [
          {
            key: "full_name",
            value: "Synthetic Student",
            sourceDocumentVersionId: documentVersionId,
            sourceLocator: "pdf text",
            confidence: 0.98,
          },
          {
            key: "passport_number",
            value: "AB1234567",
            sourceDocumentVersionId: documentVersionId,
            sourceLocator: "pdf text",
            confidence: 0.95,
          },
        ],
      },
    ]);
    const service = createService(fetchImpl, provider);

    const result = await service.extractDocuments({
      tenantId,
      customerId,
      applicationId,
      jobId,
      workerId: "api-orchestrator",
      documentVersionIds: [documentVersionId],
      requirementSetId,
    });

    expect(result).toMatchObject({
      provider: "openrouter",
      model: "test/vision-model",
      promptVersion: "v-test",
      consentId,
      documents: [{ documentVersionId, mode: "text" }],
      tokenCount: 20,
    });
    expect(result.extraction.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "full_name", status: "ready", value: "Synthetic Student" }),
        expect.objectContaining({ key: "passport_number", status: "ready", value: "AB1234567" }),
      ]),
    );
    expect(providerCalls).toHaveLength(1);
    expect(providerCalls[0]?.images).toBeUndefined();
    expect(providerCalls[0]?.prompt).toContain("Synthetic Student Passport AB1234567");

    const auditCall = calls.find((call) => call.url.endsWith("/rest/v1/rpc/ai_run_record"));
    expect(auditCall?.body).toMatchObject({
      p_purpose: "extract",
      p_provider: "openrouter",
      p_model: "test/vision-model",
      p_prompt_version: "v-test",
      p_status: "succeeded",
      p_consent_id: consentId,
      p_worker_id: "api-orchestrator",
      p_input_refs: {
        document_version_ids: [documentVersionId],
        requirement_set_id: requirementSetId,
      },
    });
    expect(JSON.stringify(auditCall?.body)).not.toContain("Synthetic Student Passport");
    expect(JSON.stringify(auditCall?.body)).not.toContain("AB1234567");
    for (const call of calls) expect(call.url).not.toContain(serviceKey);
  });

  it("uses model vision OCR for a scanned/image PDF without a text layer", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = createSupabaseFetch({ calls, bytes: buildPdf("") });
    const { provider, calls: providerCalls } = createProvider([
      {
        fields: [
          {
            key: "full_name",
            value: "Scanned Student",
            sourceDocumentVersionId: documentVersionId,
            sourceLocator: "image page 1",
            confidence: 0.91,
          },
        ],
      },
    ]);
    const service = createService(fetchImpl, provider);

    const result = await service.extractDocuments({
      tenantId,
      customerId,
      applicationId,
      jobId,
      workerId: "api-orchestrator",
      documentVersionIds: [documentVersionId],
    });

    expect(result.documents).toEqual([{ documentVersionId, mode: "vision", pageCount: 1 }]);
    expect(providerCalls[0]?.images).toHaveLength(1);
    expect(providerCalls[0]?.images?.[0]).toMatchObject({
      mimeType: "image/png",
      detail: "high",
    });
    expect(providerCalls[0]?.images?.[0]?.dataBase64.startsWith("iVBOR")).toBe(true);
    expect(result.extraction.fields[0]).toMatchObject({
      key: "full_name",
      status: "ready",
      value: "Scanned Student",
    });
  });

  it("uses model vision OCR directly for JPEG/PNG document images", async () => {
    const calls: FetchCall[] = [];
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=",
      "base64",
    );
    const fetchImpl = createSupabaseFetch({
      calls,
      bytes: pngBytes,
      document: {
        id: documentVersionId,
        document_id: "99999999-9999-4999-8999-999999999999",
        customer_id: customerId,
        scan_status: "clean",
        mime_type: "image/png",
        size_bytes: pngBytes.length,
        sha256: "a".repeat(64),
        clean_storage_bucket: "customer-document-clean",
        clean_storage_path: `${customerId}/clean/synthetic.png`,
      },
    });
    const { provider, calls: providerCalls } = createProvider([
      {
        fields: [
          {
            key: "full_name",
            value: "Image Student",
            sourceDocumentVersionId: documentVersionId,
            sourceLocator: "image page 1",
            confidence: 0.9,
          },
        ],
      },
    ]);
    const service = createService(fetchImpl, provider);

    const result = await service.extractDocuments({
      tenantId,
      customerId,
      applicationId,
      jobId,
      workerId: "api-orchestrator",
      documentVersionIds: [documentVersionId],
    });

    expect(result.documents).toEqual([{ documentVersionId, mode: "vision", pageCount: 1 }]);
    expect(providerCalls[0]?.images?.[0]?.mimeType).toBe("image/png");
  });

  it("fails closed without consent or non-clean scans and rejects unauthorized extracted sources", async () => {
    const calls: FetchCall[] = [];
    const { provider } = createProvider([]);
    const noConsentService = createService(
      createSupabaseFetch({ calls, consentAllowed: false, bytes: buildPdf("synthetic text") }),
      provider,
    );

    await expect(
      noConsentService.extractDocuments({
        tenantId,
        customerId,
        applicationId,
        jobId,
        workerId: "api-orchestrator",
        documentVersionIds: [documentVersionId],
      }),
    ).rejects.toMatchObject({ code: "consent_required" });

    const pendingCalls: FetchCall[] = [];
    const pendingService = createService(
      createSupabaseFetch({
        calls: pendingCalls,
        bytes: buildPdf("synthetic text"),
        document: {
          id: documentVersionId,
          document_id: "99999999-9999-4999-8999-999999999999",
          customer_id: customerId,
          scan_status: "pending",
          mime_type: "application/pdf",
          size_bytes: 100,
          sha256: "a".repeat(64),
          clean_storage_bucket: null,
          clean_storage_path: null,
        },
      }),
      provider,
    );

    await expect(
      pendingService.extractDocuments({
        tenantId,
        customerId,
        applicationId,
        jobId,
        workerId: "api-orchestrator",
        documentVersionIds: [documentVersionId],
      }),
    ).rejects.toBeInstanceOf(DocumentExtractionError);

    const badCalls: FetchCall[] = [];
    const { provider: badProvider } = createProvider([
      {
        fields: [
          {
            key: "full_name",
            value: "Fake",
            sourceDocumentVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            sourceLocator: "pdf text",
            confidence: 0.99,
          },
        ],
      },
    ]);
    const badService = createService(
      createSupabaseFetch({ calls: badCalls, bytes: buildPdf("synthetic text ".repeat(20)) }),
      badProvider,
    );

    await expect(
      badService.extractDocuments({
        tenantId,
        customerId,
        applicationId,
        jobId,
        workerId: "api-orchestrator",
        documentVersionIds: [documentVersionId],
      }),
    ).rejects.toMatchObject({ code: "unauthorized_source" });
  });

  it("maps extraced/profile sources to target fields and persists unverified AI application fields", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = createSupabaseFetch({ calls, bytes: buildPdf("synthetic") });
    const { provider, calls: providerCalls } = createProvider([
      {
        mappings: [{ fieldKey: "full_name", sourceKey: "profile_full_name", confidence: 0.99 }],
      },
    ]);
    const service = createService(fetchImpl, provider);

    const result = await service.mapApplicationFields({
      tenantId,
      customerId,
      applicationId,
      jobId,
      workerId: "api-orchestrator",
      requirementSetId,
      targetFields: [{ fieldKey: "full_name", label: "Full name", type: "name", required: true }],
      sourceValues: [
        {
          sourceKey: "profile_full_name",
          value: "Synthetic Student",
          sourceKind: "profile_field",
          sourceField: "full_name",
          confidence: 0.95,
        },
      ],
    });

    expect(result.mapping.fields).toEqual([
      expect.objectContaining({
        fieldKey: "full_name",
        status: "ready",
        value: "Synthetic Student",
      }),
    ]);
    expect(result.persistedFieldCount).toBe(1);
    expect(providerCalls[0]?.operation).toBe("map_fields");
    const persistCall = calls.find(
      (call) => call.url.includes("/rest/v1/application_fields") && call.method === "POST",
    );
    expect(persistCall?.body).toEqual([
      expect.objectContaining({
        application_id: applicationId,
        customer_id: customerId,
        field_key: "full_name",
        field_value: "Synthetic Student",
        source: "ai",
        verification_status: "unverified",
      }),
    ]);
    const auditCall = calls.find((call) => call.url.endsWith("/rest/v1/rpc/ai_run_record"));
    expect(auditCall?.body).toMatchObject({
      p_purpose: "map",
      p_status: "succeeded",
      p_consent_id: consentId,
    });
  });
});
