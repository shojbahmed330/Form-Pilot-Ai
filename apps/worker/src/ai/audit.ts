import { createHash } from "node:crypto";
import { validateAiAuditRecord, type AiAuditRecord } from "@formpilot/shared/ai";
import { AiWorkerError } from "./errors.js";
import type { AiAuditPort } from "./ports.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sha256Hex(value: unknown): string {
  const data = typeof value === "string" ? value : JSON.stringify(value);

  return createHash("sha256").update(data).digest("hex");
}

export async function recordAiAudit(
  port: AiAuditPort,
  input: { record: AiAuditRecord; consentId: string },
): Promise<void> {
  let record: AiAuditRecord;

  try {
    record = validateAiAuditRecord(input.record);
  } catch {
    throw new AiWorkerError("audit_unavailable", "AI audit metadata is invalid.", {
      retryable: false,
    });
  }

  if (!UUID_PATTERN.test(input.consentId)) {
    throw new AiWorkerError("audit_unavailable", "AI audit consent reference is invalid.", {
      retryable: false,
    });
  }

  try {
    await port.recordRun({ record, consentId: input.consentId });
  } catch {
    throw new AiWorkerError("audit_unavailable", "AI audit recording failed.", {
      retryable: true,
    });
  }
}
