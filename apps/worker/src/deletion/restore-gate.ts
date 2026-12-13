import type { RestoreReplayResult } from "./restore-protection.js";
import type { DeletionAlertSink, DeletionClock } from "./types.js";

export type RestoreGateState = "pending" | "ready" | "blocked";

export type RestoreGateDependencies = {
  replay: () => Promise<RestoreReplayResult>;
  alerts: DeletionAlertSink;
  clock: DeletionClock;
};

/**
 * Startup gate for post-restore deletion replay. Readiness stays blocked until
 * replay succeeds. A failed OR interrupted replay never re-enables access.
 */
export class RestoreGate {
  private state: RestoreGateState = "pending";
  private lastResult: RestoreReplayResult | undefined;
  private lastErrorCode: string | undefined;

  constructor(private readonly deps: RestoreGateDependencies) {}

  getState(): RestoreGateState {
    return this.state;
  }

  isReady(): boolean {
    return this.state === "ready";
  }

  getLastResult(): RestoreReplayResult | undefined {
    return this.lastResult;
  }

  getLastErrorCode(): string | undefined {
    return this.lastErrorCode;
  }

  async runOnce(): Promise<RestoreReplayResult> {
    try {
      const result = await this.deps.replay();
      this.lastResult = result;

      if (result.failed.length > 0) {
        this.state = "blocked";
        this.lastErrorCode = "restore_replay_partial_failure";
        await this.raiseBlocked("restore_replay_partial_failure");
        return result;
      }

      this.state = "ready";
      this.lastErrorCode = undefined;
      return result;
    } catch (error) {
      this.state = "blocked";
      this.lastErrorCode = errorCodeFromUnknown(error);
      await this.raiseBlocked(this.lastErrorCode);
      throw error;
    }
  }

  private async raiseBlocked(detailCode: string): Promise<void> {
    await this.deps.alerts.raise({
      code: "restore.gate_blocked",
      severity: "critical",
      message:
        "Restore deletion replay did not complete; application readiness and customer access remain blocked.",
      occurredAt: this.deps.clock.now().toISOString(),
      detailCode,
    });
  }
}

function errorCodeFromUnknown(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
      .toLowerCase()
      .replace(/[^a-z0-9._:-]+/g, "_")
      .slice(0, 120);
  }

  return "unknown_error";
}
