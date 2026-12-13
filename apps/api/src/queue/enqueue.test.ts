import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createJobEnqueuer } from "./enqueue";
import { InMemoryQueueProducer } from "../testing/in-memory-queue-producer";

function listFiles(directory: URL, prefix = ""): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relative = `${prefix}${entry.name}`;

    if (entry.isDirectory()) {
      return listFiles(new URL(`${entry.name}/`, directory), `${relative}/`);
    }

    return [relative];
  });
}

const tenantA = "22222222-2222-4222-8222-222222222222";
const tenantB = "99999999-9999-4999-8999-999999999999";
const payloadRef = "55555555-5555-4555-8555-555555555555";
const otherPayloadRef = "66666666-6666-4666-8666-666666666666";

function makeEnqueuer() {
  let nextId = 0;
  const producer = new InMemoryQueueProducer({ idFactory: () => `job-${++nextId}` });

  return {
    producer,
    enqueuer: createJobEnqueuer(producer),
  };
}

function validRequest(overrides: Record<string, unknown> = {}) {
  return {
    jobType: "ai_extract" as const,
    tenantId: tenantA,
    payloadRef,
    idempotencyKey: "idem-1",
    ...overrides,
  };
}

describe("queue producer contract", () => {
  it("enqueues a valid job", async () => {
    const { producer, enqueuer } = makeEnqueuer();
    const job = await enqueuer.enqueueJob(validRequest());

    expect(job).toMatchObject({
      jobId: "job-1",
      jobType: "ai_extract",
      tenantId: tenantA,
      payloadRef,
      idempotencyKey: "idem-1",
      state: "queued",
      created: true,
    });
    expect(producer.getJob(job.jobId)).toMatchObject({ state: "queued" });
  });

  it("rejects an unknown job type", async () => {
    const { enqueuer } = makeEnqueuer();

    await expect(
      enqueuer.enqueueJob(validRequest({ jobType: "delete_everything" })),
    ).rejects.toMatchObject({ code: "invalid_job_type" });
  });

  it.each([
    ["jobType", undefined],
    ["tenantId", undefined],
    ["payloadRef", undefined],
    ["idempotencyKey", undefined],
    ["tenantId", ""],
    ["payloadRef", ""],
    ["idempotencyKey", ""],
  ])("rejects a missing or empty %s", async (field, value) => {
    const { enqueuer } = makeEnqueuer();

    await expect(enqueuer.enqueueJob(validRequest({ [field]: value }))).rejects.toMatchObject({
      code: "invalid_request",
    });
  });

  it("returns the existing job for the same tenant, key, and request", async () => {
    const { producer, enqueuer } = makeEnqueuer();
    const first = await enqueuer.enqueueJob(validRequest());
    const second = await enqueuer.enqueueJob(validRequest());

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.jobId).toBe(first.jobId);
    expect(producer.jobCount()).toBe(1);
  });

  it("rejects conflicting reuse of an idempotency key", async () => {
    const { producer, enqueuer } = makeEnqueuer();
    await enqueuer.enqueueJob(validRequest());

    await expect(
      enqueuer.enqueueJob(validRequest({ payloadRef: otherPayloadRef })),
    ).rejects.toMatchObject({ code: "idempotency_conflict" });
    expect(producer.jobCount()).toBe(1);
  });

  it("isolates the same idempotency key across tenants", async () => {
    const { producer, enqueuer } = makeEnqueuer();
    const first = await enqueuer.enqueueJob(validRequest());
    const second = await enqueuer.enqueueJob(validRequest({ tenantId: tenantB }));

    expect(first.created).toBe(true);
    expect(second.created).toBe(true);
    expect(second.jobId).not.toBe(first.jobId);
    expect(producer.jobCount()).toBe(2);
  });

  it("serializes concurrent duplicate submissions", async () => {
    const { producer, enqueuer } = makeEnqueuer();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => enqueuer.enqueueJob(validRequest())),
    );

    expect(new Set(results.map((job) => job.jobId)).size).toBe(1);
    expect(results.filter((job) => job.created)).toHaveLength(1);
    expect(producer.jobCount()).toBe(1);
  });

  it("rejects raw PII or unknown request fields before enqueue", async () => {
    const { enqueuer } = makeEnqueuer();
    const pii = "customer@example.com";

    await expect(enqueuer.enqueueJob(validRequest({ customerEmail: pii }))).rejects.toMatchObject({
      code: "invalid_request",
    });
    await expect(enqueuer.enqueueJob(validRequest({ idempotencyKey: pii }))).rejects.toMatchObject({
      code: "invalid_idempotency_key",
    });
    await expect(enqueuer.enqueueJob(validRequest({ payloadRef: pii }))).rejects.toMatchObject({
      code: "invalid_payload_ref",
    });
  });

  it("stores only reference fields, never raw PII", async () => {
    const { producer, enqueuer } = makeEnqueuer();
    const job = await enqueuer.enqueueJob(validRequest());
    const serialized = JSON.stringify(producer.listJobs());

    expect(Object.keys(producer.getJob(job.jobId) ?? {}).sort()).toEqual(
      ["created", "idempotencyKey", "jobId", "jobType", "payloadRef", "state", "tenantId"].sort(),
    );
    expect(serialized).not.toContain("@");
  });

  it("excludes the test-only producer adapter from the production build", () => {
    const tsconfig = readFileSync(new URL("../../tsconfig.build.json", import.meta.url), "utf8");

    expect(tsconfig).toContain('"src/testing/**"');
  });

  const distUrl = new URL("../../dist/", import.meta.url);
  const hasDist = existsSync(distUrl);

  it.skipIf(!hasDist)("production dist contains no test-only queue modules", () => {
    const files = listFiles(distUrl);

    expect(files.some((file) => file.includes("testing"))).toBe(false);
    expect(files.some((file) => file.includes("in-memory-queue"))).toBe(false);
  });
});
