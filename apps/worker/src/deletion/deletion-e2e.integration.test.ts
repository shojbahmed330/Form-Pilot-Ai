import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DELETION_STEP_ORDER,
  computeDeletionDeadline,
  type CustomerDeletionJob,
  type CustomerDeletionRequest,
  type CustomerDeletionStep,
} from "@formpilot/shared/customer-deletion";
import {
  asCustomerId,
  asDeletionJobId,
  asDeletionRequestId,
  asShopId,
  asTenantId,
} from "@formpilot/shared/domain-ids";
import { createSafeLogger } from "../observability/logger.js";
import { CustomerKeyRing } from "./crypto-erasure.js";
import { JsonlDeletionLedger } from "./ledger.js";
import { runNextDeletionJob } from "./runner.js";
import { SupabaseAuthAdminAdapter } from "./supabase-auth.js";
import { SupabaseCustomerDataStore } from "./supabase-database.js";
import { SupabaseDeletionStore } from "./supabase-deletion-store.js";
import { SupabaseStorageAdapter } from "./supabase-storage.js";
import {
  CollectingAlertSink,
  HmacCustomerReferenceHasher,
  InMemoryAccessBlock,
  InMemoryCache,
  MutableClock,
} from "./testing/in-memory-adapters.js";

const localUrl = process.env.SUPABASE_LOCAL_URL;
const serviceRoleKey = process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY;
const anonKey = process.env.SUPABASE_LOCAL_ANON_KEY;
const canRunLocal = Boolean(localUrl && serviceRoleKey && anonKey);

