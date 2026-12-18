import type { JobClaim, Lease, WorkerIdentity } from "@formpilot/shared/jobs";
import type { JobTokenClaims } from "@formpilot/shared/job-token";
import type {
  AuthenticatedContextBoundary,
  AuthenticatedJobContext,
} from "../runtime/authenticated-context.js";
import { AiWorkerError, safeErrorCode, toAiWorkerError } from "./errors.js";
import type { AiClaimedJob, AiJobQueuePort, AiJobTokenVerifier } from "./ports.js";
import type { AiWorkerProcessResult, AiWorkerProcessor } from "./processor.js";

export type AiWorkerLoopConfig = {
  worker: WorkerIdentity;
  maxJobsPerCycle: number;
  maxAttempts: number;
  retryBaseMs: number;
  retryMaxMs: number;
  jobTimeoutMs: number;
};

export type AiWorkerLoopLogger = {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

export type AiWorkerLoopDeps = {
  config: AiWorkerLoopConfig;
  queue: AiJobQueuePort;
  contextBoundary: AuthenticatedContextBoundary;
  tokenVerifier: AiJobTokenVerifier;
  processor: AiWorkerProcessor;
  logger: AiWorkerLoopLogger;
  now?: () => Date;
  onActiveJobsChange?: (activeJobs: number) => void;
};

export type AiWorkerCycleSummary = {
  claimed: number;
  completed: number;
  retried: number;
  failed: number;
};

function isAiJobType(value: string): value is "ai_extract" | "ai_map" {
  return value === "ai_extract" || value === "ai_map";
}

function contextInvalid(): AiWorkerError {
  return new AiWorkerError(
    "context_invalid",
    "Authenticated job context is invalid or unavailable.",
    { retryable: false },
  );
}

function optionalStringArraysEqual(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === undefined || right === undefined) {
    return left === right;
  }

  if (left.length !== right.length) {
    return false;
  }

  return left.every((value, index) => value === right[index]);
}

function assertClaimMatchesContext(
  claim: JobClaim,
  context: AuthenticatedJobContext,
  worker: WorkerIdentity,
): void {
  if (
    worker.pool !== "ai" ||
    claim.workerPool !== "ai" ||
    context.workerPool !== "ai" ||
    !isAiJobType(claim.jobType) ||
    !isAiJobType(context.jobType)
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
    !optionalStringArraysEqual(claim.documentVersionIds, context.documentVersionIds) ||
    claim.formTemplateVersionId !== context.formTemplateVersionId ||
    claim.snapshotId !== context.snapshotId ||
    claim.snapshotHash !== context.snapshotHash ||
    claim.integrationId !== context.integrationId ||
    JSON.stringify(claim.approvals ?? null) !== JSON.stringify(context.approvals ?? null)
  ) {
    throw contextInvalid();
  }
}

function assertTokenClaimsMatchContext(
  claims: JobTokenClaims,
  context: AuthenticatedJobContext,
): void {
  const expectedScope = context.jobType === "ai_extract" ? "ai.extract" : "ai.map";

  if (
    claims.sub !== context.jobId ||
    claims.tenant_id !== context.tenantId ||
    claims.customer_id !== context.customerId ||
    claims.application_id !== context.applicationId ||
    claims.job_type !== context.jobType ||
    claims.scope !== expectedScope ||
    claims.worker_pool !== "ai" ||
    claims.worker_pool !== context.workerPool ||
    claims.attempt !== context.attempt ||
    claims.authorization_version !== context.authorizationVersion ||
    claims.worker_id !== context.workerId ||
    claims.instance_id !== context.instanceId ||
    claims.lease_id !== context.leaseId
  ) {
    throw contextInvalid();
  }

  if (
    !optionalStringArraysEqual(claims.document_version_ids, context.documentVersionIds) ||
    claims.form_template_version_id !== context.formTemplateVersionId
  ) {
    throw contextInvalid();
  }
}

