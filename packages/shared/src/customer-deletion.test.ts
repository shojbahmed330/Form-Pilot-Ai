import { describe, expect, it } from "vitest";
import {
  CUSTOMER_DELETION_STATES,
  DELETION_DEADLINE_MS,
  DeletionTransitionError,
  assertDeletionDeadline,
  assertDeletionTransition,
  canTransitionDeletionState,
  computeDeletionDeadline,
  computeNextAttemptAt,
  computeRetryDelayMs,
  deletionIdempotencyKey,
  evaluateBackupDeletionGuarantee,
  isCustomerAccessBlocked,
  isDeletionOverdue,
  validateCustomerDeletionRequest,
  validateCustomerDeletionTombstone,
} from "./customer-deletion";
import { asCustomerId, asDeletionRequestId, asTenantId } from "./domain-ids";

const customerId = asCustomerId("11111111-1111-4111-8111-111111111111");
const tenantId = asTenantId("22222222-2222-4222-8222-222222222222");
const requestId = asDeletionRequestId("33333333-3333-4333-8333-333333333333");
const requestedAt = "2026-12-13T10:00:00.000Z";
const deadlineAt = "2026-12-20T10:00:00.000Z";

function validRequest(overrides: Record<string, unknown> = {}) {
  return {
    requestId,
    customerId,
    initiatedBy: "customer",
    initiatingTenantId: tenantId,
    state: "requested",
    requestedAt,
    deadlineAt,
    verificationStatus: "pending",
    backupStatus: "pending",
    ...overrides,
  };
}

describe("customer deletion state machine", () => {
  it("permits only the declared forward transitions", () => {
    expect(canTransitionDeletionState("requested", "access_revoked")).toBe(true);
    expect(canTransitionDeletionState("verification_pending", "completed")).toBe(true);
    expect(canTransitionDeletionState("completed", "processing")).toBe(false);
    expect(() => assertDeletionTransition("completed", "processing")).toThrow(
      DeletionTransitionError,
    );
  });

  it("treats any existing request as an access block", () => {
    for (const state of CUSTOMER_DELETION_STATES) {
      expect(isCustomerAccessBlocked(state)).toBe(true);
    }

    expect(isCustomerAccessBlocked(undefined)).toBe(false);
  });

  it("computes exactly seven calendar days and rejects longer deadlines", () => {
    const deadline = computeDeletionDeadline(new Date(requestedAt));

    expect(Date.parse(deadline) - Date.parse(requestedAt)).toBe(DELETION_DEADLINE_MS);
    expect(() => assertDeletionDeadline(requestedAt, deadline)).not.toThrow();

    const tooLong = new Date(Date.parse(deadline) + 1).toISOString();
    expect(() => assertDeletionDeadline(requestedAt, tooLong)).toThrow(/seven-calendar-day/);
  });

  it("validates the request and detects overdue deadlines", () => {
    const request = validateCustomerDeletionRequest(validRequest());

    expect(request.deadlineAt).toBe(deadlineAt);
    expect(isDeletionOverdue(deadlineAt, new Date("2026-12-20T10:00:00.000Z"))).toBe(true);
    expect(isDeletionOverdue(deadlineAt, new Date("2026-12-20T09:59:59.999Z"))).toBe(false);
  });

  it("rejects a request whose deadline exceeds seven days", () => {
    expect(() =>
      validateCustomerDeletionRequest(validRequest({ deadlineAt: "2026-12-21T10:00:00.000Z" })),
    ).toThrow(/seven-calendar-day/);
  });

  it("produces a deterministic deletion idempotency key", () => {
    expect(deletionIdempotencyKey(customerId)).toBe(`customer-deletion:${customerId}`);
  });
});

