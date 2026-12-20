import {
  HUMAN_HANDOFF_MAX_TTL_SECONDS,
  isBrowserNavigationAllowed,
  validateHumanHandoffSession,
  validateSubmissionEvidence,
  type HumanHandoffType,
  type SubmissionEvidence,
} from "@formpilot/shared/browser-automation";
import { validateIntegrationSpec, type IntegrationSpec } from "@formpilot/shared/integrations";
import type { AuthenticatedJobContext } from "../runtime/authenticated-context.js";
import type { RelayScreencastSource } from "./relay-gateway.js";

export class BrowserWorkerError extends Error {
  readonly code: string;
  readonly reason: string | undefined;

  constructor(code: string, message: string, reason?: string) {
    super(message);
    this.name = "BrowserWorkerError";
    this.code = code;
    this.reason = reason;
  }
}

export type BrowserDriverHandoffBlocker = {
  type: Exclude<HumanHandoffType, "selector_drift" | "unexpected_field" | "manual_fallback">;
  selector?: string;
};

export type BrowserDriverBlocker =
  | BrowserDriverHandoffBlocker
  | { type: "selector_drift"; detail?: string }
  | { type: "unexpected_field"; fieldKey: string };

export type BrowserMappedField = {
  fieldKey: string;
  selector: string;
  value: string;
};

export type BrowserDocumentUpload = {
  documentVersionId: string;
  storageRef: string;
};

export type BrowserSubmissionResult = {
  status: "submitted" | "timeout" | "failed";
  receiptReference?: string;
  confirmationText?: string;
  errorCode?: string;
};

export type BrowserSiteSession = {
  readonly sessionId: string;
  navigate(url: string): Promise<{ finalUrl: string }>;
  fillFields(fields: readonly BrowserMappedField[]): Promise<void>;
  uploadDocument(document: BrowserDocumentUpload): Promise<void>;
  detectBlockers(): Promise<BrowserDriverBlocker[]>;
  submit(): Promise<BrowserSubmissionResult>;
  captureEvidence(): Promise<SubmissionEvidence>;
  close(): Promise<void>;
  /** Optional in-memory CDP Screencast source for assisted/remote relay. */
  getRelaySource?(): RelayScreencastSource | undefined;
};

export type BrowserRelayAttachmentPort = {
  attach(input: {
    handoffId: string;
    jobId: string;
    jobToken: string;
    mode: "assisted_kiosk" | "remote_handoff";
    source: RelayScreencastSource;
  }): Promise<void>;
};

export type BrowserSiteDriver = {
  readonly kind: "disabled" | "approved" | "mock";
  openSession(input: {
    jobId: string;
    tenantId: string;
    customerId: string;
    applicationId: string;
    integrationId: string;
    integrationRevisionId: string;
    idempotencyKey: string;
    integrationSpec: IntegrationSpec;
  }): Promise<BrowserSiteSession>;
};

/**
 * Fail-closed placeholder driver. Production uses the approved Playwright
 * driver from `playwright-driver.ts` only when browser runtime is explicitly
 * enabled; tests use the mock site driver.
 */
export function createDisabledBrowserSiteDriver(): BrowserSiteDriver {
  return {
    kind: "disabled",
    async openSession() {
      throw new BrowserWorkerError(
        "browser_runtime_unavailable",
        "No approved browser runtime is configured.",
      );
    },
  };
}

export type BrowserJobBundle = {
  integrationRevisionId: string;
  integrationSpec: IntegrationSpec;
  idempotencyKey: string;
  fields: Array<{ fieldKey: string; value: string }>;
  documents: BrowserDocumentUpload[];
};

export type BrowserJobBundlePort = {
  load(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    jobId: string;
    snapshotId: string;
    snapshotHash: string;
    integrationId: string;
  }): Promise<BrowserJobBundle>;
};

export type SubmissionAuthorizationDecision =
  | { allowed: true; attemptId: string; resume: boolean }
  | { allowed: false; reason: string };

export type SubmissionAuthorizationPort = {
  authorize(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    jobId: string;
    snapshotId: string;
    snapshotHash: string;
    integrationId: string;
    integrationRevisionId: string;
    idempotencyKey: string;
  }): Promise<SubmissionAuthorizationDecision>;
  markExternalStarted(input: { attemptId: string }): Promise<void>;
  recordResult(input: {
    attemptId: string;
    status: "submitted" | "failed" | "cancelled" | "needs_review";
    receiptReference?: string;
    evidence: SubmissionEvidence;
    errorCode?: string;
  }): Promise<void>;
};

export type HumanHandoffPort = {
  create(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    jobId: string;
    handoffType: HumanHandoffType;
    mode: "assisted_kiosk" | "remote_handoff";
    reason: string;
    instructions?: string;
    expiresAt: string;
  }): Promise<{ handoffId: string; status: string; expiresAt: string }>;
};

