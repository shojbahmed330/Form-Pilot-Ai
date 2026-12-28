import { WORD_DOCX_MIME } from "@formpilot/shared/office";
import { describe, expect, it } from "vitest";
import { issueAuthenticatedJobContext } from "../runtime/authenticated-context.js";
import {
  classifyWorkerDocument,
  createDocumentPipelineProcessor,
  type WorkerAiInputs,
  type WorkerAiPipelineResult,
} from "./document-pipeline.js";
import type {
  OpenRouterVisionInvocation,
  OpenRouterVisionProvider,
  OpenRouterVisionResult,
} from "./openrouter-vision.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const jobId = "44444444-4444-4444-8444-444444444444";
const documentVersionId = "55555555-5555-4555-8555-555555555555";
const leaseId = "66666666-6666-4666-8666-666666666666";
const consentId = "77777777-7777-4777-8777-777777777777";
const policyVersionId = "88888888-8888-4888-8888-888888888888";

function context() {
  return issueAuthenticatedJobContext({
    jobId,
    tenantId,
    customerId,
    applicationId,
    jobType: "ai_extract",
    attempt: 1,
    authorizationVersion: 1,
    workerPool: "ai",
    workerId: "ai-worker-1",
    instanceId: "instance-ai-1",
    leaseId,
    documentVersionIds: [documentVersionId],
  });
}

const inputs: WorkerAiInputs = {
  documentVersionIds: [documentVersionId],
  requirementSetId: "99999999-9999-4999-8999-999999999999",
  targetFields: [
    { fieldKey: "full_name", label: "Full name", type: "name", required: true },
    { fieldKey: "email", label: "Email", type: "email", required: true },
  ],
  profileSourceValues: [
    {
      sourceKey: "profile_email",
      value: "synthetic@example.test",
      sourceKind: "profile_field",
      sourceField: "email",
      confidence: 0.99,
    },
  ],
};

function providerResult(output: unknown, tokenCount = 100): OpenRouterVisionResult {
  return {
    provider: "openrouter",
    model: "deepseek/deepseek-v4.1-flash-1214",
    output,
    durationMs: 5,
    tokenCount,
    responseHash: "a".repeat(64),
  };
}

function createProvider(
  handler: (invocation: OpenRouterVisionInvocation) => Promise<OpenRouterVisionResult>,
) {
  const calls: OpenRouterVisionInvocation[] = [];
  const provider: OpenRouterVisionProvider = {
    config: {
      enabled: true,
      provider: "openrouter",
      model: "deepseek/deepseek-v4.1-flash-1214",
      baseUrl: "https://openrouter.ai/api/v1",
      timeoutMs: 30_000,
      maxResponseBytes: 1_048_576,
      promptVersion: "v1",
    },
    async invoke(invocation) {
      calls.push(invocation);
      return handler(invocation);
    },
  };
  return { provider, calls };
}

function createHarness(options: {
  provider: OpenRouterVisionProvider;
  consentAllowed?: boolean;
  providerOutput?: unknown;
}) {
  const audits: Array<{ jobId: string; record: Record<string, unknown> }> = [];
  const results: Array<{ jobId: string; leaseId: string; result: WorkerAiPipelineResult }> = [];
  const stages: string[] = [];
  const processor = createDocumentPipelineProcessor({
    provider: options.provider,
    loadInputs: async () => inputs,
    checkConsent: async () => ({
      allowed: options.consentAllowed ?? true,
      reason: options.consentAllowed === false ? "missing" : "active",
      ...(options.consentAllowed === false ? {} : { consentId, policyVersionId }),
    }),
    loadDocument: async () => ({
      bytes: Buffer.from("%PDF-1.7 synthetic passport document"),
      mimeType: "application/pdf",
    }),
    recordAudit: async (input) => {
      audits.push(input);
    },
    recordResult: async (input) => {
      results.push(input);
    },
    extractPdfText: async () => "",
    renderPdfImages: async () => ["aGVsbG8="],
    onStage: (stage) => stages.push(stage),
  });
  return { processor, audits, results, stages };
}

const validExtraction = {
  fields: [
    {
      key: "full_name",
      value: "Synthetic Student",
      sourceDocumentVersionId: documentVersionId,
      sourceLocator: "image page 1",
      confidence: 0.97,
    },
    {
      key: "passport_number",
      value: "P0000000",
      sourceDocumentVersionId: documentVersionId,
      sourceLocator: "image page 1",
      confidence: 0.95,
    },
  ],
};

const validMapping = {
  mappings: [
    { fieldKey: "full_name", sourceKey: "document_0_full_name", confidence: 0.96 },
    { fieldKey: "email", sourceKey: "profile_email", confidence: 0.91 },
  ],
};

