import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "worker";
}

export async function createWorkerTempRoot(baseDir: string, workerId: string): Promise<string> {
  return mkdtemp(join(baseDir, `worker-${safeSegment(workerId)}-`));
}

export async function createJobTempDir(rootDir: string, jobId: string): Promise<string> {
  return mkdtemp(join(rootDir, `job-${safeSegment(jobId)}-`));
}

export async function cleanupJobTempDir(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

export async function cleanupWorkerTempRoot(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}
