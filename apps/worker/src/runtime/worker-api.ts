import type { JobClaim, Lease, WorkerIdentity } from "@formpilot/shared/jobs";

export type WorkerApiClient = {
  claim(worker: WorkerIdentity): Promise<JobClaim | null>;
  heartbeat(lease: Lease): Promise<Lease>;
  complete(lease: Lease): Promise<void>;
  fail(lease: Lease, reason: string): Promise<void>;
  cancel(lease: Lease): Promise<void>;
};
