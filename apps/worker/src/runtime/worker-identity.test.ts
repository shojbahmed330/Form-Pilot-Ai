import { describe, expect, it } from "vitest";
import { createMockWorkerIdentityResolver } from "../testing/mock-worker-identity";
import { createWorkerIdentity } from "./worker-identity";

describe("worker identity", () => {
  it("creates a worker identity from configuration", () => {
    expect(
      createWorkerIdentity({
        workerId: "worker-ai-1",
        pool: "ai",
        instanceId: "instance-1",
      }),
    ).toEqual({
      workerId: "worker-ai-1",
      pool: "ai",
      instanceId: "instance-1",
      version: "0.1.0",
    });
  });

  it("resolves a mock identity", async () => {
    const identity = {
      workerId: "worker-ai-1",
      pool: "ai" as const,
      instanceId: "instance-1",
      version: "0.1.0",
    };
    const resolver = createMockWorkerIdentityResolver(identity);

    await expect(resolver.resolve()).resolves.toEqual(identity);
  });
});