export type BrowserSubmissionOutcome =
  | {
      outcome: "submitted";
      attemptId: string;
      receiptReference: string;
      evidence: SubmissionEvidence;
      sessionId: string;
    }
  | {
      outcome: "awaiting_human_handoff";
      attemptId: string;
      handoffId: string;
      handoffType: HumanHandoffType;
      expiresAt: string;
      sessionId: string;
    }
  | {
      outcome: "needs_review";
      attemptId: string;
      reason: string;
      sessionId: string;
    }
  | {
      outcome: "failed";
      attemptId: string;
      errorCode: string;
      sessionId: string | null;
    };

export type BrowserSubmissionServiceOptions = {
  driver: BrowserSiteDriver;
  bundlePort: BrowserJobBundlePort;
  authorizationPort: SubmissionAuthorizationPort;
  handoffPort: HumanHandoffPort;
  relayPort?: BrowserRelayAttachmentPort;
  now?: () => Date;
  handoffTtlSeconds?: number;
};

const HANDOFF_REASON: Record<BrowserDriverHandoffBlocker["type"], string> = {
  captcha: "CAPTCHA requires a human step.",
  otp_mfa: "OTP/MFA requires a human step.",
  login_required: "Customer login requires a secure session handoff.",
  account_creation: "Account creation requires a human step.",
  payment: "Payment requires explicit human action.",
  identity_verification: "Identity verification requires a human step.",
  terms_acceptance: "Terms and privacy acceptance requires a human step.",
};

