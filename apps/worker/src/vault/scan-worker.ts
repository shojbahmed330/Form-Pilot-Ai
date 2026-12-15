import type { DocumentScanner, VaultScanResult, VaultScanStatus } from "./clamav-scanner.js";

export type VaultScanJob = {
  jobId: string;
  documentVersionId: string;
  customerId: string;
  tenantId: string;
  sourceBucket: string;
  sourcePath: string;
  targetBucket: string;
  targetPath: string;
};

export type VaultScanStorage = {
  downloadToTemp(input: { bucket: string; path: string }): Promise<{ tempFilePath: string }>;
  promote(input: {
    sourceBucket: string;
    sourcePath: string;
    targetBucket: string;
    targetPath: string;
  }): Promise<void>;
  cleanup(tempFilePath: string): Promise<void>;
};

export type VaultScanStore = {
  markClean(input: {
    jobId: string;
    documentVersionId: string;
    cleanBucket: string;
    cleanPath: string;
    engine: string;
    checkedAt: string;
  }): Promise<void>;
  markBlocked(input: {
    jobId: string;
    documentVersionId: string;
    status: "suspicious" | "malicious";
    engine: string;
    checkedAt: string;
  }): Promise<void>;
  markError(input: {
    jobId: string;
    documentVersionId: string;
    engine: string;
    checkedAt: string;
  }): Promise<void>;
};

export type VaultScanProcessorDeps = {
  scanner: DocumentScanner;
  storage: VaultScanStorage;
  store: VaultScanStore;
  now?: () => Date;
  timeoutMs?: number;
};

export type VaultScanJobResult = {
  status: VaultScanStatus;
  promoted: boolean;
};

async function cleanupTemp(storage: VaultScanStorage, tempFilePath: string): Promise<void> {
  try {
    await storage.cleanup(tempFilePath);
  } catch {
    // Temp cleanup is best effort; never include file paths in logs/errors.
  }
}

/**
 * Fail-closed vault scan job processor. Only a clean ClamAV result promotes a
 * document from quarantine to the clean vault bucket and marks metadata clean.
 * Every other outcome records blocked/error state without promotion.
 */
export async function processVaultScanJob(
  job: VaultScanJob,
  deps: VaultScanProcessorDeps,
): Promise<VaultScanJobResult> {
  const fallbackCheckedAt = (deps.now?.() ?? new Date()).toISOString();
  let tempFilePath: string | undefined;
  let scanResult: VaultScanResult | null = null;

  try {
    const download = await deps.storage.downloadToTemp({
      bucket: job.sourceBucket,
      path: job.sourcePath,
    });
    tempFilePath = download.tempFilePath;
    scanResult = await deps.scanner.scan({
      filePath: tempFilePath,
      timeoutMs: deps.timeoutMs ?? 60_000,
    });
  } catch {
    await deps.store.markError({
      jobId: job.jobId,
      documentVersionId: job.documentVersionId,
      engine: deps.scanner.engine,
      checkedAt: fallbackCheckedAt,
    });
    return { status: "error", promoted: false };
  } finally {
    if (tempFilePath !== undefined) {
      await cleanupTemp(deps.storage, tempFilePath);
    }
  }

  if (scanResult.status === "clean") {
    try {
      await deps.storage.promote({
        sourceBucket: job.sourceBucket,
        sourcePath: job.sourcePath,
        targetBucket: job.targetBucket,
        targetPath: job.targetPath,
      });
      await deps.store.markClean({
        jobId: job.jobId,
        documentVersionId: job.documentVersionId,
        cleanBucket: job.targetBucket,
        cleanPath: job.targetPath,
        engine: scanResult.engine,
        checkedAt: scanResult.checkedAt,
      });
      return { status: "clean", promoted: true };
    } catch {
      await deps.store.markError({
        jobId: job.jobId,
        documentVersionId: job.documentVersionId,
        engine: scanResult.engine,
        checkedAt: scanResult.checkedAt,
      });
      return { status: "error", promoted: false };
    }
  }

  if (scanResult.status === "suspicious" || scanResult.status === "malicious") {
    await deps.store.markBlocked({
      jobId: job.jobId,
      documentVersionId: job.documentVersionId,
      status: scanResult.status,
      engine: scanResult.engine,
      checkedAt: scanResult.checkedAt,
    });
    return { status: scanResult.status, promoted: false };
  }

  await deps.store.markError({
    jobId: job.jobId,
    documentVersionId: job.documentVersionId,
    engine: scanResult.engine,
    checkedAt: scanResult.checkedAt,
  });
  return { status: "error", promoted: false };
}
