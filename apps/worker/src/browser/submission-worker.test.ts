import { describe, expect, it, vi } from "vitest";
import { validateIntegrationSpec } from "@formpilot/shared/integrations";
import { createTestAuthenticatedContextBoundary } from "../testing/authenticated-context.js";
import { createMockBrowserSiteDriver } from "../testing/mock-browser-site-driver.js";
import { BrowserSubmissionService, BrowserWorkerError } from "./submission-worker.js";
import type {
  BrowserJobBundle,
  BrowserJobBundlePort,
  HumanHandoffPort,
  SubmissionAuthorizationPort,
} from "./submission-worker.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const jobId = "44444444-4444-4444-8444-444444444444";
const snapshotId = "55555555-5555-4555-8555-555555555555";
const snapshotHash = "a".repeat(64);
const integrationId = "66666666-6666-4666-8666-666666666666";
const revisionId = "77777777-7777-4777-8777-777777777777";
const versionId = "88888888-8888-4888-8888-888888888888";
const leaseId = "99999999-9999-4999-8999-999999999999";
const handoffId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const workerId = "worker-browser-1";
const instanceId = "instance-browser-1";
const fixedNow = () => new Date("2026-12-16T10:00:00.000Z");

const spec = validateIntegrationSpec({
  canonicalDomain: "example.edu",
  canonicalUrl: "https://example.edu/admissions/apply",
  displayName: "Example University Admissions",
  urlPatterns: ["https://example.edu/admissions/*"],
  fieldMap: [
    {
      externalKey: "full_name",
      label: "Full name",
      semanticKey: "full_name",
      source: "profile",
      required: true,
      selector: "#full_name",
    },
  ],
  requirementRefs: ["full_name"],
  authMethod: "public",
  blockers: [],
  successSignal: { selector: "#confirmation", receiptFormat: "reference" },
  selectors: [
    { name: "full_name", selector: "#full_name", required: true, kind: "field" },
    { name: "submit", selector: "#submit", required: true, kind: "submit" },
  ],
  testTargetUrl: "https://example.edu/admissions/apply",
  riskTier: "standard",
});

function bundle(overrides: Partial<BrowserJobBundle> = {}): BrowserJobBundle {
  return {
    integrationRevisionId: revisionId,
    integrationSpec: spec,
    idempotencyKey: "submission-idem-0001",
    fields: [{ fieldKey: "full_name", value: "Karim Rahman" }],
    documents: [{ documentVersionId: versionId, storageRef: "vault-ref-1" }],
    ...overrides,
  };
}

async function makeContext(overrides: Record<string, unknown> = {}) {
  return createTestAuthenticatedContextBoundary().authenticate({
    jobId,
    tenantId,
    customerId,
    applicationId,
    jobType: "submit",
    attempt: 1,
    authorizationVersion: 1,
    workerPool: "browser",
    workerId,
    instanceId,
    leaseId,
    snapshotId,
    snapshotHash,
    integrationId,
    ...overrides,
  });
}

function createAuthorizationPort(
  decisions: Array<
    { allowed: true; attemptId: string; resume: boolean } | { allowed: false; reason: string }
  > = [],
) {
  const calls: string[] = [];
  const authorize = vi.fn<SubmissionAuthorizationPort["authorize"]>(async () => {
    calls.push("authorize");
    const next = decisions.shift() ?? {
      allowed: true as const,
      attemptId: "attempt-1",
      resume: false,
    };
    return next;
  });
  const markExternalStarted = vi.fn<SubmissionAuthorizationPort["markExternalStarted"]>(
    async () => {
      calls.push("markExternalStarted");
    },
  );
  const recordResult = vi.fn<SubmissionAuthorizationPort["recordResult"]>(async (input) => {
    calls.push(`recordResult:${input.status}`);
  });

  return {
    port: {
      authorize,
      markExternalStarted,
      recordResult,
    } satisfies SubmissionAuthorizationPort,
    calls,
    authorize,
    markExternalStarted,
    recordResult,
  };
}

function createHandoffPort() {
  const create = vi.fn<HumanHandoffPort["create"]>(async (input) => {
    return {
      handoffId,
      status: "pending",
      expiresAt: input.expiresAt,
    };
  });

  return { port: { create } satisfies HumanHandoffPort, create };
}

function createBundlePort(jobBundle: BrowserJobBundle = bundle()) {
  const load = vi.fn<BrowserJobBundlePort["load"]>(async () => jobBundle);
  return { port: { load } satisfies BrowserJobBundlePort, load };
}

