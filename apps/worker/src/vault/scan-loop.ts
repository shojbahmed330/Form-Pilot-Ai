import type { VaultScanCompletion, VaultScanQueue } from "./scan-job-queue.js";
import type { VaultScanJob, VaultScanJobResult } from "./scan-worker.js";

export type VaultScanLoopConfig = {
  workerId: string;
  maxJobsPerCycle: number;
  retryBaseMs: number;
  retryMaxMs: number;
};

export type VaultScanLoopLogger = {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

export type VaultScanLoopDeps = {
  config: VaultScanLoopConfig;
  queue: VaultScanQueue;
  process: (job: VaultScanJob) => Promise<VaultScanJobResult>;
  logger: VaultScanLoopLogger;
  onActiveJobsChange?: (activeJobs: number) => void;
};

export type VaultScanCycleSummary = {
  claimed: number;
  completed: number;
  retried: number;
  failed: number;
};

/**
 * One scan cycle claims and processes a bounded batch. Terminal scanner states
 * (clean/suspicious/malicious) complete the job; a scanner/storage error is
 * retried with exponential backoff until the queue reports attempts exhausted.
 */
export class VaultScanLoop {
  constructor(private readonly deps: VaultScanLoopDeps) {}

  async runOnce(): Promise<VaultScanCycleSummary> {
    const summary: VaultScanCycleSummary = {
      claimed: 0,
      completed: 0,
      retried: 0,
      failed: 0,
    };

    for (let index = 0; index < this.deps.config.maxJobsPerCycle; index += 1) {
      const claim = await this.deps.queue.claim(this.deps.config.workerId);

      if (claim === null) {
        break;
      }

      summary.claimed += 1;
      this.deps.onActiveJobsChange?.(1);

      try {
        const result = await this.deps.process({
          jobId: claim.jobId,
          documentVersionId: claim.documentVersionId,
          customerId: claim.customerId,
          sourceBucket: claim.sourceBucket,
          sourcePath: claim.sourcePath,
          targetBucket: claim.targetBucket,
          targetPath: claim.targetPath,
        });

        if (result.status === "clean") {
          const recorded = await this.complete({
            jobId: claim.jobId,
            workerId: this.deps.config.workerId,
            outcome: "completed",
          });

          if (recorded) {
            summary.completed += 1;
            this.deps.logger.info("vault.scan.completed", { status: result.status });
          }
        } else if (result.status === "suspicious" || result.status === "malicious") {
          const recorded = await this.complete({
            jobId: claim.jobId,
            workerId: this.deps.config.workerId,
            outcome: "completed",
          });

          if (recorded) {
            summary.completed += 1;
            this.deps.logger.warn("vault.scan.blocked", { status: result.status });
          }
        } else {
          const outcome = await this.retryOrFail(claim, "scan_error");

          if (outcome === "retry") {
            summary.retried += 1;
          } else if (outcome === "failed") {
            summary.failed += 1;
          }
        }
      } catch {
        const outcome = await this.retryOrFail(claim, "scan_processor_error");

        if (outcome === "retry") {
          summary.retried += 1;
        } else if (outcome === "failed") {
          summary.failed += 1;
        }
      } finally {
        this.deps.onActiveJobsChange?.(0);
      }
    }

    return summary;
  }

  private async retryOrFail(
    claim: { jobId: string; attempt: number; maxAttempts: number },
    failureCode: string,
  ): Promise<"retry" | "failed" | "unknown"> {
    if (claim.attempt >= claim.maxAttempts) {
      const recorded = await this.complete({
        jobId: claim.jobId,
        workerId: this.deps.config.workerId,
        outcome: "failed",
        errorCode: "scan_attempts_exhausted",
      });

      if (recorded) {
        this.deps.logger.warn("vault.scan.failed", {
          attempt: claim.attempt,
          errorCode: "scan_attempts_exhausted",
        });
        return "failed";
      }

      return "unknown";
    }

    const retryAfterMs = retryDelay(
      claim.attempt,
      this.deps.config.retryBaseMs,
      this.deps.config.retryMaxMs,
    );
    const recorded = await this.complete({
      jobId: claim.jobId,
      workerId: this.deps.config.workerId,
      outcome: "retry",
      retryAfterMs,
      errorCode: failureCode,
    });

    if (recorded) {
      this.deps.logger.warn("vault.scan.retry", {
        attempt: claim.attempt,
        retryAfterMs,
        errorCode: failureCode,
      });
      return "retry";
    }

    return "unknown";
  }

  private async complete(input: VaultScanCompletion): Promise<boolean> {
    try {
      await this.deps.queue.complete(input);
      return true;
    } catch (error) {
      this.deps.logger.error("vault.scan.complete_failed", {
        errorCode: errorCode(error, "scan_complete_failed"),
      });
      return false;
    }
  }
}

export function retryDelay(attempt: number, baseMs: number, maxMs: number): number {
  const exponent = Math.max(0, Math.min(attempt - 1, 20));
  return Math.min(maxMs, baseMs * 2 ** exponent);
}

function errorCode(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const code = error.message
      .toLowerCase()
      .replace(/[^a-z0-9._:-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 120);

    if (code.length > 0) {
      return code;
    }
  }

  return fallback;
}