describe.skipIf(!canRunLocal)("real local deletion lifecycle", () => {
  const baseUrl = localUrl ?? "";
  const serviceKey = serviceRoleKey ?? "";
  const publicKey = anonKey ?? "";

  function headers(): Headers {
    const value = new Headers();
    value.set("apikey", serviceKey);
    value.set("Authorization", `Bearer ${serviceKey}`);
    value.set("Content-Type", "application/json");
    return value;
  }

  async function post(path: string, body: unknown): Promise<Response> {
    return fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });
  }

  async function remove(path: string): Promise<void> {
    await fetch(`${baseUrl}${path}`, { method: "DELETE", headers: headers() });
  }

  it("deletes database, Storage, and Auth data through the real worker path", async () => {
    let customerId = asCustomerId(randomUUID());
    const tenantId = asTenantId(randomUUID());
    const shopId = asShopId(randomUUID());
    const linkId = randomUUID();
    const grantId = randomUUID();
    const profileVersionId = randomUUID();
    const profileFieldId = randomUUID();
    const documentObjectId = randomUUID();
    const requestId = asDeletionRequestId(randomUUID());
    const jobId = asDeletionJobId(randomUUID());
    const bucket = `deletion-e2e-${Date.now()}`;
    let objectPath = "";
    const requestedAt = new Date().toISOString();
    const deadlineAt = computeDeletionDeadline(requestedAt);
    const email = `deletion-e2e-${Date.now()}@example.test`;
    const password = `Synthetic-${randomUUID()}`;
    const tempRoot = await mkdtemp(join(tmpdir(), "formpilot-e2e-ledger-"));

    const store = new SupabaseDeletionStore({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });
    const customerData = new SupabaseCustomerDataStore({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });
    const auth = new SupabaseAuthAdminAdapter({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });
    const storage = new SupabaseStorageAdapter({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });
    const clock = new MutableClock(requestedAt);
    const alerts = new CollectingAlertSink();
    const ledger = new JsonlDeletionLedger(join(tempRoot, "ledger.jsonl"));
    const keys = new CustomerKeyRing();

    let authUserId: string | undefined;
    let bucketCreated = false;
    let requestCreated = false;

    try {
      const authUser = await post("/auth/v1/admin/users", {
        email,
        password,
        email_confirm: true,
      });
      expect(authUser.status).toBe(200);
      const authBody = (await authUser.json()) as { id?: string };
      authUserId = authBody.id;

      if (authUserId === undefined) {
        throw new Error("Auth user creation did not return an ID.");
      }

      const mappingResponse = await fetch(
        `${baseUrl}/rest/v1/customer_auth_identities?auth_user_id=eq.${authUserId}&select=customer_id`,
        { headers: headers() },
      );
      expect(mappingResponse.ok).toBe(true);
      const mappings = (await mappingResponse.json()) as Array<{ customer_id: string }>;

      if (mappings[0] === undefined) {
        throw new Error("Auth signup trigger did not create a customer mapping.");
      }

      customerId = asCustomerId(mappings[0].customer_id);
      objectPath = `customers/${customerId}/passport.pdf`;

      const link = await post("/rest/v1/shop_customer_links", {
        id: linkId,
        customer_id: customerId,
        tenant_id: tenantId,
        shop_id: shopId,
        status: "active",
      });
      expect(link.ok).toBe(true);

      const grant = await post("/rest/v1/shop_access_grants", {
        id: grantId,
        customer_id: customerId,
        tenant_id: tenantId,
        shop_id: shopId,
        purposes: ["profile.read", "documents.read"],
        status: "active",
      });
      expect(grant.ok).toBe(true);

      const version = await post("/rest/v1/customer_profile_versions", {
        id: profileVersionId,
        customer_id: customerId,
        version: 1,
        status: "verified",
        created_by: "staff",
        created_by_shop_customer_link_id: linkId,
      });
      expect(version.ok).toBe(true);

      const field = await post("/rest/v1/customer_profile_fields", {
        id: profileFieldId,
        customer_id: customerId,
        profile_version_id: profileVersionId,
        field_name: "full_name",
        field_value: "Synthetic Customer",
        source: "staff",
        status: "verified",
      });
      expect(field.ok).toBe(true);

      const document = await post("/rest/v1/customer_document_objects", {
        id: documentObjectId,
        customer_id: customerId,
        bucket,
        object_path: objectPath,
      });
      expect(document.ok).toBe(true);

      const bucketResponse = await post("/storage/v1/bucket", {
        id: bucket,
        name: bucket,
        public: false,
      });
      expect([200, 201, 409]).toContain(bucketResponse.status);
      bucketCreated = true;

      const upload = await fetch(`${baseUrl}/storage/v1/object/${bucket}/${objectPath}`, {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/pdf",
          "x-upsert": "true",
        },
        body: "synthetic passport",
      });
      expect(upload.ok).toBe(true);

      const request: CustomerDeletionRequest = {
        requestId,
        customerId,
        initiatedBy: "customer",
        initiatingTenantId: tenantId,
        initiatingShopId: shopId,
        state: "requested",
        requestedAt,
        deadlineAt,
        verificationStatus: "pending",
        backupStatus: "pending",
      };
      const job: CustomerDeletionJob = {
        jobId,
        requestId,
        customerId,
        state: "requested",
        attempt: 1,
        maxAttempts: 3,
        nextAttemptAt: requestedAt,
        createdAt: requestedAt,
        updatedAt: requestedAt,
      };
      const steps: CustomerDeletionStep[] = DELETION_STEP_ORDER.map((step) => ({
        requestId,
        step,
        status: "pending",
        attempt: 1,
        updatedAt: requestedAt,
      }));

      const created = await store.createRequest({
        request,
        job,
        steps,
        idempotencyKey: `e2e:${customerId}`,
      });
      expect(created.created).toBe(true);
      requestCreated = true;
      await ledger.record({ customerId, requestId, requestedAt, deadlineAt });

      const outcome = await runNextDeletionJob({
        store,
        customerData,
        auth,
        storage,
        accessBlock: new InMemoryAccessBlock(),
        cache: new InMemoryCache(),
        keys,
        hasher: new HmacCustomerReferenceHasher("e2e-tombstone-hmac-key-32-bytes!!!"),
        ledger,
        alerts,
        logger: createSafeLogger({
          service: "deletion-e2e",
          level: "debug",
          sink: { write: () => undefined },
        }),
        clock,
        workerId: "deletion-e2e-worker",
        policy: {
          retry: { baseDelayMs: 1_000, maxDelayMs: 8_000 },
          maxAttempts: 3,
          leaseMs: 60_000,
          storagePrefix: (id) => `customers/${id}/`,
          backup: {
            dailyBackupRetentionDays: 0,
            pitrEnabled: false,
            managedBackupSelectiveDelete: false,
          },
          requireAuthAbsence: true,
        },
      });

      expect(outcome.status).toBe("completed");
      expect((await customerData.verifyNoCustomerData(customerId)).total).toBe(0);
      expect(await storage.exists({ bucket, path: objectPath })).toBe(false);
      expect(await auth.isUserAbsent(asCustomerId(authUserId ?? ""))).toBe(true);

      const tombstone = await store.getTombstone(requestId);
      expect(tombstone).toBeDefined();
      expect(tombstone?.customerReferenceHash).toHaveLength(64);
      expect(await ledger.get(customerId)).toMatchObject({ state: "purged" });
      expect(await store.findRequestByCustomer(customerId)).toBeUndefined();

      const pending = await fetch(`${baseUrl}/rest/v1/rpc/customer_deletion_is_pending`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ p_customer_id: customerId }),
      });
      expect(await pending.json()).toBe(false);
    } finally {
      if (requestCreated) {
        await remove(`/rest/v1/customer_deletion_audit?request_id=eq.${requestId}`);
        await remove(`/rest/v1/customer_deletion_requests?id=eq.${requestId}`);
      }

      await post("/rest/v1/rpc/customer_deletion_purge", {
        p_customer_id: customerId,
      });

      if (authUserId !== undefined) {
        await remove(`/auth/v1/admin/users/${authUserId}`);
      }

      if (bucketCreated) {
        if (objectPath.length > 0 && (await storage.exists({ bucket, path: objectPath }))) {
          await storage.remove({ bucket, paths: [objectPath] });
        }

        await remove(`/storage/v1/bucket/${bucket}`);
      }

      await rm(tempRoot, { recursive: true, force: true });
      void publicKey;
    }
  }, 120_000);
});
