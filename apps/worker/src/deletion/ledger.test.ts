import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { asCustomerId, asDeletionRequestId } from "@formpilot/shared/domain-ids";
import { JsonlDeletionLedger } from "./ledger.js";

const customerId = asCustomerId("11111111-1111-4111-8111-111111111111");
const requestId = asDeletionRequestId("22222222-2222-4222-8222-222222222222");
const requestedAt = "2026-12-13T10:00:00.000Z";
const deadlineAt = "2026-12-20T10:00:00.000Z";

const tempRoots: string[] = [];

async function ledgerPath(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "formpilot-deletion-ledger-"));
  tempRoots.push(root);
  return join(root, "ledger.jsonl");
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("append-only deletion ledger", () => {
  it("records and reads a deletion outside the database", async () => {
    const ledger = new JsonlDeletionLedger(await ledgerPath());
    const entry = await ledger.record({ customerId, requestId, requestedAt, deadlineAt });

    expect(entry.state).toBe("recorded");
    expect(await ledger.get(customerId)).toMatchObject({ requestId, state: "recorded" });
    expect(await ledger.list()).toHaveLength(1);
  });

  it("survives a new process instance and keeps the purge state", async () => {
    const path = await ledgerPath();
    const first = new JsonlDeletionLedger(path);
    await first.record({ customerId, requestId, requestedAt, deadlineAt });
    await first.markPurged({
      customerId,
      requestId,
      purgedAt: "2026-12-14T10:00:00.000Z",
    });

    const second = new JsonlDeletionLedger(path);
    expect(await second.get(customerId)).toMatchObject({
      state: "purged",
      purgedAt: "2026-12-14T10:00:00.000Z",
    });
  });

  it("does not duplicate a repeated record", async () => {
    const ledger = new JsonlDeletionLedger(await ledgerPath());
    await ledger.record({ customerId, requestId, requestedAt, deadlineAt });

    const duplicate = await ledger.record({
      customerId,
      requestId: asDeletionRequestId("33333333-3333-4333-8333-333333333333"),
      requestedAt,
      deadlineAt,
    });

    expect(duplicate.requestId).toBe(requestId);
    expect(await ledger.list()).toHaveLength(1);
  });

  it("rejects a corrupted ledger instead of silently ignoring it", async () => {
    const path = await ledgerPath();
    await writeFile(path, "{not-json}\n", "utf8");
    const ledger = new JsonlDeletionLedger(path);

    await expect(ledger.list()).rejects.toThrow(/not valid JSON/);
  });

  it("rejects purging an unknown entry", async () => {
    const ledger = new JsonlDeletionLedger(await ledgerPath());

    await expect(
      ledger.markPurged({ customerId, requestId, purgedAt: "2026-12-14T10:00:00.000Z" }),
    ).rejects.toThrow(/not found/);
  });
});
