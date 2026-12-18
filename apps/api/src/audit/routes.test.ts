import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import type { Principal } from "../auth/principal.js";
import {
  AuditArchiveService,
  type AuditArchiveRepository,
  type AuditArchiveRecord,
} from "./service.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const owner: Principal = {
  type: "staff",
  userId: "22222222-2222-4222-8222-222222222222",
  memberId: "33333333-3333-4333-8333-333333333333",
  tenantId,
  role: "owner",
};
const archive: AuditArchiveRecord = {
  archiveId: "44444444-4444-4444-8444-444444444444",
  organizationId: tenantId,
  periodStart: "2026-12-01T10:00:00.000Z",
  periodEnd: "2026-12-03T00:00:00.000Z",
  eventCount: 2,
  eventsSha256: "a".repeat(64),
  createdAt: "2026-12-19T10:00:00.000Z",
};

function createRepo() {
  const repository: AuditArchiveRepository = {
    archiveRange: vi.fn(async () => archive),
    listArchives: vi.fn(async () => [archive]),
  };
  return repository;
}

describe("audit archive API routes", () => {
  it("lets Owner/Admin create/list immutable hash manifests and never deletes audit rows", async () => {
    const repository = createRepo();
    const app = buildApp({
      logger: false,
      sessionResolver: async () => owner,
      auditArchives: new AuditArchiveService({
        repository,
        now: () => new Date("2026-12-19T10:00:00.000Z"),
      }),
    });

    const created = await app.inject({
      method: "POST",
      url: "/v1/audit-archives",
      payload: { before: "2026-12-03T00:00:00.000Z", limit: 100 },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({ archive });
    expect(repository.archiveRange).toHaveBeenCalledWith({
      organizationId: tenantId,
      before: "2026-12-03T00:00:00.000Z",
      limit: 100,
    });

    const listed = await app.inject({ method: "GET", url: "/v1/audit-archives" });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual({ archives: [archive] });
    await app.close();
  });

  it("restricts archive management to Owner/Admin and validates inputs", async () => {
    const operatorApp = buildApp({
      logger: false,
      sessionResolver: async () => ({ ...owner, role: "operator" }),
      auditArchives: new AuditArchiveService({ repository: createRepo() }),
    });
    const denied = await operatorApp.inject({ method: "GET", url: "/v1/audit-archives" });
    expect(denied.statusCode).toBe(403);
    await operatorApp.close();

    const ownerApp = buildApp({
      logger: false,
      sessionResolver: async () => owner,
      auditArchives: new AuditArchiveService({ repository: createRepo() }),
    });
    const invalid = await ownerApp.inject({
      method: "POST",
      url: "/v1/audit-archives",
      payload: { before: "not-a-date" },
    });
    expect(invalid.statusCode).toBe(400);
    await ownerApp.close();
  });
});
