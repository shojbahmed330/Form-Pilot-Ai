import {
  buildAiExtractionResult,
  buildAiFieldMappingResult,
  validateAiExtractionOutput,
  validateAiFieldMappingOutput,
  type AiAuditInputRefs,
  type AiAuditPurpose,
  type AiAuditRecord,
  type AiAuditStatus,
  type AiExtractionResult,
  type AiFieldMappingResult,
  type AiOperation,
  type AiProviderConfig,
} from "@formpilot/shared/ai";
import type { AuthenticatedJobContext } from "../runtime/authenticated-context.js";
import { recordAiAudit, sha256Hex } from "./audit.js";
import { consentPurposeForOperation, createAiConsentGate } from "./consent-gate.js";
import { AiWorkerError, toAiWorkerError, type AiWorkerErrorCode } from "./errors.js";
import type {
  AiAuditPort,
  AiConsentPort,
  AiDocumentContent,
  AiDocumentSourcePort,
  AiMappingInputs,
  AiMappingSourcePort,
} from "./ports.js";
import { buildExtractionPrompt, buildMappingPrompt } from "./prompting.js";
import {
  invokeAiProvider,
  resolveEnabledProviderConfig,
  type AiProviderAdapter,
} from "./provider.js";

export type AiWorkerProcessOptions = {
  workerId: string;
  signal?: AbortSignal;
  now?: () => Date;
};

export type AiWorkerProcessResult = {
  jobType: "ai_extract" | "ai_map";
  operation: AiOperation;
  provider: string;
  model: string;
  promptVersion: string;
  consentId: string;
  needsInput: string[];
  readyCount: number;
  extraction?: AiExtractionResult;
  mapping?: AiFieldMappingResult;
};

export type AiWorkerProcessor = {
  process(
    context: AuthenticatedJobContext,
    options: AiWorkerProcessOptions,
  ): Promise<AiWorkerProcessResult>;
};

export type AiWorkerProcessorDeps = {
  provider: AiProviderAdapter;
  consentPort: AiConsentPort;
  documentSource: AiDocumentSourcePort;
  mappingSource: AiMappingSourcePort;
  auditPort: AiAuditPort;
  minConfidence?: number;
  now?: () => Date;
};

const FAILED_AUDIT_CODES: ReadonlySet<AiWorkerErrorCode> = new Set([
  "provider_timeout",
  "provider_failed",
  "provider_budget_exceeded",
  "source_port_failed",
  "job_timeout",
  "job_failed",
]);

function isAiJobType(value: string): value is "ai_extract" | "ai_map" {
  return value === "ai_extract" || value === "ai_map";
}

function classifyOutputValidationError(error: unknown): AiWorkerError {
  const message = error instanceof Error ? error.message : "";

  if (/unauthori[sz]ed|not authorized/i.test(message)) {
    return new AiWorkerError(
      "unauthorized_source",
      "AI output referenced an unauthorized source.",
      {
        retryable: false,
      },
    );
  }

  return new AiWorkerError("invalid_ai_output", "AI provider output failed schema validation.", {
    retryable: false,
  });
}

function statusForFailure(code: AiWorkerErrorCode): AiAuditStatus {
  return FAILED_AUDIT_CODES.has(code) ? "failed" : "rejected";
}

function buildInputRefs(input: {
  documentVersionIds?: readonly string[] | undefined;
  inputSha256: string;
  formTemplateVersionId?: string | undefined;
}): AiAuditInputRefs {
  const refs: AiAuditInputRefs = { inputSha256: input.inputSha256 };

  if (input.documentVersionIds !== undefined && input.documentVersionIds.length > 0) {
    refs.documentVersionIds = [...input.documentVersionIds];
  }

  if (input.formTemplateVersionId !== undefined) {
    refs.formTemplateVersionId = input.formTemplateVersionId;
  }

  return refs;
}

