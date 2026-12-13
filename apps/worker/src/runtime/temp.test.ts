import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupJobTempDir, createJobTempDir, createWorkerTempRoot } from "./temp";

let roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

describe("worker temporary files", () => {
  it("creates and cleans a job-scoped directory", async () => {
    const base = await mkdtemp(join(tmpdir(), "formpilot-worker-test-"));
    roots.push(base);
    const root = await createWorkerTempRoot(base, "worker-ai-1");
    roots.push(root);
    const jobDir = await createJobTempDir(root, "job-1");

    expect((await readdir(root)).length).toBe(1);
    await cleanupJobTempDir(jobDir);
    expect((await readdir(root)).length).toBe(0);
  });

  it("sanitizes worker and job names", async () => {
    const base = await mkdtemp(join(tmpdir(), "formpilot-worker-test-"));
    roots.push(base);
    const root = await createWorkerTempRoot(base, "worker/ai 1");
    roots.push(root);
    const jobDir = await createJobTempDir(root, "job/../1");

    expect(jobDir).not.toContain("..");
    await cleanupJobTempDir(jobDir);
  });
});
