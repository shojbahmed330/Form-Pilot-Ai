import type {
  CustomerDeletionJob,
  CustomerDeletionRequest,
  DeletionStepName,
} from "@formpilot/shared/customer-deletion";
import {
  DELETION_STEP_ORDER,
  canTransitionDeletionState,
  computeNextAttemptAt,
  evaluateBackupDeletionGuarantee,
  isDeletionOverdue,
  type CustomerDeletionState,
  type StorageVersioningStatus,
} from "@formpilot/shared/customer-deletion";
import type { CustomerId } from "@formpilot/shared/domain-ids";
import type {
  DeletionRunnerDependencies,
  DeletionRunOutcome,
  StorageTarget,
  StorageTargetSeed,
} from "./types.js";

const FORWARD_STATES: readonly CustomerDeletionState[] = [
  "requested",
  "access_revoked",
  "processing",
  "storage_cleanup_pending",
  "database_cleanup_pending",
  "backup_expiration_pending",
  "verification_pending",
  "completed",
];

const STORAGE_LIST_PAGE_SIZE = 1_000;
const STORAGE_DELETE_BATCH_SIZE = 1_000;
const STORAGE_MAX_OBJECTS = 50_000;
const STORAGE_MAX_FOLDER_DEPTH = 20;

type StepSuccess = {
  ok: true;
  step: DeletionStepName;
  backupStatus?: "pending" | "provider_expiry_unverified" | "verified" | "not_guaranteed";
};

type StepFailure = {
  ok: false;
  step: DeletionStepName;
  errorCode: string;
  terminal?: boolean;
  waitUntil?: string;
  countsAsAttempt?: boolean;
  backupStatus?: "pending" | "provider_expiry_unverified" | "verified" | "not_guaranteed";
};

type StepResult = StepSuccess | StepFailure;

