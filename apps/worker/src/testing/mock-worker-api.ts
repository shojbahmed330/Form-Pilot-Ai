import type { JobClaim, Lease, WorkerIdentity } from "@formpilot/shared/jobs";
import type { WorkerApiClient } from "../runtime/worker-api.js";

// Test-only mock API boundary. It never performs real state changes and must
// not be used as a production worker API client.
export type MockWorkerApiClientOptions = {
  claim?: (worker: WorkerIdentity) => Promise<JobClaim | null>;
  heartbeat?: (lease: Lease) => Promise<Lease>;
  complete?: (lease: Lease) => Promise<void>;
  fail?: (lease: Lease, reason: string) => Promise<void>;
  cancel?: (lease: Lease) => Promise<void>;
};

export function createMockWorkerApiClient(
  options: MockWorkerApiClientOptions = {},
): WorkerApiClient {
  return {
    claim: options.claim ?? (async () => null),
    heartbeat: options.heartbeat ?? (async (lease) => lease),
    complete: options.complete ?? (async () => undefined),
    fail: options.fail ?? (async () => undefined),
    cancel: options.cancel ?? (async () => undefined),
  };
}
