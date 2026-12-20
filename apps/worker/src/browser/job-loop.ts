import type { JobClaim, Lease, WorkerIdentity } from "@formpilot/shared/jobs";
import type { JobTokenClaims } from "@formpilot/shared/job-token";
import type {
  AuthenticatedContextBoundary,
  AuthenticatedJobContext,
} from "../runtime/authenticated-context.js";
import type { BrowserSubmissionOutcome, BrowserSubmissionService } from "./submission-worker.js";

export type BrowserWorkerErrorLike = {
  code: string;
};

export type BrowserClaimedJob = {
  claim: JobClaim;
  jobToken: string;
};

export type BrowserJobQueuePort = {
  claim(worker: WorkerIdentity): Promise<BrowserClaimedJob | null>;
  heartbeat(lease: Lease): Promise<Lease>;
  complete(lease: Lease): Promise<void>;
  fail(lease: Lease, reason: string): Promise<void>;
  cancel(lease: Lease): Promise<void>;
};

export type BrowserJobTokenVerifier = {
  verify(token: string, context: AuthenticatedJobContext): Promise<JobTokenClaims>;
};

export type BrowserSubmissionProcessor = {
  processSubmission(
    context: AuthenticatedJobContext,
    options?: {
      handoffMode?: "assisted_kiosk" | "remote_handoff";
      jobToken?: string;
    },
  ): Promise<BrowserSubmissionOutcome>;
};

export type BrowserWorkerLoopConfig = {
  worker: WorkerIdentity;
  maxJobsPerCycle: number;
  jobTimeoutMs: number;
};

export type BrowserWorkerLoopLogger = {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

export type BrowserWorkerLoopDeps = {
  config: BrowserWorkerLoopConfig;
  queue: BrowserJobQueuePort;
  contextBoundary: AuthenticatedContextBoundary;
  tokenVerifier: BrowserJobTokenVerifier;
  processor: BrowserSubmissionProcessor | BrowserSubmissionService;
  logger: BrowserWorkerLoopLogger;
  now?: () => Date;
  onActiveJobsChange?: (activeJobs: number) => void;
};

export type BrowserWorkerCycleSummary = {
  claimed: number;
  completed: number;
  awaitingHandoff: number;
  needsReview: number;
  failed: number;
};

const SAFE_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

function contextInvalid(): Error {
  const error = new Error(
    "Authenticated browser job context is invalid or unavailable.",
  ) as Error & {
    code: string;
  };
  error.code = "context_invalid";
  return error;
}

function safeErrorCode(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && SAFE_CODE_PATTERN.test(code)) {
      return code;
    }
  }
  return fallback;
}