export function retryDelay(attempt: number, baseMs: number, maxMs: number): number {
  const exponent = Math.max(0, Math.min(attempt - 1, 20));

  return Math.min(maxMs, baseMs * 2 ** exponent);
}

export class AiWorkerLoop {
  constructor(private readonly deps: AiWorkerLoopDeps) {}

  async runOnce(): Promise<AiWorkerCycleSummary> {
    const summary: AiWorkerCycleSummary = {
      claimed: 0,
      completed: 0,
      retried: 0,
      failed: 0,
    };

    for (let index = 0; index < this.deps.config.maxJobsPerCycle; index += 1) {
      const claimed = await this.deps.queue.claim(this.deps.config.worker);

      if (claimed === null) {
        break;
      }

      summary.claimed += 1;
      this.deps.onActiveJobsChange?.(1);
      const lease = toLease(claimed.claim, this.deps.config.worker);

      try {
        const context = await this.loadAndVerify(claimed);
        const result = await this.processWithTimeout(context);
        const recorded = await this.updateQueue(() => this.deps.queue.complete(lease));

        if (recorded) {
          summary.completed += 1;
          this.deps.logger.info("ai.job.completed", {
            jobType: context.jobType,
            provider: result.provider,
            readyCount: result.readyCount,
            needsInputCount: result.needsInput.length,
          });
        }
      } catch (error) {
        const normalized = toAiWorkerError(error, "job_failed", true);
        const retryable = normalized.retryable && normalized.code !== "context_invalid";

        if (!retryable) {
          const recorded = await this.updateQueue(() =>
            this.deps.queue.fail(lease, normalized.code),
          );

          if (recorded) {
            summary.failed += 1;
            this.deps.logger.warn("ai.job.failed", { errorCode: normalized.code });
          }
        } else if (claimed.claim.attempt >= this.deps.config.maxAttempts) {
          const recorded = await this.updateQueue(() =>
            this.deps.queue.fail(lease, normalized.code),
          );

          if (recorded) {
            summary.failed += 1;
            this.deps.logger.warn("ai.job.failed", {
              attempt: claimed.claim.attempt,
              errorCode: normalized.code,
            });
          }
        } else {
          const delay = retryDelay(
            claimed.claim.attempt,
            this.deps.config.retryBaseMs,
            this.deps.config.retryMaxMs,
          );
          const recorded = await this.updateQueue(() =>
            this.deps.queue.retry(lease, normalized.code, delay),
          );

          if (recorded) {
            summary.retried += 1;
            this.deps.logger.warn("ai.job.retry", {
              attempt: claimed.claim.attempt,
              retryAfterMs: delay,
              errorCode: normalized.code,
            });
          }
        }
      } finally {
        this.deps.onActiveJobsChange?.(0);
      }
    }

    return summary;
  }

  private async loadAndVerify(claimed: AiClaimedJob): Promise<AuthenticatedJobContext> {
    const { claim, jobToken } = claimed;
    const worker = this.deps.config.worker;

    if (
      claim.workerId !== worker.workerId ||
      claim.instanceId !== worker.instanceId ||
      claim.workerPool !== "ai" ||
      !isAiJobType(claim.jobType) ||
      worker.pool !== "ai"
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

    return context;
  }

  private async processWithTimeout(
    context: AuthenticatedJobContext,
  ): Promise<AiWorkerProcessResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new AiWorkerError("job_timeout", "AI job execution timed out.", {
            retryable: true,
          }),
        );
      }, this.deps.config.jobTimeoutMs);
    });

    try {
      return await Promise.race([
        this.deps.processor.process(context, {
          workerId: this.deps.config.worker.workerId,
          signal: controller.signal,
          ...(this.deps.now === undefined ? {} : { now: this.deps.now }),
        }),
        timeoutPromise,
      ]);
    } catch (error) {
      throw toAiWorkerError(error, "job_failed", true);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  private async updateQueue(action: () => Promise<void>): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (error) {
      this.deps.logger.error("ai.job.queue_update_failed", {
        errorCode: safeErrorCode(error),
      });
      return false;
    }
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