export async function runNextDeletionJob(
  deps: DeletionRunnerDependencies,
): Promise<DeletionRunOutcome> {
  const now = deps.clock.now();
  const job = await deps.store.claimNextJob({
    workerId: deps.workerId,
    now,
    leaseMs: deps.policy.leaseMs,
  });

  if (job === undefined) {
    return { status: "idle" };
  }

  const request = await deps.store.getRequest(job.requestId);

  if (request === undefined) {
    await deps.store.releaseJob({
      jobId: job.jobId,
      workerId: deps.workerId,
      now,
      attempt: job.attempt,
      nextAttemptAt: computeNextAttemptAt(now, job.attempt, deps.policy.retry),
      state: "requires_attention",
      lastErrorCode: "deletion_request_missing",
    });
    await deps.alerts.raise({
      code: "deletion.request_missing",
      severity: "critical",
      message: "A leased deletion job has no matching deletion request.",
      occurredAt: now.toISOString(),
      requestId: job.requestId,
    });

    return {
      status: "requires_attention",
      requestId: job.requestId,
      step: "verification",
      errorCode: "deletion_request_missing",
    };
  }

  await deps.store.recordAudit({
    requestId: request.requestId,
    customerReferenceHash: deps.hasher.hash(request.customerId),
    event: "deletion_job_claimed",
    occurredAt: now.toISOString(),
  });

  let current = request;

  if (isDeletionOverdue(current.deadlineAt, now) && current.deadlineBreachedAt === undefined) {
    await deps.store.markDeadlineBreached(current.requestId, now.toISOString());
    await deps.alerts.raise({
      code: "deletion.deadline_breached",
      severity: "critical",
      message: "Customer deletion exceeded the seven-calendar-day deadline.",
      occurredAt: now.toISOString(),
      requestId: current.requestId,
      detailCode: "deadline_breached",
    });
    current = (await deps.store.getRequest(current.requestId)) ?? current;
  }

  for (const step of DELETION_STEP_ORDER) {
    const steps = await deps.store.getSteps(current.requestId);
    const record = steps.find((candidate) => candidate.step === step);

    if (record?.status === "completed") {
      continue;
    }

    const leaseRenewed = await deps.store.renewJobLease({
      jobId: job.jobId,
      workerId: deps.workerId,
      now: deps.clock.now(),
      leaseMs: deps.policy.leaseMs,
    });

    if (!leaseRenewed) {
      return { status: "lease_lost", requestId: current.requestId };
    }

    const startedAt = deps.clock.now();
    await deps.store.setStep(current.requestId, step, {
      status: "running",
      attempt: Math.max(record?.attempt ?? 0, job.attempt),
      updatedAt: startedAt.toISOString(),
    });

    let result: StepResult;

    try {
      result = await executeStep(deps, step, current);
    } catch (error) {
      result = {
        ok: false,
        step,
        errorCode: errorCodeFromUnknown(error),
      };
    }

    if (!result.ok) {
      return handleFailure(deps, job, current, result);
    }

    const finishedAt = deps.clock.now();
    await deps.store.setStep(current.requestId, step, {
      status: "completed",
      attempt: Math.max(record?.attempt ?? 0, job.attempt),
      updatedAt: finishedAt.toISOString(),
    });
    await deps.store.recordAudit({
      requestId: current.requestId,
      customerReferenceHash: deps.hasher.hash(current.customerId),
      event: `deletion_step_completed:${step}`,
      occurredAt: finishedAt.toISOString(),
      step,
    });

    if (result.backupStatus !== undefined) {
      current = await deps.store.updateRequest(current.requestId, {
        backupStatus: result.backupStatus,
      });
    }

    current = await advanceToState(deps, current, stateTargetForStep(step));
  }

  const completedAt = deps.clock.now();
  let deadlineBreached = current.deadlineBreachedAt !== undefined;

  if (!deadlineBreached && isDeletionOverdue(current.deadlineAt, completedAt)) {
    await deps.store.markDeadlineBreached(current.requestId, completedAt.toISOString());
    deadlineBreached = true;
    await deps.alerts.raise({
      code: "deletion.deadline_breached",
      severity: "critical",
      message: "Customer deletion completed after the seven-calendar-day deadline.",
      occurredAt: completedAt.toISOString(),
      requestId: current.requestId,
      detailCode: "completed_late",
    });
  }

  const residual = await deps.customerData.verifyNoCustomerData(current.customerId);
  const authAbsent = deps.policy.requireAuthAbsence
    ? await allAuthUsersAbsent(deps, current.customerId)
    : true;
  const storageAbsent = await verifyStorageAbsent(deps, current.requestId);

  if (residual.total > 0 || !authAbsent || !storageAbsent) {
    const errorCode = !authAbsent
      ? "verification_auth_user_present"
      : !storageAbsent
        ? "verification_storage_object_present"
        : "verification_residual_customer_data";

    await deps.store.setStep(current.requestId, "verification", {
      status: "requires_attention",
      attempt: job.attempt,
      lastErrorCode: errorCode,
      updatedAt: completedAt.toISOString(),
    });
    await deps.store.updateRequest(current.requestId, {
      state: "requires_attention",
      verificationStatus: "failed",
      failureCode: errorCode,
    });
    await deps.alerts.raise({
      code: "deletion.verification_failed",
      severity: "critical",
      message: "Customer deletion verification failed; deletion is not complete.",
      occurredAt: completedAt.toISOString(),
      requestId: current.requestId,
      detailCode: errorCode,
    });

    return {
      status: "requires_attention",
      requestId: current.requestId,
      step: "verification",
      errorCode,
    };
  }

  current = await deps.store.updateRequest(current.requestId, {
    state: "verification_pending",
    verificationStatus: "verified",
  });

  const backupStatus =
    current.backupStatus === "pending" ? "provider_expiry_unverified" : current.backupStatus;

  await deps.ledger.markPurged({
    customerId: current.customerId,
    requestId: current.requestId,
    purgedAt: completedAt.toISOString(),
  });

  await deps.store.finalizeRequest({
    requestId: current.requestId,
    completedAt: completedAt.toISOString(),
    customerReferenceHash: deps.hasher.hash(current.customerId),
    verificationStatus: "verified",
    backupStatus,
    deadlineBreached,
  });

  try {
    await deps.store.recordAudit({
      requestId: current.requestId,
      customerReferenceHash: deps.hasher.hash(current.customerId),
      event: "deletion_completed",
      occurredAt: completedAt.toISOString(),
      ...(deadlineBreached ? { detailCode: "deadline_breached" } : {}),
    });
  } catch (error) {
    // Finalization already committed. A duplicate post-finalize audit failure
    // must not make a completed deletion look failed or trigger destructive retries.
    try {
      await deps.alerts.raise({
        code: "deletion.audit_append_failed",
        severity: "warning",
        message: "Post-finalize audit append failed; the deletion tombstone remains authoritative.",
        occurredAt: completedAt.toISOString(),
        requestId: current.requestId,
        detailCode: errorCodeFromUnknown(error),
      });
    } catch {
      // Alert delivery is best-effort after completion.
    }
  }

  deps.logger.info("deletion.completed", {
    requestId: current.requestId,
    backupStatus,
    deadlineBreached,
  });

  return {
    status: "completed",
    requestId: current.requestId,
    deadlineBreached,
    backupStatus,
  };
}

