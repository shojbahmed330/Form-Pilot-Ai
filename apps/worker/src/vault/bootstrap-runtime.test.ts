import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVaultScanRuntime } from "./bootstrap.js";

const serviceRoleKey = "service-role-key-that-is-long-enough";

let tempRoot: string;

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), "formpilot-vault-service-"));
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

function config(overrides: Record<string, unknown> = {}) {
  return {
    supabaseUrl: "http://127.0.0.1:54321",
    supabaseServiceRoleKey: serviceRoleKey,
    workerId: "vault-worker-test",
    tempRoot,
    healthHost: "127.0.0.1",
    healthPort: 0,
    intervalMs: 60_000,
    maxJobsPerCycle: 2,
    leaseMs: 60_000,
    clamavBinary: "clamscan",
    scanTimeoutMs: 5_000,
    retryBaseMs: 1_000,
    retryMaxMs: 60_000,
    logLevel: "error" as const,
    ...overrides,
  };
}

describe("createVaultScanRuntime", () => {
  it("starts ready and performs an empty scan cycle through the RPC queue", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response("null", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const runtime = createVaultScanRuntime(config(), { fetchImpl });

    await runtime.start();

    try {
      await expect(runtime.runOnce()).resolves.toEqual({
        claimed: 0,
        completed: 0,
        retried: 0,
        failed: 0,
      });
      expect(fetchImpl).toHaveBeenCalledWith(
        "http://127.0.0.1:54321/rest/v1/rpc/document_scan_claim_job",
        expect.objectContaining({ method: "POST" }),
      );
    } finally {
      await runtime.stop();
    }
  });

  it("fails closed when the service-role key is invalid", () => {
    expect(() => createVaultScanRuntime(config({ supabaseServiceRoleKey: "short" }))).toThrow(
      /service-role/i,
    );
  });
});
