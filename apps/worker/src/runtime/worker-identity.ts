import type { WorkerIdentity } from "@formpilot/shared/jobs";
import type { WorkerEnvironment } from "../config/env.js";

export type WorkerIdentityResolver = {
  resolve(): Promise<WorkerIdentity>;
};

export function createWorkerIdentity(
  env: Pick<WorkerEnvironment, "workerId" | "pool" | "instanceId">,
): WorkerIdentity {
  return {
    workerId: env.workerId,
    pool: env.pool,
    instanceId: env.instanceId,
    version: "0.1.0",
  };
}