async function executeStep(
  deps: DeletionRunnerDependencies,
  step: DeletionStepName,
  request: CustomerDeletionRequest,
): Promise<StepResult> {
  switch (step) {
    case "access_revocation":
      return revokeAccess(deps, request);
    case "auth_deletion":
      return deleteAuthUser(deps, request);
    case "storage_cleanup":
      return cleanStorage(deps, request);
    case "database_cleanup":
      return cleanDatabase(deps, request);
    case "backup_expiration":
      return checkBackupExpiration(deps, request);
    case "verification":
      return { ok: true, step };
  }
}

async function revokeAccess(
  deps: DeletionRunnerDependencies,
  request: CustomerDeletionRequest,
): Promise<StepResult> {
  await deps.accessBlock.activate({
    customerId: request.customerId,
    requestId: request.requestId,
  });
  const revoked = await deps.customerData.revokeShopAccess(request.customerId);
  const cache = await deps.cache.purgeCustomer(request.customerId);

  await deps.store.recordAudit({
    requestId: request.requestId,
    customerReferenceHash: deps.hasher.hash(request.customerId),
    event: "access_revoked",
    occurredAt: deps.clock.now().toISOString(),
    step: "access_revocation",
    detailCode: `grants:${revoked.revokedGrants};links:${revoked.closedLinks};cache:${cache.purgedKeys}`,
  });

  return { ok: true, step: "access_revocation" };
}

async function deleteAuthUser(
  deps: DeletionRunnerDependencies,
  request: CustomerDeletionRequest,
): Promise<StepResult> {
  const authUserIds = await authUserIdsForCustomer(deps, request.customerId);
  let deleted = 0;
  let absent = 0;

  for (const authUserId of authUserIds) {
    const result = await deps.auth.deleteUser(authUserId);

    if (result === "deleted") {
      deleted += 1;
    } else {
      absent += 1;
    }
  }

  await deps.store.recordAudit({
    requestId: request.requestId,
    customerReferenceHash: deps.hasher.hash(request.customerId),
    event: "auth_user_deleted",
    occurredAt: deps.clock.now().toISOString(),
    step: "auth_deletion",
    detailCode: `deleted:${deleted};absent:${absent}`,
  });

  return { ok: true, step: "auth_deletion" };
}

async function authUserIdsForCustomer(
  deps: DeletionRunnerDependencies,
  customerId: CustomerId,
): Promise<string[]> {
  const mapped = await deps.customerData.listAuthUserIds(customerId);

  return mapped.length === 0 ? [customerId] : mapped;
}

async function allAuthUsersAbsent(
  deps: DeletionRunnerDependencies,
  customerId: CustomerId,
): Promise<boolean> {
  for (const authUserId of await authUserIdsForCustomer(deps, customerId)) {
    if (!(await deps.auth.isUserAbsent(authUserId))) {
      return false;
    }
  }

  return true;
}