function setup(
  driverOptions: Parameters<typeof createMockBrowserSiteDriver>[0] = {},
  options: {
    jobBundle?: BrowserJobBundle;
    decisions?: Array<
      { allowed: true; attemptId: string; resume: boolean } | { allowed: false; reason: string }
    >;
  } = {},
) {
  const driverFixture = createMockBrowserSiteDriver(driverOptions);
  const bundlePort = createBundlePort(options.jobBundle ?? bundle());
  const auth = createAuthorizationPort(options.decisions);
  const handoff = createHandoffPort();
  const service = new BrowserSubmissionService({
    driver: driverFixture.driver,
    bundlePort: bundlePort.port,
    authorizationPort: auth.port,
    handoffPort: handoff.port,
    now: fixedNow,
  });

  return { service, driverFixture, bundlePort, auth, handoff };
}

describe("BrowserSubmissionService", () => {
  it("submits an approved mock site with mapped fields, document upload, and redacted evidence", async () => {
    const { service, driverFixture, auth, handoff } = setup();
    const context = await makeContext();

    const outcome = await service.processSubmission(context);

    expect(outcome).toMatchObject({
      outcome: "submitted",
      attemptId: "attempt-1",
      receiptReference: "RECEIPT-MOCK-1",
      sessionId: "session-1",
    });
    expect(auth.calls).toEqual(["authorize", "markExternalStarted", "recordResult:submitted"]);
    expect(driverFixture.calls.navigate).toEqual([
      { sessionId: "session-1", url: "https://example.edu/admissions/apply" },
    ]);
    expect(driverFixture.calls.fillFields).toEqual([
      {
        sessionId: "session-1",
        fields: [{ fieldKey: "full_name", selector: "#full_name", value: "Karim Rahman" }],
      },
    ]);
    expect(driverFixture.calls.uploadDocument).toEqual([
      {
        sessionId: "session-1",
        document: { documentVersionId: versionId, storageRef: "vault-ref-1" },
      },
    ]);
    expect(driverFixture.sessions).toEqual([
      { sessionId: "session-1", cookies: ["session-cookie-1"], closed: true },
    ]);
    expect(auth.recordResult).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptId: "attempt-1",
        status: "submitted",
        receiptReference: "RECEIPT-MOCK-1",
        evidence: expect.objectContaining({
          receiptHash: "f".repeat(64),
          screenshotHashes: ["e".repeat(64)],
        }),
      }),
    );
    expect(handoff.create).not.toHaveBeenCalled();
    expect(JSON.stringify(outcome)).not.toContain("Synthetic confirmation text");
  });

  it("pauses for CAPTCHA handoff without submitting and resumes in a fresh ephemeral session", async () => {
    const { service, driverFixture, auth, handoff } = setup(
      { blockers: [{ type: "captcha", selector: "#captcha" }] },
      {
        decisions: [
          { allowed: true, attemptId: "attempt-1", resume: false },
          { allowed: true, attemptId: "attempt-1", resume: true },
        ],
      },
    );
    const context = await makeContext();

    const paused = await service.processSubmission(context);

    expect(paused).toMatchObject({
      outcome: "awaiting_human_handoff",
      attemptId: "attempt-1",
      handoffId,
      handoffType: "captcha",
      sessionId: "session-1",
    });
    expect(handoff.create).toHaveBeenCalledWith(
      expect.objectContaining({
        handoffType: "captcha",
        mode: "assisted_kiosk",
        reason: expect.stringMatching(/captcha/i),
      }),
    );
    expect(auth.markExternalStarted).not.toHaveBeenCalled();
    expect(driverFixture.calls.submit).toHaveLength(0);
    expect(auth.recordResult).not.toHaveBeenCalled();
    expect(driverFixture.sessions[0]?.closed).toBe(true);

    driverFixture.setBlockers([]);
    const resumed = await service.processSubmission(context);

    expect(resumed).toMatchObject({ outcome: "submitted", attemptId: "attempt-1" });
    expect(auth.authorize).toHaveBeenCalledTimes(2);
    expect(driverFixture.calls.submit).toHaveLength(1);
    expect(driverFixture.sessions).toHaveLength(2);
    expect(driverFixture.sessions[0]?.sessionId).not.toBe(driverFixture.sessions[1]?.sessionId);
    expect(driverFixture.sessions[0]?.cookies).not.toEqual(driverFixture.sessions[1]?.cookies);
    expect(driverFixture.sessions.every((session) => session.closed)).toBe(true);
  });

  it("stops before submit on selector drift and unexpected snapshot fields", async () => {
    const drifted = setup({ blockers: [{ type: "selector_drift", detail: "submit moved" }] });
    const driftOutcome = await drifted.service.processSubmission(await makeContext());

    expect(driftOutcome).toMatchObject({
      outcome: "failed",
      errorCode: "selector_drift",
      sessionId: "session-1",
    });
    expect(drifted.driverFixture.calls.fillFields).toHaveLength(1);
    expect(drifted.driverFixture.calls.submit).toHaveLength(0);
    expect(drifted.auth.markExternalStarted).not.toHaveBeenCalled();
    expect(drifted.auth.recordResult).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", errorCode: "selector_drift" }),
    );

    const unexpected = setup(
      {},
      {
        jobBundle: bundle({
          fields: [
            { fieldKey: "full_name", value: "Karim Rahman" },
            { fieldKey: "invented_field", value: "must not be filled" },
          ],
        }),
      },
    );
    const unexpectedOutcome = await unexpected.service.processSubmission(await makeContext());

    expect(unexpectedOutcome).toMatchObject({
      outcome: "failed",
      errorCode: "unexpected_field",
      sessionId: null,
    });
    expect(unexpected.driverFixture.calls.openSession).toHaveLength(0);
    expect(unexpected.auth.recordResult).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", errorCode: "unexpected_field" }),
    );
  });

  it("blocks off-allowlist redirects before filling fields or submitting", async () => {
    const { service, driverFixture, auth } = setup({
      redirectTo: "https://evil.example/steal",
    });

    const outcome = await service.processSubmission(await makeContext());

    expect(outcome).toMatchObject({
      outcome: "failed",
      errorCode: "navigation_blocked",
      sessionId: "session-1",
    });
    expect(driverFixture.calls.navigate).toHaveLength(1);
    expect(driverFixture.calls.fillFields).toHaveLength(0);
    expect(driverFixture.calls.submit).toHaveLength(0);
    expect(auth.markExternalStarted).not.toHaveBeenCalled();
    expect(auth.recordResult).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", errorCode: "navigation_blocked" }),
    );
    expect(driverFixture.sessions[0]?.closed).toBe(true);
  });

  it("records timeout/uncertain outcomes as needs_review without blind retry", async () => {
    const { service, driverFixture, auth } = setup({
      submitResult: { status: "timeout" },
    });

    const outcome = await service.processSubmission(await makeContext());

    expect(outcome).toMatchObject({
      outcome: "needs_review",
      attemptId: "attempt-1",
      reason: "submission_timeout",
    });
    expect(driverFixture.calls.submit).toHaveLength(1);
    expect(auth.markExternalStarted).toHaveBeenCalledTimes(1);
    expect(auth.recordResult).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "needs_review",
        errorCode: "submission_timeout",
      }),
    );
    expect(driverFixture.sessions[0]?.closed).toBe(true);
  });

  it("fails closed before opening a browser session when submission is not authorized", async () => {
    const { service, driverFixture, auth } = setup(
      {},
      { decisions: [{ allowed: false, reason: "duplicate_submission" }] },
    );

    try {
      await service.processSubmission(await makeContext());
      throw new Error("Expected authorization denial.");
    } catch (error) {
      expect(error).toBeInstanceOf(BrowserWorkerError);
      expect((error as BrowserWorkerError).code).toBe("submission_not_authorized");
      expect((error as BrowserWorkerError).reason).toBe("duplicate_submission");
    }

    expect(driverFixture.calls.openSession).toHaveLength(0);
    expect(driverFixture.calls.submit).toHaveLength(0);
    expect(auth.markExternalStarted).not.toHaveBeenCalled();
    expect(auth.recordResult).not.toHaveBeenCalled();
  });

  it("isolates cookies/sessions per job and closes both sessions", async () => {
    const { service, driverFixture } = setup();

    await service.processSubmission(await makeContext());
    await service.processSubmission(
      await makeContext({ jobId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }),
    );

    expect(driverFixture.sessions).toHaveLength(2);
    expect(driverFixture.sessions[0]?.sessionId).not.toBe(driverFixture.sessions[1]?.sessionId);
    expect(driverFixture.sessions[0]?.cookies).not.toEqual(driverFixture.sessions[1]?.cookies);
    expect(driverFixture.sessions.every((session) => session.closed)).toBe(true);
  });

  it("supports human handoff modes without accepting credential/OTP fields", async () => {
    const { service, handoff } = setup({ blockers: [{ type: "otp_mfa" }] });

    const outcome = await service.processSubmission(await makeContext(), {
      handoffMode: "remote_handoff",
    });

    expect(outcome).toMatchObject({
      outcome: "awaiting_human_handoff",
      handoffType: "otp_mfa",
    });
    expect(handoff.create).toHaveBeenCalledWith(
      expect.objectContaining({
        handoffType: "otp_mfa",
        mode: "remote_handoff",
      }),
    );
    expect(handoff.create.mock.calls[0]?.[0]).not.toHaveProperty("otp");
    expect(handoff.create.mock.calls[0]?.[0]).not.toHaveProperty("password");
  });
});