function optionalStringArraysEqual(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function assertClaimMatchesContext(
  claim: JobClaim,
  context: AuthenticatedJobContext,
  worker: WorkerIdentity,
): void {
  if (
    worker.pool !== "browser" ||
    claim.workerPool !== "browser" ||
    context.workerPool !== "browser" ||
    claim.jobType !== "submit" ||
    context.jobType !== "submit"
  ) {
    throw contextInvalid();
  }

  if (
    claim.jobId !== context.jobId ||
    claim.tenantId !== context.tenantId ||
    claim.customerId !== context.customerId ||
    claim.applicationId !== context.applicationId ||
    claim.jobType !== context.jobType ||
    claim.attempt !== context.attempt ||
    claim.authorizationVersion !== context.authorizationVersion ||
    claim.leaseId !== context.leaseId ||
    claim.workerId !== context.workerId ||
    claim.instanceId !== context.instanceId ||
    claim.workerId !== worker.workerId ||
    claim.instanceId !== worker.instanceId ||
    claim.workerPool !== context.workerPool
  ) {
    throw contextInvalid();
  }

  if (
    claim.snapshotId !== context.snapshotId ||
    claim.snapshotHash !== context.snapshotHash ||
    claim.integrationId !== context.integrationId ||
    !optionalStringArraysEqual(claim.documentVersionIds, context.documentVersionIds) ||
    claim.formTemplateVersionId !== context.formTemplateVersionId ||
    JSON.stringify(claim.approvals ?? null) !== JSON.stringify(context.approvals ?? null)
  ) {
    throw contextInvalid();
  }
}

function assertTokenClaimsMatchContext(
  claims: JobTokenClaims,
  context: AuthenticatedJobContext,
): void {
  if (
    claims.sub !== context.jobId ||
    claims.tenant_id !== context.tenantId ||
    claims.customer_id !== context.customerId ||
    claims.application_id !== context.applicationId ||
    claims.job_type !== "submit" ||
    claims.scope !== "submission.execute" ||
    claims.worker_pool !== "browser" ||
    claims.worker_pool !== context.workerPool ||
    claims.attempt !== context.attempt ||
    claims.authorization_version !== context.authorizationVersion ||
    claims.worker_id !== context.workerId ||
    claims.instance_id !== context.instanceId ||
    claims.lease_id !== context.leaseId ||
    claims.snapshot_id !== context.snapshotId ||
    claims.snapshot_hash !== context.snapshotHash ||
    claims.integration_id !== context.integrationId
  ) {
    throw contextInvalid();
  }
}

function toLease(claim: JobClaim, worker: WorkerIdentity): Lease {
  return {
    leaseId: claim.leaseId,
    jobId: claim.jobId,
    workerId: worker.workerId,
    instanceId: worker.instanceId,
    attempt: claim.attempt,
    expiresAt: claim.expiresAt,
  };
}

/**
 * Browser worker loop. It verifies every claimed job against the authenticated
 * context + job token before opening an isolated browser. Submitted/handoff/
 * needs_review outcomes release the lease; failures are failed without blind
 * retry to prevent duplicate external submissions.
 */
export class BrowserWorkerLoop {
  constructor(private readonly deps: BrowserWorkerLoopDeps) {}

  async runOnce(): Promise<BrowserWorkerCycleSummary> {
    const summary: BrowserWorkerCycleSummary = {
      claimed: 0,
      completed: 0,
      awaitingHandoff: 0,
      needsReview: 0,
      failed: 0,
    };

    for (let index = 0; index < this.deps.config.maxJobsPerCycle; index += 1) {
      const claimed = await this.deps.queue.claim(this.deps.config.worker);
      if (claimed === null) break;

      summary.claimed += 1;
      this.deps.onActiveJobsChange?.(1);
      const lease = toLease(claimed.claim, this.deps.config.worker);

      try {
        const verified = await this.loadAndVerify(claimed);
        const context = verified.context;
        const outcome = await this.processWithTimeout(context, verified.jobToken);
        const recorded = await this.updateQueue(() => this.deps.queue.complete(lease));

        if (recorded) {
          if (outcome.outcome === "awaiting_human_handoff") {
            summary.awaitingHandoff += 1;
          } else if (outcome.outcome === "needs_review") {
            summary.needsReview += 1;
          } else if (outcome.outcome === "submitted") {
            summary.completed += 1;
          } else {
            summary.failed += 1;
          }

          this.deps.logger.info("browser.job.outcome", {
            outcome: outcome.outcome,
            ...(outcome.outcome === "awaiting_human_handoff"
              ? { handoffType: outcome.handoffType }
              : {}),
          });
        }
      } catch (error) {
        const code = safeErrorCode(error, "job_failed");
        const recorded = await this.updateQueue(() => this.deps.queue.fail(lease, code));

        if (recorded) {
          summary.failed += 1;
          this.deps.logger.warn("browser.job.failed", { errorCode: code });
        }
      } finally {
        this.deps.onActiveJobsChange?.(0);
      }
    }

    return summary;
  }

  private async loadAndVerify(
    claimed: BrowserClaimedJob,
  ): Promise<{ context: AuthenticatedJobContext; jobToken: string }> {
    const { claim, jobToken } = claimed;
    const worker = this.deps.config.worker;

    if (
      claim.workerId !== worker.workerId ||
      claim.instanceId !== worker.instanceId ||
      claim.workerPool !== "browser" ||
      claim.jobType !== "submit" ||
      worker.pool !== "browser"
    ) {
      throw contextInvalid();
    }

    let context: AuthenticatedJobContext;

    try {
      context = await this.deps.contextBoundary.load({
        jobId: claim.jobId,
        tenantId: claim.tenantId,
        workerId: worker.workerId,
        instanceId: worker.instanceId,
        leaseId: claim.leaseId,
      });
    } catch {
      throw contextInvalid();
    }

    assertClaimMatchesContext(claim, context, worker);

    let tokenClaims: JobTokenClaims;

    try {
      tokenClaims = await this.deps.tokenVerifier.verify(jobToken, context);
    } catch {
      throw contextInvalid();
    }

    assertTokenClaimsMatchContext(tokenClaims, context);
    return { context, jobToken };
  }

  private async processWithTimeout(
    context: AuthenticatedJobContext,
    jobToken: string,
  ): Promise<BrowserSubmissionOutcome> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        const error = new Error("Browser job timed out.") as Error & { code: string };
        error.code = "job_timeout";
        reject(error);
      }, this.deps.config.jobTimeoutMs);
    });

    try {
      return await Promise.race([
        this.deps.processor.processSubmission(context, { jobToken }),
        timeoutPromise,
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async updateQueue(action: () => Promise<void>): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (error) {
      this.deps.logger.error("browser.job.queue_update_failed", {
        errorCode: safeErrorCode(error, "queue_update_failed"),
      });
      return false;
    }
  }
}