async function cleanStorage(
  deps: DeletionRunnerDependencies,
  request: CustomerDeletionRequest,
): Promise<StepResult> {
  const buckets = await deps.customerData.listStorageBuckets(request.customerId);
  let versioningMayRetainVersions = false;

  for (const bucket of buckets) {
    if ((await deps.storage.getBucketVersioning(bucket)) !== "disabled") {
      versioningMayRetainVersions = true;
      break;
    }
  }

  if (versioningMayRetainVersions) {
    await deps.store.updateRequest(request.requestId, { backupStatus: "not_guaranteed" });
    await deps.store.recordAudit({
      requestId: request.requestId,
      customerReferenceHash: deps.hasher.hash(request.customerId),
      event: "storage_versioning_not_supported",
      occurredAt: deps.clock.now().toISOString(),
      step: "storage_cleanup",
      detailCode: "storage_object_versioning_may_retain_prior_versions",
    });
  }

  const seeds = await collectStorageTargets(deps, request.customerId);

  if (seeds.length === 0) {
    await deps.store.recordAudit({
      requestId: request.requestId,
      customerReferenceHash: deps.hasher.hash(request.customerId),
      event: "storage_cleanup_empty",
      occurredAt: deps.clock.now().toISOString(),
      step: "storage_cleanup",
    });

    return {
      ok: true,
      step: "storage_cleanup",
      ...(versioningMayRetainVersions ? { backupStatus: "not_guaranteed" as const } : {}),
    };
  }

  await deps.store.upsertStorageTargets(request.requestId, seeds);
  const pending = await deps.store.listStorageTargets(request.requestId, ["pending", "failed"]);
  let failedCount = 0;

  for (const batch of chunk(pending, STORAGE_DELETE_BATCH_SIZE)) {
    const byBucket = new Map<string, StorageTarget[]>();

    for (const target of batch) {
      const bucketTargets = byBucket.get(target.bucket) ?? [];
      bucketTargets.push(target);
      byBucket.set(target.bucket, bucketTargets);
    }

    for (const [bucket, targets] of byBucket) {
      let results;

      try {
        results = await deps.storage.remove({
          bucket,
          paths: targets.map((target) => target.objectPath),
        });
      } catch (error) {
        const code = errorCodeFromUnknown(error);

        for (const target of targets) {
          await deps.store.markStorageTarget({
            targetId: target.targetId,
            status: "failed",
            attempt: target.attempt + 1,
            lastErrorCode: code,
          });
          failedCount += 1;
        }

        continue;
      }

      const resultByPath = new Map(results.map((result) => [result.path, result]));

      for (const target of targets) {
        const result = resultByPath.get(target.objectPath);

        if (result === undefined) {
          await deps.store.markStorageTarget({
            targetId: target.targetId,
            status: "failed",
            attempt: target.attempt + 1,
            lastErrorCode: "storage_delete_result_missing",
          });
          failedCount += 1;
          continue;
        }

        if (result.status === "failed") {
          await deps.store.markStorageTarget({
            targetId: target.targetId,
            status: "failed",
            attempt: target.attempt + 1,
            lastErrorCode: result.errorCode ?? "storage_delete_failed",
          });
          failedCount += 1;
          continue;
        }

        let stillExists: boolean;

        try {
          stillExists = await deps.storage.exists({
            bucket: target.bucket,
            path: target.objectPath,
          });
        } catch (error) {
          await deps.store.markStorageTarget({
            targetId: target.targetId,
            status: "failed",
            attempt: target.attempt + 1,
            lastErrorCode: errorCodeFromUnknown(error),
          });
          failedCount += 1;
          continue;
        }

        if (stillExists) {
          await deps.store.markStorageTarget({
            targetId: target.targetId,
            status: "failed",
            attempt: target.attempt + 1,
            lastErrorCode: "object_still_present",
          });
          failedCount += 1;
          continue;
        }

        await deps.store.markStorageTarget({
          targetId: target.targetId,
          status: result.status,
          attempt: target.attempt + 1,
        });
      }
    }
  }

  const allTargets = await deps.store.listStorageTargets(request.requestId);
  const deleted = allTargets.filter((target) => target.status === "deleted").length;
  const absent = allTargets.filter((target) => target.status === "absent").length;

  await deps.store.recordAudit({
    requestId: request.requestId,
    customerReferenceHash: deps.hasher.hash(request.customerId),
    event: "storage_cleanup_completed",
    occurredAt: deps.clock.now().toISOString(),
    step: "storage_cleanup",
    detailCode: `deleted:${deleted};absent:${absent};failed:${failedCount}`,
  });

  if (failedCount > 0) {
    return {
      ok: false,
      step: "storage_cleanup",
      errorCode: "storage_cleanup_incomplete",
    };
  }

  return {
    ok: true,
    step: "storage_cleanup",
    ...(versioningMayRetainVersions ? { backupStatus: "not_guaranteed" as const } : {}),
  };
}

