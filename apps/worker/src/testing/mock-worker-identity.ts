import type { WorkerIdentity } from "@formpilot/shared/jobs";
import type { WorkerIdentityResolver } from "../runtime/worker-identity.js";

// Test-only mock identity resolver. Production runtime must use an
// authenticated identity resolver supplied by the API boundary.
export function createMockWorkerIdentityResolver(identity: WorkerIdentity): WorkerIdentityResolver {
  return {
    async resolve() {
      return identity;
    },
  };
}
