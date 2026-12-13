import type { CustomerDeletionRequest } from "@formpilot/shared/customer-deletion";
import { isDeletionOverdue } from "@formpilot/shared/customer-deletion";
import type { DeletionAlertSink, DeletionClock, DeletionStore } from "./types.js";

export type DeadlineMonitorDependencies = {
  store: DeletionStore;
  alerts: DeletionAlertSink;
  clock: DeletionClock;
  staleAfterMs?: number;
  backupWarningWindowMs?: number;
};

export type DeadlineMonitorResult = {
  inspected: number;
  alertsRaised: number;
};

/**
 * Operational monitor for overdue, stalled, and attention-required deletions.
 * Alerts are deduplicated per request and alert code for this process.
 */
export class DeletionDeadlineMonitor {
  private readonly notified = new Set<string>();

  constructor(private readonly deps: DeadlineMonitorDependencies) {}

  async run(): Promise<DeadlineMonitorResult> {
    const now = this.deps.clock.now();
    const requests = await this.deps.store.listActiveRequests();
    let alertsRaised = 0;

    for (const request of requests) {
      if (request.state === "completed" || request.state === "failed") {
        continue;
      }

      if (isDeletionOverdue(request.deadlineAt, now)) {
        if (request.deadlineBreachedAt === undefined) {
          await this.deps.store.markDeadlineBreached(request.requestId, now.toISOString());
        }

        alertsRaised += await this.raiseOnce(
          `${request.requestId}:deadline`,
          request,
          "deletion.deadline_breached",
          "critical",
          "Customer deletion exceeded the seven-calendar-day deadline.",
          "deadline_breached",
          now,
        );
        continue;
      }

      if (request.state === "requires_attention") {
        alertsRaised += await this.raiseOnce(
          `${request.requestId}:attention`,
          request,
          "deletion.requires_attention",
          "critical",
          "Customer deletion requires manual attention.",
          request.failureCode ?? "requires_attention",
          now,
        );
        continue;
      }

      if (request.state === "backup_expiration_pending") {
        const warningWindow = this.deps.backupWarningWindowMs ?? 24 * 60 * 60 * 1000;

        if (Date.parse(request.deadlineAt) - now.getTime() <= warningWindow) {
          alertsRaised += await this.raiseOnce(
            `${request.requestId}:backup-deadline`,
            request,
            "deletion.backup_deadline_approaching",
            "warning",
            "Managed backup expiry is approaching the deletion deadline.",
            "backup_expiration_pending",
            now,
          );
        }
      }

      const job = await this.deps.store.getJob(request.requestId);

      if (job === undefined) {
        continue;
      }

      const staleAfter = this.deps.staleAfterMs ?? 60 * 60 * 1000;

      if (
        job.nextAttemptAt !== undefined &&
        Date.parse(job.nextAttemptAt) + staleAfter < now.getTime() &&
        job.leaseExpiresAt === undefined
      ) {
        alertsRaised += await this.raiseOnce(
          `${request.requestId}:stalled`,
          request,
          "deletion.job_stalled",
          "warning",
          "Customer deletion job has not run within its expected retry window.",
          "job_stalled",
          now,
        );
      }
    }

    return { inspected: requests.length, alertsRaised };
  }

  private async raiseOnce(
    key: string,
    request: CustomerDeletionRequest,
    code: string,
    severity: "warning" | "critical",
    message: string,
    detailCode: string,
    now: Date,
  ): Promise<number> {
    if (this.notified.has(key)) {
      return 0;
    }

    this.notified.add(key);
    await this.deps.alerts.raise({
      code,
      severity,
      message,
      occurredAt: now.toISOString(),
      requestId: request.requestId,
      detailCode,
    });

    return 1;
  }
}

export async function monitorDeletionDeadlines(
  deps: DeadlineMonitorDependencies,
): Promise<DeadlineMonitorResult> {
  return new DeletionDeadlineMonitor(deps).run();
}