describe("deletion retry backoff", () => {
  it("grows exponentially and respects the cap", () => {
    const policy = { baseDelayMs: 1_000, maxDelayMs: 10_000 };

    expect(computeRetryDelayMs(1, policy)).toBe(1_000);
    expect(computeRetryDelayMs(2, policy)).toBe(2_000);
    expect(computeRetryDelayMs(3, policy)).toBe(4_000);
    expect(computeRetryDelayMs(4, policy)).toBe(8_000);
    expect(computeRetryDelayMs(5, policy)).toBe(10_000);
  });

  it("computes a concrete next attempt timestamp", () => {
    expect(
      computeNextAttemptAt(new Date(requestedAt), 2, {
        baseDelayMs: 1_000,
        maxDelayMs: 10_000,
      }),
    ).toBe("2026-12-13T10:00:02.000Z");
  });
});

describe("managed backup deletion guarantee", () => {
  const base = {
    dailyBackupRetentionDays: 7,
    pitrEnabled: false,
    storageVersioning: "disabled" as const,
    managedBackupSelectiveDelete: false,
  };

  it("stays conditional for provider-controlled seven-day backups", () => {
    const guarantee = evaluateBackupDeletionGuarantee(base, requestedAt, deadlineAt);

    expect(guarantee.status).toBe("conditional");
    expect(guarantee.earliestPhysicalExpiryAt).toBe(deadlineAt);
    expect(guarantee.reasons).toContain("managed_backup_expiry_is_provider_controlled");
  });

  it("does not guarantee when retention exceeds seven days", () => {
    const guarantee = evaluateBackupDeletionGuarantee(
      { ...base, dailyBackupRetentionDays: 14 },
      requestedAt,
      deadlineAt,
    );

    expect(guarantee.status).toBe("not_guaranteed");
    expect(guarantee.reasons).toContain("backup_retention_exceeds_seven_days");
  });

  it("does not guarantee when PITR retention exceeds the deadline", () => {
    const guarantee = evaluateBackupDeletionGuarantee(
      { ...base, pitrEnabled: true, pitrRetentionDays: 14 },
      requestedAt,
      deadlineAt,
    );

    expect(guarantee.status).toBe("not_guaranteed");
  });

  it("does not guarantee while storage object versioning may retain versions", () => {
    const guarantee = evaluateBackupDeletionGuarantee(
      { ...base, storageVersioning: "enabled" },
      requestedAt,
      deadlineAt,
    );

    expect(guarantee.status).toBe("not_guaranteed");
    expect(guarantee.reasons).toContain("storage_object_versioning_may_retain_prior_versions");
  });

  it("is guaranteed only when selective backup deletion is available", () => {
    const guarantee = evaluateBackupDeletionGuarantee(
      { ...base, managedBackupSelectiveDelete: true },
      requestedAt,
      deadlineAt,
    );

    expect(guarantee.status).toBe("guaranteed");
  });

  it("does not guarantee provider expiry after a shorter deadline", () => {
    const shortDeadline = "2026-12-16T10:00:00.000Z";
    const guarantee = evaluateBackupDeletionGuarantee(base, requestedAt, shortDeadline);

    expect(guarantee.status).toBe("not_guaranteed");
    expect(guarantee.reasons).toContain("provider_backup_expiry_falls_after_deadline");
  });
});

describe("deletion tombstone", () => {
  it("accepts only a keyed hash, not a raw customer identifier", () => {
    const tombstone = validateCustomerDeletionTombstone({
      requestId,
      customerReferenceHash: "a".repeat(64),
      completedAt: "2026-12-14T10:00:00.000Z",
      verificationStatus: "verified",
      backupStatus: "provider_expiry_unverified",
      deadlineBreached: false,
    });

    expect(tombstone.customerReferenceHash).toHaveLength(64);
    expect("customerId" in tombstone).toBe(false);
  });

  it("rejects a non-hash customer reference", () => {
    expect(() =>
      validateCustomerDeletionTombstone({
        requestId,
        customerReferenceHash: customerId,
        completedAt: "2026-12-14T10:00:00.000Z",
        verificationStatus: "verified",
        backupStatus: "provider_expiry_unverified",
        deadlineBreached: false,
      }),
    ).toThrow(/SHA-256 hash/);
  });
});