function buildAuditRecord(input: {
  context: AuthenticatedJobContext;
  workerId: string;
  purpose: AiAuditPurpose;
  providerConfig: AiProviderConfig;
  provider: string;
  model: string;
  inputRefs: AiAuditInputRefs;
  durationMs: number;
  status: AiAuditStatus;
  outputSha256?: string;
  tokenCount?: number;
  costCents?: number;
  errorCode?: string;
}): AiAuditRecord {
  const record: AiAuditRecord = {
    tenantId: input.context.tenantId,
    customerId: input.context.customerId,
    applicationId: input.context.applicationId,
    jobId: input.context.jobId,
    purpose: input.purpose,
    provider: input.provider,
    model: input.model,
    promptVersion: input.providerConfig.promptVersion,
    inputRefs: input.inputRefs,
    status: input.status,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    workerId: input.workerId,
  };

  if (input.outputSha256 !== undefined) {
    record.outputSha256 = input.outputSha256;
  }
  if (input.tokenCount !== undefined) {
    record.tokenCount = input.tokenCount;
  }
  if (input.costCents !== undefined) {
    record.costCents = input.costCents;
  }
  if (input.errorCode !== undefined) {
    record.errorCode = input.errorCode;
  }

  return record;
}

export function createAiWorkerProcessor(deps: AiWorkerProcessorDeps): AiWorkerProcessor {
  const minConfidence = deps.minConfidence ?? 0.75;

  if (!Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1) {
    throw new Error("minConfidence must be between 0 and 1.");
  }

  const now = deps.now ?? (() => new Date());
  const consentGate = createAiConsentGate(deps.consentPort);

  async function processExtraction(
    context: AuthenticatedJobContext,
    options: AiWorkerProcessOptions,
    providerConfig: AiProviderConfig,
  ): Promise<AiWorkerProcessResult> {
    const documentVersionIds = context.documentVersionIds;

    if (documentVersionIds === undefined || documentVersionIds.length === 0) {
      throw new AiWorkerError("invalid_context", "AI extraction job has no authorized documents.", {
        retryable: false,
      });
    }

    let consent = await consentGate.assertAllowed({
      tenantId: context.tenantId,
      customerId: context.customerId,
      purpose: consentPurposeForOperation("extract_documents"),
    });
    let activeConsent: { consentId: string; policyVersionId: string } | undefined = consent;
    const startedAt = now().getTime();
    let inputSha256 = sha256Hex({
      operation: "extract_documents",
      documentVersionIds,
      promptVersion: providerConfig.promptVersion,
    });
    let prompt = "";
    let providerAttempted = false;

    try {
      const documents: AiDocumentContent[] = [];

      for (const documentVersionId of documentVersionIds) {
        let document: AiDocumentContent | null;

        try {
          document = await deps.documentSource.loadDocument({
            tenantId: context.tenantId,
            customerId: context.customerId,
            jobId: context.jobId,
            documentVersionId,
          });
        } catch {
          throw new AiWorkerError("source_port_failed", "Document source is unavailable.", {
            retryable: true,
          });
        }

        if (
          document === null ||
          document.documentVersionId !== documentVersionId ||
          document.text.trim().length === 0
        ) {
          throw new AiWorkerError("document_unavailable", "Authorized document is unavailable.", {
            retryable: false,
          });
        }

        documents.push(document);
      }

      prompt = buildExtractionPrompt(documents);
      inputSha256 = sha256Hex(prompt);

      consent = await consentGate.assertAllowed({
        tenantId: context.tenantId,
        customerId: context.customerId,
        purpose: consentPurposeForOperation("extract_documents"),
      });
      activeConsent = consent;

      providerAttempted = true;
      const response = await invokeAiProvider(deps.provider, {
        operation: "extract_documents",
        prompt,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });

      let output: ReturnType<typeof validateAiExtractionOutput>;
      try {
        output = validateAiExtractionOutput(response.output);
      } catch (error) {
        throw classifyOutputValidationError(error);
      }

      let extraction: AiExtractionResult;
      try {
        extraction = buildAiExtractionResult(output, {
          authorizedDocumentVersionIds: documentVersionIds,
          minConfidence,
        });
      } catch (error) {
        throw classifyOutputValidationError(error);
      }

      const outputSha256 = sha256Hex({
        fields: extraction.fields,
        needsInput: extraction.needsInput,
      });
      const durationMs = now().getTime() - startedAt;
      const inputRefs = buildInputRefs({
        documentVersionIds,
        inputSha256,
      });

      await recordAiAudit(deps.auditPort, {
        consentId: consent.consentId,
        record: buildAuditRecord({
          context,
          workerId: options.workerId,
          purpose: "extract",
          providerConfig,
          provider: response.provider,
          model: response.model,
          inputRefs,
          durationMs,
          status: "succeeded",
          outputSha256,
          ...(response.tokenCount === undefined ? {} : { tokenCount: response.tokenCount }),
          ...(response.costCents === undefined ? {} : { costCents: response.costCents }),
        }),
      });

      return {
        jobType: "ai_extract",
        operation: "extract_documents",
        provider: response.provider,
        model: response.model,
        promptVersion: providerConfig.promptVersion,
        consentId: consent.consentId,
        needsInput: extraction.needsInput,
        readyCount: extraction.fields.filter((field) => field.status === "ready").length,
        extraction,
      };
    } catch (error) {
      const normalized = toAiWorkerError(error, "job_failed", true);

      if (
        providerAttempted &&
        activeConsent !== undefined &&
        normalized.code !== "consent_required"
      ) {
        try {
          await recordAiAudit(deps.auditPort, {
            consentId: activeConsent.consentId,
            record: buildAuditRecord({
              context,
              workerId: options.workerId,
              purpose: "extract",
              providerConfig,
              provider: providerConfig.provider,
              model: providerConfig.model,
              inputRefs: buildInputRefs({
                documentVersionIds,
                inputSha256,
              }),
              durationMs: now().getTime() - startedAt,
              status: statusForFailure(normalized.code),
              errorCode: normalized.code,
            }),
          });
        } catch {
          // Preserve the original processing failure; audit unavailability is
          // separately surfaced on the success path.
        }
      }

      throw normalized;
    }
  }

  async function processMapping(
    context: AuthenticatedJobContext,
    options: AiWorkerProcessOptions,
    providerConfig: AiProviderConfig,
  ): Promise<AiWorkerProcessResult> {
    const formTemplateVersionId = context.formTemplateVersionId;

    if (formTemplateVersionId === undefined || formTemplateVersionId.trim().length === 0) {
      throw new AiWorkerError("invalid_context", "AI mapping job has no target form template.", {
        retryable: false,
      });
    }

    let consent = await consentGate.assertAllowed({
      tenantId: context.tenantId,
      customerId: context.customerId,
      purpose: consentPurposeForOperation("map_fields"),
    });
    let activeConsent: { consentId: string; policyVersionId: string } | undefined = consent;
    const startedAt = now().getTime();
    let inputSha256 = sha256Hex({
      operation: "map_fields",
      documentVersionIds: context.documentVersionIds ?? [],
      formTemplateVersionId,
      promptVersion: providerConfig.promptVersion,
    });
    let providerAttempted = false;

    try {
      let inputs: AiMappingInputs;

      try {
        inputs = await deps.mappingSource.loadMappingInputs({
          tenantId: context.tenantId,
          customerId: context.customerId,
          applicationId: context.applicationId,
          jobId: context.jobId,
          formTemplateVersionId,
          ...(context.documentVersionIds === undefined
            ? {}
            : { documentVersionIds: [...context.documentVersionIds] }),
        });
      } catch {
        throw new AiWorkerError("source_port_failed", "Mapping input source is unavailable.", {
          retryable: true,
        });
      }

      if (
        typeof inputs !== "object" ||
        inputs === null ||
        !Array.isArray(inputs.targetFields) ||
        !Array.isArray(inputs.sourceValues)
      ) {
        throw new AiWorkerError("invalid_mapping_inputs", "Mapping inputs are invalid.", {
          retryable: false,
        });
      }

      try {
        buildAiFieldMappingResult(
          { mappings: [] },
          {
            targetFields: inputs.targetFields,
            sourceValues: inputs.sourceValues,
            minConfidence,
          },
        );
      } catch {
        throw new AiWorkerError("invalid_mapping_inputs", "Mapping inputs are invalid.", {
          retryable: false,
        });
      }

      const prompt = buildMappingPrompt(inputs.targetFields, inputs.sourceValues);
      inputSha256 = sha256Hex(prompt);

      consent = await consentGate.assertAllowed({
        tenantId: context.tenantId,
        customerId: context.customerId,
        purpose: consentPurposeForOperation("map_fields"),
      });
      activeConsent = consent;

      providerAttempted = true;
      const response = await invokeAiProvider(deps.provider, {
        operation: "map_fields",
        prompt,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });

      let output: ReturnType<typeof validateAiFieldMappingOutput>;
      try {
        output = validateAiFieldMappingOutput(response.output);
      } catch (error) {
        throw classifyOutputValidationError(error);
      }

      let mapping: AiFieldMappingResult;
      try {
        mapping = buildAiFieldMappingResult(output, {
          targetFields: inputs.targetFields,
          sourceValues: inputs.sourceValues,
          minConfidence,
          authorizedDocumentVersionIds: context.documentVersionIds ?? [],
        });
      } catch (error) {
        throw classifyOutputValidationError(error);
      }

      const outputSha256 = sha256Hex({
        fields: mapping.fields,
        needsInput: mapping.needsInput,
      });
      const durationMs = now().getTime() - startedAt;
      const inputRefs = buildInputRefs({
        ...(context.documentVersionIds === undefined
          ? {}
          : { documentVersionIds: context.documentVersionIds }),
        inputSha256,
        formTemplateVersionId,
      });

      await recordAiAudit(deps.auditPort, {
        consentId: consent.consentId,
        record: buildAuditRecord({
          context,
          workerId: options.workerId,
          purpose: "map",
          providerConfig,
          provider: response.provider,
          model: response.model,
          inputRefs,
          durationMs,
          status: "succeeded",
          outputSha256,
          ...(response.tokenCount === undefined ? {} : { tokenCount: response.tokenCount }),
          ...(response.costCents === undefined ? {} : { costCents: response.costCents }),
        }),
      });

      return {
        jobType: "ai_map",
        operation: "map_fields",
        provider: response.provider,
        model: response.model,
        promptVersion: providerConfig.promptVersion,
        consentId: consent.consentId,
        needsInput: mapping.needsInput,
        readyCount: mapping.fields.filter((field) => field.status === "ready").length,
        mapping,
      };
    } catch (error) {
      const normalized = toAiWorkerError(error, "job_failed", true);

      if (
        providerAttempted &&
        activeConsent !== undefined &&
        normalized.code !== "consent_required"
      ) {
        try {
          await recordAiAudit(deps.auditPort, {
            consentId: activeConsent.consentId,
            record: buildAuditRecord({
              context,
              workerId: options.workerId,
              purpose: "map",
              providerConfig,
              provider: providerConfig.provider,
              model: providerConfig.model,
              inputRefs: buildInputRefs({
                ...(context.documentVersionIds === undefined
                  ? {}
                  : { documentVersionIds: context.documentVersionIds }),
                inputSha256,
                formTemplateVersionId,
              }),
              durationMs: now().getTime() - startedAt,
              status: statusForFailure(normalized.code),
              errorCode: normalized.code,
            }),
          });
        } catch {
          // Preserve the original processing failure.
        }
      }

      throw normalized;
    }
  }

  return {
    async process(context, options) {
      if (options.workerId.trim().length === 0) {
        throw new AiWorkerError("invalid_context", "AI worker identity is required.", {
          retryable: false,
        });
      }

      if (context.workerPool !== "ai" || !isAiJobType(context.jobType)) {
        throw new AiWorkerError(
          "invalid_context",
          "AI worker received an unsupported job context.",
          {
            retryable: false,
          },
        );
      }

      const providerConfig = resolveEnabledProviderConfig(deps.provider);

      if (context.jobType === "ai_extract") {
        return processExtraction(context, options, providerConfig);
      }

      return processMapping(context, options, providerConfig);
    },
  };
}
