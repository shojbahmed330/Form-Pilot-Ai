import { describe, expect, it } from "vitest";
import {
  processVaultScanJob,
  type VaultScanJob,
  type VaultScanProcessorDeps,
} from "./scan-worker.js";

const job: VaultScanJob = {
  jobId: "job-1",
  documentVersionId: "version-1",
  customerId: "customer-1",
  tenantId: "tenant-1",
  sourceBucket: "customer-document-quarantine",
  sourcePath: "customer-1/doc.pdf",
  targetBucket: "customer-document-vault",
  targetPath: "customer-1/clean/doc.pdf",
};

function createDeps(overrides: Partial<VaultScanProcessorDeps> = {}) {
  const calls = {
    download: [] as unknown[],
    promote: [] as unknown[],
    cleanup: [] as string[],
    markClean: [] as unknown[],
    markBlocked: [] as unknown[],
    markError: [] as unknown[],
  };

  const deps: VaultScanProcessorDeps = {
    now: () => new Date("2026-12-15T10:00:00.000Z"),
    scanner: {
      engine: "clamav",
      scan: async () => ({
        status: "clean",
        engine: "clamav",
        checkedAt: "2026-12-15T10:00:01.000Z",
      }),
    },
    storage: {
      downloadToTemp: async (input) => {
        calls.download.push(input);
        return { tempFilePath: "/tmp/scan-1.pdf" };
      },
      promote: async (input) => {
        calls.promote.push(input);
      },
      cleanup: async (path) => {
        calls.cleanup.push(path);
      },
    },
    store: {
      markClean: async (input) => {
        calls.markClean.push(input);
      },
      markBlocked: async (input) => {
        calls.markBlocked.push(input);
      },
      markError: async (input) => {
        calls.markError.push(input);
      },
    },
    ...overrides,
  };

  return { deps, calls };
}

describe("vault scan worker", () => {
  it("promotes and marks clean only after a clean scan", async () => {
    const { deps, calls } = createDeps();

    const result = await processVaultScanJob(job, deps);

    expect(result).toEqual({ status: "clean", promoted: true });
    expect(calls.download).toEqual([{ bucket: job.sourceBucket, path: job.sourcePath }]);
    expect(calls.promote).toEqual([
      {
        sourceBucket: job.sourceBucket,
        sourcePath: job.sourcePath,
        targetBucket: job.targetBucket,
        targetPath: job.targetPath,
      },
    ]);
    expect(calls.markClean).toHaveLength(1);
    expect(calls.markBlocked).toHaveLength(0);
    expect(calls.markError).toHaveLength(0);
    expect(calls.cleanup).toEqual(["/tmp/scan-1.pdf"]);
  });

  it("never promotes malicious files and records blocked status", async () => {
    const { deps, calls } = createDeps();
    deps.scanner = {
      engine: "clamav",
      scan: async () => ({
        status: "malicious",
        engine: "clamav",
        checkedAt: "2026-12-15T10:00:01.000Z",
      }),
    };

    const result = await processVaultScanJob(job, deps);

    expect(result).toEqual({ status: "malicious", promoted: false });
    expect(calls.promote).toHaveLength(0);
    expect(calls.markClean).toHaveLength(0);
    expect(calls.markBlocked).toHaveLength(1);
    expect(calls.markError).toHaveLength(0);
    expect(calls.cleanup).toEqual(["/tmp/scan-1.pdf"]);
  });

  it("fails closed when download or scan throws and never promotes", async () => {
    const { deps, calls } = createDeps({
      storage: {
        downloadToTemp: async () => {
          throw new Error("download failed");
        },
        promote: async () => {
          throw new Error("should not promote");
        },
        cleanup: async () => {},
      },
    });

    const result = await processVaultScanJob(job, deps);

    expect(result).toEqual({ status: "error", promoted: false });
    expect(calls.promote).toHaveLength(0);
    expect(calls.markClean).toHaveLength(0);
    expect(calls.markBlocked).toHaveLength(0);
    expect(calls.markError).toHaveLength(1);
  });

  it("fails closed when promotion fails and does not mark clean", async () => {
    const calls = { cleanup: [] as string[] };
    const { deps, calls: tracked } = createDeps();
    deps.storage = {
      downloadToTemp: async () => ({ tempFilePath: "/tmp/scan-1.pdf" }),
      promote: async () => {
        throw new Error("storage failure");
      },
      cleanup: async (path) => {
        calls.cleanup.push(path);
        tracked.cleanup.push(path);
      },
    };

    const result = await processVaultScanJob(job, deps);

    expect(result).toEqual({ status: "error", promoted: false });
    expect(tracked.markClean).toHaveLength(0);
    expect(tracked.markError).toHaveLength(1);
    expect(calls.cleanup).toEqual(["/tmp/scan-1.pdf"]);
  });
});
