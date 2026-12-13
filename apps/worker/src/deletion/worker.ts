import type { DeletionRunnerDependencies, DeletionRunOutcome } from "./types.js";
import { runNextDeletionJob } from "./runner.js";

/**
 * Drain currently eligible deletion jobs. This is called by the worker runtime
 * or by a scheduled tick. An idle or lost-lease result ends the cycle; new work
 * is picked up on the next tick.
 */
export async function runDeletionCycle(
  deps: DeletionRunnerDependencies,
  maxJobs = 10,
): Promise<DeletionRunOutcome[]> {
  if (!Number.isInteger(maxJobs) || maxJobs < 1) {
    throw new Error("maxJobs must be a positive integer.");
  }

  const outcomes: DeletionRunOutcome[] = [];

  for (let index = 0; index < maxJobs; index += 1) {
    const outcome = await runNextDeletionJob(deps);
    outcomes.push(outcome);

    if (outcome.status === "idle" || outcome.status === "lease_lost") {
      break;
    }
  }

  return outcomes;
}

export type DeletionWorker = {
  runOnce(): Promise<DeletionRunOutcome[]>;
  start(): void;
  stop(): Promise<void>;
};

/**
 * Scheduled deletion worker loop. It is intentionally not wired into the
 * Gate 3 health-only entrypoints: enabling it requires approved runtime
 * configuration and a real durable store adapter.
 */
export function createDeletionWorker(
  deps: DeletionRunnerDependencies,
  options: { intervalMs?: number; maxJobsPerCycle?: number } = {},
): DeletionWorker {
  const intervalMs = options.intervalMs ?? 5_000;
  const maxJobsPerCycle = options.maxJobsPerCycle ?? 10;

  if (!Number.isInteger(intervalMs) || intervalMs < 1) {
    throw new Error("Deletion worker interval must be a positive integer.");
  }

  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let stopped = false;

  async function tick(): Promise<void> {
    if (running || stopped) {
      return;
    }

    running = true;

    try {
      await runDeletionCycle(deps, maxJobsPerCycle);
    } catch {
      await deps.alerts.raise({
        code: "deletion.worker_cycle_failed",
        severity: "critical",
        message: "Customer deletion worker cycle failed.",
        occurredAt: deps.clock.now().toISOString(),
        detailCode: "worker_cycle_failed",
      });
    } finally {
      running = false;
    }
  }

  return {
    runOnce: () => runDeletionCycle(deps, maxJobsPerCycle),
    start: () => {
      if (timer !== undefined || stopped) {
        return;
      }

      timer = setInterval(() => {
        void tick();
      }, intervalMs);
      timer.unref?.();
      void tick();
    },
    stop: async () => {
      stopped = true;

      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }

      while (running) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
  };
}
