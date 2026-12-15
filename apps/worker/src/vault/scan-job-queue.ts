export const VAULT_SCAN_JOB_STATES = ["queued", "completed", "failed"] as const;
export type VaultScanJobState = (typeof VAULT_SCAN_JOB_STATES)[number];

export type VaultScanClaim = {
  jobId: string;
  documentVersionId: string;
  customerId: string;
  attempt: number;
  maxAttempts: number;
  sourceBucket: string;
  sourcePath: string;
  targetBucket: string;
  targetPath: string;
};

export type VaultScanCompletion = {
  jobId: string;
  workerId: string;
  outcome: "completed" | "retry" | "failed";
  retryAfterMs?: number;
  errorCode?: string;
};

export type VaultScanCompletionResult = {
  state: VaultScanJobState;
  attempt: number;
};

export type VaultScanQueue = {
  claim(workerId: string): Promise<VaultScanClaim | null>;
  complete(input: VaultScanCompletion): Promise<VaultScanCompletionResult>;
};