async function cleanDatabase(
  deps: DeletionRunnerDependencies,
  request: CustomerDeletionRequest,
): Promise<StepResult> {
  const counts = await deps.customerData.purgeCustomerData(request.customerId);
  const residual = await deps.customerData.verifyNoCustomerData(request.customerId);

  if (residual.total > 0) {
    return {
      ok: false,
      step: "database_cleanup",
      errorCode: "database_cleanup_incomplete",
    };
  }

  const keyResult = await deps.keys.destroyCustomerKey(request.customerId);

  await deps.store.recordAudit({
    requestId: request.requestId,
    customerReferenceHash: deps.hasher.hash(request.customerId),
    event: "database_cleanup_completed",
    occurredAt: deps.clock.now().toISOString(),
    step: "database_cleanup",
    detailCode: `fields:${counts.profileFields};versions:${counts.profileVersions};grants:${counts.grants};links:${counts.links};identities:${counts.identities};documents:${counts.documents};key:${keyResult}`,
  });

  return { ok: true, step: "database_cleanup" };
}

async function checkBackupExpiration(
  deps: DeletionRunnerDependencies,
  request: CustomerDeletionRequest,
): Promise<StepResult> {
  if (request.backupStatus === "not_guaranteed") {
    await deps.alerts.raise({
      code: "deletion.backup_deletion_not_guaranteed",
      severity: "critical",
      message:
        "Storage versioning or backup retention prevents a seven-day physical deletion guarantee.",
      occurredAt: deps.clock.now().toISOString(),
      requestId: request.requestId,
      detailCode: "storage_object_versioning_may_retain_prior_versions",
    });

    return {
      ok: false,
      step: "backup_expiration",
      errorCode: "storage_object_versioning_may_retain_prior_versions",
      terminal: true,
      backupStatus: "not_guaranteed",
    };
  }

  const buckets = await deps.customerData.listStorageBuckets(request.customerId);
  let versioning: StorageVersioningStatus = "disabled";

  for (const bucket of buckets) {
    const bucketVersioning = await deps.storage.getBucketVersioning(bucket);

    if (bucketVersioning !== "disabled") {
      versioning = bucketVersioning;
      break;
    }
  }

  const guarantee = evaluateBackupDeletionGuarantee(
    {
      ...deps.policy.backup,
      storageVersioning: versioning,
    },
    request.requestedAt,
    request.deadlineAt,
  );

  if (guarantee.status === "not_guaranteed") {
    await deps.alerts.raise({
      code: "deletion.backup_deletion_not_guaranteed",
      severity: "critical",
      message: "Physical deletion from managed backups cannot be guaranteed within seven days.",
      occurredAt: deps.clock.now().toISOString(),
      requestId: request.requestId,
      detailCode: guarantee.reasons[0] ?? "backup_deletion_not_guaranteed",
    });

    return {
      ok: false,
      step: "backup_expiration",
      errorCode: guarantee.reasons[0] ?? "backup_deletion_not_guaranteed",
      terminal: true,
      backupStatus: "not_guaranteed",
    };
  }

  if (guarantee.status === "conditional") {
    const expiresAt = guarantee.earliestPhysicalExpiryAt;

    if (expiresAt !== undefined && deps.clock.now().getTime() < Date.parse(expiresAt)) {
      await deps.store.updateRequest(request.requestId, { state: "backup_expiration_pending" });

      return {
        ok: false,
        step: "backup_expiration",
        errorCode: "backup_not_expired",
        waitUntil: expiresAt,
        countsAsAttempt: false,
        backupStatus: "provider_expiry_unverified",
      };
    }

    await deps.alerts.raise({
      code: "deletion.backup_expiry_unverified",
      severity: "warning",
      message:
        "Managed backup retention has elapsed, but physical expiry is provider-controlled and not independently verified.",
      occurredAt: deps.clock.now().toISOString(),
      requestId: request.requestId,
      detailCode: "provider_backup_expiry_unverified",
    });

    return {
      ok: true,
      step: "backup_expiration",
      backupStatus: "provider_expiry_unverified",
    };
  }

  return { ok: true, step: "backup_expiration", backupStatus: "verified" };
}