function safeErrorCode(value: unknown): string {
  return typeof value === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(value)
    ? value
    : "submission_failed";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class BrowserSubmissionService {
  private readonly driver: BrowserSiteDriver;
  private readonly bundlePort: BrowserJobBundlePort;
  private readonly authorizationPort: SubmissionAuthorizationPort;
  private readonly handoffPort: HumanHandoffPort;
  private readonly relayPort: BrowserRelayAttachmentPort | undefined;
  private readonly now: () => Date;
  private readonly handoffTtlSeconds: number;

  constructor(options: BrowserSubmissionServiceOptions) {
    this.driver = options.driver;
    this.bundlePort = options.bundlePort;
    this.authorizationPort = options.authorizationPort;
    this.handoffPort = options.handoffPort;
    this.relayPort = options.relayPort;
    this.now = options.now ?? (() => new Date());
    this.handoffTtlSeconds = options.handoffTtlSeconds ?? HUMAN_HANDOFF_MAX_TTL_SECONDS;

    if (
      !Number.isInteger(this.handoffTtlSeconds) ||
      this.handoffTtlSeconds < 1 ||
      this.handoffTtlSeconds > HUMAN_HANDOFF_MAX_TTL_SECONDS
    ) {
      throw new Error("Browser handoff TTL must be within the approved range.");
    }
  }

  async processSubmission(
    context: AuthenticatedJobContext,
    options: {
      handoffMode?: "assisted_kiosk" | "remote_handoff";
      jobToken?: string;
    } = {},
  ): Promise<BrowserSubmissionOutcome> {
    if (context.workerPool !== "browser" || context.jobType !== "submit") {
      throw new BrowserWorkerError(
        "invalid_context",
        "Browser worker requires a submit job context.",
      );
    }

    const snapshotId = context.snapshotId;
    const snapshotHash = context.snapshotHash;
    const integrationId = context.integrationId;

    if (snapshotId === undefined || snapshotHash === undefined || integrationId === undefined) {
      throw new BrowserWorkerError(
        "invalid_context",
        "Submit job context is missing snapshot or integration claims.",
      );
    }

    let bundle: BrowserJobBundle;

    try {
      bundle = await this.bundlePort.load({
        tenantId: context.tenantId,
        customerId: context.customerId,
        applicationId: context.applicationId,
        jobId: context.jobId,
        snapshotId,
        snapshotHash,
        integrationId,
      });
    } catch {
      throw new BrowserWorkerError("bundle_invalid", "Browser job bundle could not be loaded.");
    }

    let spec: IntegrationSpec;

    try {
      spec = validateIntegrationSpec(bundle.integrationSpec);
    } catch {
      throw new BrowserWorkerError("bundle_invalid", "Integration spec is invalid.");
    }

    if (
      bundle.integrationRevisionId.trim().length === 0 ||
      bundle.idempotencyKey.trim().length === 0
    ) {
      throw new BrowserWorkerError(
        "bundle_invalid",
        "Browser bundle is missing required references.",
      );
    }

    const mappedFields: BrowserMappedField[] = [];

    for (const field of bundle.fields) {
      const mapping = spec.fieldMap.find((entry) => entry.externalKey === field.fieldKey);

      if (mapping === undefined || mapping.selector === undefined) {
        return this.failBeforeDispatch(
          context,
          snapshotId,
          snapshotHash,
          integrationId,
          bundle,
          "unexpected_field",
        );
      }

      mappedFields.push({
        fieldKey: field.fieldKey,
        selector: mapping.selector,
        value: field.value,
      });
    }

    const authorization = await this.authorizationPort.authorize({
      tenantId: context.tenantId,
      customerId: context.customerId,
      applicationId: context.applicationId,
      jobId: context.jobId,
      snapshotId,
      snapshotHash,
      integrationId,
      integrationRevisionId: bundle.integrationRevisionId,
      idempotencyKey: bundle.idempotencyKey,
    });

    if (!authorization.allowed) {
      throw new BrowserWorkerError(
        "submission_not_authorized",
        "Submission was not authorized.",
        authorization.reason,
      );
    }

    const attemptId = authorization.attemptId;
    let session: BrowserSiteSession;

    try {
      session = await this.driver.openSession({
        jobId: context.jobId,
        tenantId: context.tenantId,
        customerId: context.customerId,
        applicationId: context.applicationId,
        integrationId,
        integrationRevisionId: bundle.integrationRevisionId,
        idempotencyKey: bundle.idempotencyKey,
        integrationSpec: spec,
      });
    } catch (error) {
      if (error instanceof BrowserWorkerError) {
        throw error;
      }

      throw new BrowserWorkerError(
        "browser_runtime_unavailable",
        "Browser session could not be opened.",
      );
    }

    try {
      if (!isAllowedUrl(spec, spec.canonicalUrl)) {
        return this.failAfterAttempt(attemptId, session.sessionId, "navigation_blocked");
      }

      let navigation: { finalUrl: string };

      try {
        navigation = await session.navigate(spec.canonicalUrl);
      } catch {
        return this.failAfterAttempt(attemptId, session.sessionId, "navigation_failed");
      }

      const finalUrlCheck = isAllowedUrl(spec, navigation.finalUrl);

      if (!finalUrlCheck) {
        return this.failAfterAttempt(attemptId, session.sessionId, "navigation_blocked");
      }

      try {
        await session.fillFields(mappedFields);
      } catch {
        return this.failAfterAttempt(attemptId, session.sessionId, "field_fill_failed");
      }

      for (const document of bundle.documents) {
        if (
          typeof document.documentVersionId !== "string" ||
          document.documentVersionId.trim().length === 0 ||
          typeof document.storageRef !== "string" ||
          document.storageRef.trim().length === 0
        ) {
          return this.failAfterAttempt(attemptId, session.sessionId, "document_invalid");
        }

        try {
          await session.uploadDocument({
            documentVersionId: document.documentVersionId,
            storageRef: document.storageRef,
          });
        } catch {
          return this.failAfterAttempt(attemptId, session.sessionId, "document_upload_failed");
        }
      }

      let blockers: BrowserDriverBlocker[];

      try {
        blockers = await session.detectBlockers();
      } catch {
        return this.failAfterAttempt(attemptId, session.sessionId, "blocker_detection_failed");
      }

      const blocking = blockers[0];

      if (blocking !== undefined) {
        if (blocking.type === "selector_drift" || blocking.type === "unexpected_field") {
          return this.failAfterAttempt(attemptId, session.sessionId, blocking.type);
        }

        const expiresAt = new Date(
          this.now().getTime() + this.handoffTtlSeconds * 1000,
        ).toISOString();
        const reason = HANDOFF_REASON[blocking.type];
        const handoff = await this.handoffPort.create({
          tenantId: context.tenantId,
          customerId: context.customerId,
          applicationId: context.applicationId,
          jobId: context.jobId,
          handoffType: blocking.type,
          mode: options.handoffMode ?? "assisted_kiosk",
          reason,
          instructions:
            "Complete the required human step in the isolated browser session; never share OTPs or passwords in chat.",
          expiresAt,
        });

        validateHumanHandoffSession({
          handoffId: handoff.handoffId,
          tenantId: context.tenantId,
          customerId: context.customerId,
          applicationId: context.applicationId,
          jobId: context.jobId,
          handoffType: blocking.type,
          mode: options.handoffMode ?? "assisted_kiosk",
          status: handoff.status === "completed" ? "completed" : "pending",
          reason,
          instructions:
            "Complete the required human step in the isolated browser session; never share OTPs or passwords in chat.",
          expiresAt: handoff.expiresAt,
          createdAt: this.now().toISOString(),
        });

        if (
          this.relayPort !== undefined &&
          options.jobToken !== undefined &&
          session.getRelaySource !== undefined
        ) {
          const source = session.getRelaySource();
          if (source !== undefined) {
            try {
              await this.relayPort.attach({
                handoffId: handoff.handoffId,
                jobId: context.jobId,
                jobToken: options.jobToken,
                mode: options.handoffMode ?? "assisted_kiosk",
                source,
              });
            } catch {
              // Assisted kiosk remains available when the optional relay is unavailable.
            }
          }
        }

        return {
          outcome: "awaiting_human_handoff",
          attemptId,
          handoffId: handoff.handoffId,
          handoffType: blocking.type,
          expiresAt: handoff.expiresAt,
          sessionId: session.sessionId,
        };
      }

      await this.authorizationPort.markExternalStarted({ attemptId });

      let submitResult: BrowserSubmissionResult;

      try {
        submitResult = await session.submit();
      } catch {
        submitResult = { status: "timeout" };
      }

      if (submitResult.status === "timeout") {
        const evidence = await this.safeCaptureEvidence(session);
        await this.authorizationPort.recordResult({
          attemptId,
          status: "needs_review",
          evidence: { ...evidence, errorCode: "submission_timeout" },
          errorCode: "submission_timeout",
        });

        return {
          outcome: "needs_review",
          attemptId,
          reason: "submission_timeout",
          sessionId: session.sessionId,
        };
      }

      if (submitResult.status === "failed") {
        const errorCode = safeErrorCode(submitResult.errorCode);
        const evidence = await this.safeCaptureEvidence(session);
        await this.authorizationPort.recordResult({
          attemptId,
          status: "failed",
          evidence: { ...evidence, errorCode },
          errorCode,
        });

        return {
          outcome: "failed",
          attemptId,
          errorCode,
          sessionId: session.sessionId,
        };
      }

      const receiptReference = submitResult.receiptReference?.trim();

      if (receiptReference === undefined || receiptReference.length === 0) {
        const evidence = await this.safeCaptureEvidence(session);
        await this.authorizationPort.recordResult({
          attemptId,
          status: "needs_review",
          evidence: { ...evidence, errorCode: "receipt_missing" },
          errorCode: "receipt_missing",
        });

        return {
          outcome: "needs_review",
          attemptId,
          reason: "receipt_missing",
          sessionId: session.sessionId,
        };
      }

      const evidence = await this.safeCaptureEvidence(session);
      await this.authorizationPort.recordResult({
        attemptId,
        status: "submitted",
        receiptReference,
        evidence,
      });

      return {
        outcome: "submitted",
        attemptId,
        receiptReference,
        evidence,
        sessionId: session.sessionId,
      };
    } finally {
      await session.close().catch(() => undefined);
    }
  }

  private async failBeforeDispatch(
    context: AuthenticatedJobContext,
    snapshotId: string,
    snapshotHash: string,
    integrationId: string,
    bundle: BrowserJobBundle,
    errorCode: string,
  ): Promise<BrowserSubmissionOutcome> {
    const authorization = await this.authorizationPort.authorize({
      tenantId: context.tenantId,
      customerId: context.customerId,
      applicationId: context.applicationId,
      jobId: context.jobId,
      snapshotId,
      snapshotHash,
      integrationId,
      integrationRevisionId: bundle.integrationRevisionId,
      idempotencyKey: bundle.idempotencyKey,
    });

    if (!authorization.allowed) {
      throw new BrowserWorkerError(
        "submission_not_authorized",
        "Submission was not authorized.",
        authorization.reason,
      );
    }

    await this.authorizationPort.recordResult({
      attemptId: authorization.attemptId,
      status: "failed",
      evidence: { errorCode },
      errorCode,
    });

    return {
      outcome: "failed",
      attemptId: authorization.attemptId,
      errorCode,
      sessionId: null,
    };
  }

  private async failAfterAttempt(
    attemptId: string,
    sessionId: string,
    errorCode: string,
  ): Promise<BrowserSubmissionOutcome> {
    await this.authorizationPort.recordResult({
      attemptId,
      status: "failed",
      evidence: { errorCode },
      errorCode,
    });

    return {
      outcome: "failed",
      attemptId,
      errorCode,
      sessionId,
    };
  }

  private async safeCaptureEvidence(session: BrowserSiteSession): Promise<SubmissionEvidence> {
    try {
      const raw: unknown = await session.captureEvidence();

      if (!isRecord(raw)) {
        return {};
      }

      if ("rawScreenshot" in raw || "html" in raw) {
        throw new BrowserWorkerError("evidence_invalid", "Raw browser evidence is not allowed.");
      }

      return validateSubmissionEvidence(raw);
    } catch {
      return {};
    }
  }
}

function isAllowedUrl(spec: IntegrationSpec, url: string): boolean {
  return isBrowserNavigationAllowed(spec, url).allowed;
}
