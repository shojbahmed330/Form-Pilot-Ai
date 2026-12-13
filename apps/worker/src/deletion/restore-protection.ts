import type { CustomerId } from "@formpilot/shared/domain-ids";
import type {
  AuthDeletionPort,
  CustomerDataStore,
  DeletionAlertSink,
  DeletionClock,
  DeletionLedger,
  DeletionStore,
} from "./types.js";

export type RestoreReplayDependencies = {
  ledger: DeletionLedger;
  store: DeletionStore;
  customerData: CustomerDataStore;
  auth: AuthDeletionPort;
  alerts: DeletionAlertSink;
  clock: DeletionClock;
};

export type RestoreReplayFailure = {
  customerId: CustomerId;
  errorCode: string;
};

export type RestoreReplayResult = {
  scanned: number;
  blocked: number;
  purged: number;
  failed: RestoreReplayFailure[];
};

/**
 * A restored database may contain rows that were deleted after the backup was
 * taken. This replay runs before application traffic or workers start:
 * reinstall the pending-deletion block, purge live data again, delete any
 * restored Auth user, and leave the external ledger entry in place if anything
 * fails. A failed replay must keep the customer blocked, not re-enable access.
 */
export async function replayDeletionLedger(
  deps: RestoreReplayDependencies,
): Promise<RestoreReplayResult> {
  const entries = await deps.ledger.list();
  const result: RestoreReplayResult = {
    scanned: entries.length,
    blocked: 0,
    purged: 0,
    failed: [],
  };

  for (const entry of entries) {
    try {
      await deps.store.reinstallDeletionBlock({
        customerId: entry.customerId,
        requestId: entry.requestId,
        requestedAt: entry.requestedAt,
        deadlineAt: entry.deadlineAt,
        idempotencyKey: `restore-replay:${entry.requestId}`,
      });
      result.blocked += 1;

      await deps.customerData.revokeShopAccess(entry.customerId);
      await deps.customerData.purgeCustomerData(entry.customerId);

      try {
        const mapped = await deps.customerData.listAuthUserIds(entry.customerId);
        const authUserIds = mapped.length === 0 ? [entry.customerId] : mapped;

        for (const authUserId of authUserIds) {
          await deps.auth.deleteUser(authUserId);
        }
      } catch (error) {
        throw new Error(`auth_delete_failed:${errorCodeFromUnknown(error)}`);
      }

      const residual = await deps.customerData.verifyNoCustomerData(entry.customerId);

      if (residual.total > 0) {
        throw new Error("restore_purge_incomplete");
      }

      await deps.ledger.markPurged({
        customerId: entry.customerId,
        requestId: entry.requestId,
        purgedAt: deps.clock.now().toISOString(),
      });
      result.purged += 1;
    } catch (error) {
      const errorCode = errorCodeFromUnknown(error);
      result.failed.push({ customerId: entry.customerId, errorCode });
      await deps.alerts.raise({
        code: "restore.deletion_replay_failed",
        severity: "critical",
        message:
          "Deletion replay after restore failed; the restored customer remains blocked and requires manual purge.",
        occurredAt: deps.clock.now().toISOString(),
        requestId: entry.requestId,
        detailCode: errorCode,
      });
    }
  }

  return result;
}

/**
 * Restore-time access guard. Any external deletion record blocks the customer,
 * even if the restored database has not yet been purged.
 */
export async function isRestoredCustomerBlocked(
  ledger: DeletionLedger,
  customerId: CustomerId,
): Promise<boolean> {
  return (await ledger.get(customerId)) !== undefined;
}

function errorCodeFromUnknown(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
      .toLowerCase()
      .replace(/[^a-z0-9._:-]+/g, "_")
      .slice(0, 120);
  }

  return "unknown_error";
}
