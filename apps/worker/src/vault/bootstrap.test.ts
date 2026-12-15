import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScanCommandRunner } from "./clamav-scanner.js";
import { createVaultScanProcessor } from "./bootstrap.js";
import type { VaultScanJob } from "./scan-worker.js";

const supabaseUrl = "http://127.0.0.1:54321";
const serviceRoleKey = "service-role-key-that-is-long-enough";

const job: VaultScanJob = {
  jobId: "job-1",
  documentVersionId: "11111111-1111-4111-8111-111111111111",
  customerId: "22222222-2222-4222-8222-222222222222",
  tenantId: "33333333-3333-4333-8333-333333333333",
  sourceBucket: "customer-document-quarantine",
  sourcePath: "22222222-2222-4222-8222-222222222222/passport.pdf",
  targetBucket: "customer-document-vault",
  targetPath: "22222222-2222-4222-8222-222222222222/clean/passport-v1.pdf",
};

let tempRoot: string;

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), "formpilot-vault-bootstrap-"));
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

function response(body: unknown, status = 200): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createFetch(scanStatus: "clean" | "malicious" | "error") {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);

    if (url.includes("/storage/v1/object/customer-document-quarantine/")) {
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }

    if (url.endsWith("/storage/v1/object/move")) {
      return response({});
    }

    if (url.endsWith("/rest/v1/rpc/document_scan_mark_clean")) {
      return response({ scan_status: "clean" });
    }

    if (url.endsWith("/rest/v1/rpc/document_scan_mark_blocked")) {
      return response({ scan_status: "malicious" });
    }

    if (url.endsWith("/rest/v1/rpc/document_scan_mark_error")) {
      return response({ scan_status: "error" });
    }

    throw new Error(`Unexpected request for ${scanStatus}`);
  });
}

function runner(exitCode: number): ScanCommandRunner {
  return async () => ({ exitCode, timedOut: false });
}

describe("createVaultScanProcessor", () => {
  it("composes download, clean scan, promotion, and clean-state persistence", async () => {
    const fetchImpl = createFetch("clean");
    const process = createVaultScanProcessor({
      supabaseUrl,
      serviceRoleKey,
      tempRoot,
      fetchImpl,
      scanRunner: runner(0),
      now: () => new Date("2026-12-15T10:00:00.000Z"),
    });

    await expect(process(job)).resolves.toEqual({ status: "clean", promoted: true });

    const urls = fetchImpl.mock.calls.map((call) => String(call[0]));
    expect(urls).toEqual([
      `${supabaseUrl}/storage/v1/object/customer-document-quarantine/${job.sourcePath}`,
      `${supabaseUrl}/storage/v1/object/move`,
      `${supabaseUrl}/rest/v1/rpc/document_scan_mark_clean`,
    ]);
    await expect(readdir(tempRoot)).resolves.toEqual([]);
  });

  it("never promotes a malicious file and records blocked state", async () => {
    const fetchImpl = createFetch("malicious");
    const process = createVaultScanProcessor({
      supabaseUrl,
      serviceRoleKey,
      tempRoot,
      fetchImpl,
      scanRunner: runner(1),
    });

    await expect(process(job)).resolves.toEqual({ status: "malicious", promoted: false });

    const urls = fetchImpl.mock.calls.map((call) => String(call[0]));
    expect(urls).toEqual([
      `${supabaseUrl}/storage/v1/object/customer-document-quarantine/${job.sourcePath}`,
      `${supabaseUrl}/rest/v1/rpc/document_scan_mark_blocked`,
    ]);
    await expect(readdir(tempRoot)).resolves.toEqual([]);
  });

  it("records an error and never promotes when ClamAV fails", async () => {
    const fetchImpl = createFetch("error");
    const process = createVaultScanProcessor({
      supabaseUrl,
      serviceRoleKey,
      tempRoot,
      fetchImpl,
      scanRunner: runner(2),
    });

    await expect(process(job)).resolves.toEqual({ status: "error", promoted: false });

    const urls = fetchImpl.mock.calls.map((call) => String(call[0]));
    expect(urls).toEqual([
      `${supabaseUrl}/storage/v1/object/customer-document-quarantine/${job.sourcePath}`,
      `${supabaseUrl}/rest/v1/rpc/document_scan_mark_error`,
    ]);
    await expect(readdir(tempRoot)).resolves.toEqual([]);
  });
});