async function collectStorageTargets(
  deps: DeletionRunnerDependencies,
  customerId: CustomerId,
): Promise<StorageTargetSeed[]> {
  const buckets = await deps.customerData.listStorageBuckets(customerId);
  const seeds = new Map<string, StorageTargetSeed>();

  for (const seed of await deps.customerData.listStorageTargets(customerId)) {
    seeds.set(`${seed.bucket}\u0000${seed.objectPath}`, seed);
  }

  const prefix = deps.policy.storagePrefix(customerId);

  for (const bucket of buckets) {
    for (const objectPath of await listAllObjectPaths(deps, bucket, prefix)) {
      seeds.set(`${bucket}\u0000${objectPath}`, { bucket, objectPath });
    }
  }

  if (seeds.size > STORAGE_MAX_OBJECTS) {
    throw new Error("storage_target_limit_exceeded");
  }

  return [...seeds.values()];
}

async function listAllObjectPaths(
  deps: DeletionRunnerDependencies,
  bucket: string,
  rootPrefix: string,
): Promise<string[]> {
  const objects = new Set<string>();
  const visitedFolders = new Set<string>();
  const queue: Array<{ prefix: string; depth: number }> = [{ prefix: rootPrefix, depth: 0 }];
  const normalizedRoot = normalizePrefix(rootPrefix);

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined) {
      break;
    }

    if (current.depth > STORAGE_MAX_FOLDER_DEPTH) {
      throw new Error("storage_folder_depth_exceeded");
    }

    const normalized = normalizePrefix(current.prefix);

    if (visitedFolders.has(normalized)) {
      continue;
    }

    visitedFolders.add(normalized);

    let cursor: string | undefined;

    do {
      const page = await deps.storage.list({
        bucket,
        prefix: normalized,
        ...(cursor === undefined ? {} : { cursor }),
        limit: STORAGE_LIST_PAGE_SIZE,
      });

      for (const entry of page.entries) {
        if (entry.kind === "folder") {
          queue.push({ prefix: normalizePrefix(`${entry.path}/`), depth: current.depth + 1 });
          continue;
        }

        if (!entry.path.startsWith(normalizedRoot)) {
          throw new Error("storage_object_outside_customer_prefix");
        }

        objects.add(entry.path);

        if (objects.size > STORAGE_MAX_OBJECTS) {
          throw new Error("storage_target_limit_exceeded");
        }
      }

      cursor = page.nextCursor;
    } while (cursor !== undefined);
  }

  return [...objects];
}

async function verifyStorageAbsent(
  deps: DeletionRunnerDependencies,
  requestId: CustomerDeletionRequest["requestId"],
): Promise<boolean> {
  const targets = await deps.store.listStorageTargets(requestId);

  for (const target of targets) {
    if (target.status === "failed" || target.status === "pending") {
      return false;
    }

    if (await deps.storage.exists({ bucket: target.bucket, path: target.objectPath })) {
      return false;
    }
  }

  return true;
}