describe("background document pipeline processor", () => {
  it("runs OCR, classification, mapping and validation with consent and audit", async () => {
    const { provider, calls } = createProvider(async (invocation) =>
      invocation.operation === "extract_documents"
        ? providerResult(validExtraction, 120)
        : providerResult(validMapping, 80),
    );
    const harness = createHarness({ provider });

    const result = await harness.processor.process(context(), { workerId: "ai-worker-1" });

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      operation: "extract_documents",
      images: [expect.objectContaining({ mimeType: "image/png", dataBase64: "aGVsbG8=" })],
    });
    expect(calls[1]).toMatchObject({ operation: "map_fields" });
    expect(result).toMatchObject({
      jobType: "ai_extract",
      provider: "openrouter",
      model: "deepseek/deepseek-v4.1-flash-1214",
      readyCount: 2,
      needsInput: [],
      consentId,
    });
    expect(harness.stages).toEqual([
      "document_preparing",
      "ocr",
      "classification",
      "mapping",
      "validation",
      "result_recorded",
    ]);
    expect(harness.audits.map((entry) => [entry.record.purpose, entry.record.status])).toEqual([
      ["extract", "succeeded"],
      ["map", "succeeded"],
    ]);
    expect(harness.results).toHaveLength(1);
    expect(harness.results[0]!.leaseId).toBe(leaseId);
    expect(harness.results[0]!.result).toMatchObject({
      provider: "openrouter",
      model: "deepseek/deepseek-v4.1-flash-1214",
      promptVersion: "v1",
      fields: [
        { fieldKey: "full_name", value: "Synthetic Student" },
        { fieldKey: "email", value: "synthetic@example.test" },
      ],
      needsInput: [],
      classification: [
        expect.objectContaining({ documentVersionId, label: "passport", confidence: 0.92 }),
      ],
      tokenCount: 200,
      costCents: 1,
    });
  });

  it("fails closed when required AI consent is missing", async () => {
    const { provider, calls } = createProvider(async () => providerResult(validExtraction));
    const harness = createHarness({ provider, consentAllowed: false });

    await harness.processor.process(context(), { workerId: "ai-worker-1" }).then(
      () => {
        throw new Error("expected consent failure");
      },
      (error: unknown) => {
        expect(error).toMatchObject({ code: "consent_required", retryable: false });
      },
    );
    expect(calls).toHaveLength(0);
    expect(harness.results).toHaveLength(0);
  });

  it("rejects invalid provider output and records a rejected audit event", async () => {
    const { provider } = createProvider(async () =>
      providerResult({ fields: [{ key: "BAD KEY", value: "x" }] }),
    );
    const harness = createHarness({ provider });

    await harness.processor.process(context(), { workerId: "ai-worker-1" }).then(
      () => {
        throw new Error("expected validation failure");
      },
      (error: unknown) => {
        expect(error).toMatchObject({ code: "invalid_ai_output", retryable: false });
      },
    );
    expect(harness.audits).toHaveLength(1);
    expect(harness.audits[0]!.record).toMatchObject({
      purpose: "extract",
      status: "rejected",
      errorCode: "invalid_provider_output",
    });
    expect(harness.results).toHaveLength(0);
  });

  it("extracts text from a Word .docx CV without vision OCR", async () => {
    const docxBytes = Buffer.from(
      "UEsDBBQAAAAIAHKHnF1M6+PeMAAAAC4AAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLOxr8jNUShLLSrOzM+zVTLUM1BSSM1Lzk/JzEu3VQoNcdO1ULK3swmpLEgt1rcDAFBLAwQUAAAACAByh5xdE2do6KUAAAAqAQAAEQAAAHdvcmQvZG9jdW1lbnQueG1shY/LCsIwEEV/JWQr1nZlKX0ooksRfOzTJDQpTUbSxsffm1ERF4XO4swwzGG4efUwHblJ12uwBU2imBJpOQhtm4KeT7t5Sqsyv2cCuDfSDjjXIJ7YrwiHGMqNd05z33lDLnpgMl/gFhkOAt+3/8KeGZmRo4JW12StjBSTytYw3WXEsbZXTOkomGBXDW4jDmbSPyiw4ecsTeNkGX9rxAr8RAzDL/cLUEsBAhQAFAAAAAgAcoecXUzr494wAAAALgAAABMAAAAAAAAAAAAAAAAAAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAAUAAAACAByh5xdE2do6KUAAAAqAQAAEQAAAAAAAAAAAAAAAABhAAAAd29yZC9kb2N1bWVudC54bWxQSwUGAAAAAAIAAgCAAAAANQEAAAAA",
      "base64",
    );
    const { provider, calls } = createProvider(async (invocation) =>
      invocation.operation === "extract_documents"
        ? providerResult(validExtraction, 120)
        : providerResult(validMapping, 80),
    );
    const processor = createDocumentPipelineProcessor({
      provider,
      loadInputs: async () => inputs,
      checkConsent: async () => ({ allowed: true, reason: "active", consentId, policyVersionId }),
      loadDocument: async () => ({ bytes: docxBytes, mimeType: WORD_DOCX_MIME }),
      recordAudit: async () => undefined,
      recordResult: async () => undefined,
    });

    const result = await processor.process(context(), { workerId: "ai-worker-1" });

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ operation: "extract_documents" });
    expect(calls[0]!.images).toBeUndefined();
    expect(calls[0]!.prompt).toContain("Curriculum Vitae");
    expect(calls[0]!.prompt).toContain("Name: Shojib Ahmed");
    expect(calls[0]!.prompt).toContain("Email: rajshahi.jibon@gmail.com");
    expect(result.readyCount).toBe(2);
  });

  it("classifies CV text and common document categories deterministically", () => {
    expect(
      classifyWorkerDocument({
        documentVersionId,
        mimeType: WORD_DOCX_MIME,
        text: "Curriculum Vitae\nName: Shojib Ahmed",
      }),
    ).toMatchObject({ label: "cv" });
    expect(
      classifyWorkerDocument({
        documentVersionId,
        mimeType: "application/pdf",
        text: "NATIONAL ID CARD NID",
      }),
    ).toMatchObject({ label: "national_id" });
    expect(
      classifyWorkerDocument({
        documentVersionId,
        mimeType: "image/jpeg",
        extractedKeys: ["utility_bill_address"],
      }),
    ).toMatchObject({ label: "proof_of_address" });
    expect(classifyWorkerDocument({ documentVersionId, mimeType: "image/png" })).toMatchObject({
      label: "image_document",
      confidence: 0.6,
    });
  });
});