async function handleFailure(
  deps: DeletionRunnerDependencies,
  job: CustomerDeletionJob,
  request: CustomerDeletionRequest,
  failure: StepFailure,
): Promise<DeletionRunOutcome> {
  const now = deps.clock.now();
  const countsAsAttempt = failure.countsAsAttempt !== false;
  const nextAttempt = countsAsAttempt ? job.attempt + 1 : job.attempt;

  if (failure.waitUntil !== undefined) {
    await deps.store.setStep(request.requestId, failure.step, {
      status: "pending",
      attempt: nextAttempt,
      lastErrorCode: failure.errorCode,
      updatedAt: now.toISOString(),
    });
    await deps.store.updateRequest(request.requestId, {
      state: "backup_expiration_pending",
      ...(failure.backupStatus === undefined ? {} : { backupStatus: failure.backupStatus }),
    });
    await deps.store.releaseJob({
      jobId: job.jobId,
      workerId: deps.workerId,
      now,
      attempt: nextAttempt,
      nextAttemptAt: failure.waitUntil,
      state: "backup_expiration_pending",
      lastErrorCode: failure.errorCode,
    });

    return {
      status: "retry_scheduled",
      requestId: request.requestId,
      step: failure.step,
      errorCode: failure.errorCode,
      nextAttemptAt: failure.waitUntil,
    };
  }

  const exhausted = nextAttempt > job.maxAttempts;
  const requiresAttention = failure.terminal === true || exhausted;
  const nextAttemptAt = computeNextAttemptAt(now, Math.max(nextAttempt, 1), deps.policy.retry);

  await deps.store.setStep(request.requestId, failure.step, {
    status: requiresAttention ? "requires_attention" : "failed",
    attempt: nextAttempt,
    lastErrorCode: failure.errorCode,
    updatedAt: now.toISOString(),
  });

  if (requiresAttention) {
    await deps.store.updateRequest(request.requestId, {
      state: "requires_attention",
      failureCode: failure.errorCode,
      ...(failure.backupStatus === undefined ? {} : { backupStatus: failure.backupStatus }),
    });
    await deps.store.releaseJob({
      jobId: job.jobId,
      workerId: deps.workerId,
      now,
      attempt: nextAttempt,
      nextAttemptAt,
      state: "requires_attention",
      lastErrorCode: failure.errorCode,
    });
    await deps.alerts.raise({
      code: "deletion.requires_attention",
      severity: "critical",
      message: "Customer deletion requires manual attention; it is not complete.",
      occurredAt: now.toISOString(),
      requestId: request.requestId,
      detailCode: failure.errorCode,
    });

    return {
      status: "requires_attention",
      requestId: request.requestId,
      step: failure.step,
      errorCode: failure.errorCode,
    };
  }

  await deps.store.releaseJob({
    jobId: job.jobId,
    workerId: deps.workerId,
    now,
    attempt: nextAttempt,
    nextAttemptAt,
    state: request.state,
    lastErrorCode: failure.errorCode,
  });

  return {
    status: "retry_scheduled",
    requestId: request.requestId,
    step: failure.step,
    errorCode: failure.errorCode,
    nextAttemptAt,
  };
}

async function advanceToState(
  deps: DeletionRunnerDependencies,
  request: CustomerDeletionRequest,
  target: CustomerDeletionState,
): Promise<CustomerDeletionRequest> {
  let current = request;

  if (current.state === target || current.state === "completed") {
    return current;
  }

  if (current.state === "requires_attention" || current.state === "failed") {
    current = await deps.store.updateRequest(current.requestId, { state: "processing" });
  }

  const fromIndex = FORWARD_STATES.indexOf(current.state);
  const targetIndex = FORWARD_STATES.indexOf(target);

  if (fromIndex === -1 || targetIndex === -1) {
    throw new Error(`Cannot advance deletion state from ${current.state} to ${target}.`);
  }

  for (let index = fromIndex + 1; index <= targetIndex; index += 1) {
    const next = FORWARD_STATES[index];

    if (next === undefined || !canTransitionDeletionState(current.state, next)) {
      break;
    }

    current = await deps.store.updateRequest(current.requestId, { state: next });
  }

  return current;
}

function stateTargetForStep(step: DeletionStepName): CustomerDeletionState {
  switch (step) {
    case "access_revocation":
      return "access_revoked";
    case "auth_deletion":
      return "processing";
    case "storage_cleanup":
      return "storage_cleanup_pending";
    case "database_cleanup":
      return "database_cleanup_pending";
    case "backup_expiration":
    case "verification":
      return "verification_pending";
  }
}

function normalizePrefix(prefix: string): string {
  if (prefix.length === 0) {
    return "";
  }

  return prefix.endsWith("/") ? prefix : `${prefix}/`;
}

function chunk<T>(values: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }

  return chunks;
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
