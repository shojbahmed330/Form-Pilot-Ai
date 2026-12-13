import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeDeletionDeadline } from "@formpilot/shared/customer-deletion";
import {
  asCustomerId,
  asDeletionRequestId,
  asShopId,
  asTenantId,
} from "@formpilot/shared/domain-ids";
import { JsonlDeletionLedger } from "./ledger.js";
import { replayDeletionLedger } from "./restore-protection.js";
import { SupabaseAuthAdminAdapter } from "./supabase-auth.js";
import { SupabaseCustomerDataStore } from "./supabase-database.js";
import { SupabaseDeletionStore } from "./supabase-deletion-store.js";
import { CollectingAlertSink, MutableClock } from "./testing/in-memory-adapters.js";

const localUrl = process.env.SUPABASE_LOCAL_URL;
const serviceRoleKey = process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY;
const canRunLocal = Boolean(localUrl && serviceRoleKey);

describe.skipIf(!canRunLocal)("local restore replay integration", () => {
  const baseUrl = localUrl ?? "";
  const serviceKey = serviceRoleKey ?? "";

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

  it("reinstalls the block, purges restored rows, and marks the ledger purged", async () => {
    const customerId = asCustomerId(randomUUID());
    const tenantId = asTenantId(randomUUID());
    const shopId = asShopId(randomUUID());
    const requestId = asDeletionRequestId(randomUUID());
    const linkId = randomUUID();
    const grantId = randomUUID();
    const versionId = randomUUID();
    const fieldId = randomUUID();
    const requestedAt = new Date().toISOString();
    const deadlineAt = computeDeletionDeadline(requestedAt);
    const tempRoot = await mkdtemp(join(tmpdir(), "formpilot-restore-gate-"));
    const ledger = new JsonlDeletionLedger(join(tempRoot, "ledger.jsonl"));
    const clock = new MutableClock(requestedAt);
    const alerts = new CollectingAlertSink();
    const store = new SupabaseDeletionStore({ url: baseUrl, serviceRoleKey: serviceKey });
    const customerData = new SupabaseCustomerDataStore({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });
    const auth = new SupabaseAuthAdminAdapter({ url: baseUrl, serviceRoleKey: serviceKey });

    try {
      expect(
        (
          await post("/rest/v1/customer_identities", {
            id: customerId,
            status: "active",
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await post("/rest/v1/shop_customer_links", {
            id: linkId,
            customer_id: customerId,
            tenant_id: tenantId,
            shop_id: shopId,
            status: "active",
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await post("/rest/v1/shop_access_grants", {
            id: grantId,
            customer_id: customerId,
            tenant_id: tenantId,
            shop_id: shopId,
            purposes: ["documents.read"],
            status: "active",
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await post("/rest/v1/customer_profile_versions", {
            id: versionId,
            customer_id: customerId,
            version: 1,
            status: "verified",
            created_by: "staff",
            created_by_shop_customer_link_id: linkId,
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await post("/rest/v1/customer_profile_fields", {
            id: fieldId,
            customer_id: customerId,
            profile_version_id: versionId,
            field_name: "full_name",
            field_value: "Synthetic Restore Customer",
            source: "staff",
            status: "verified",
          })
        ).ok,
      ).toBe(true);

      await ledger.record({ customerId, requestId, requestedAt, deadlineAt });

      const first = await replayDeletionLedger({
        ledger,
        store,
        customerData,
        auth,
        alerts,
        clock,
      });

      expect(first).toMatchObject({ scanned: 1, blocked: 1, purged: 1, failed: [] });
      expect((await customerData.verifyNoCustomerData(customerId)).total).toBe(0);
      expect(await ledger.get(customerId)).toMatchObject({ state: "purged" });
      expect(await store.findRequestByCustomer(customerId)).toMatchObject({
        requestId,
        state: "requested",
      });

      const second = await replayDeletionLedger({
        ledger,
        store,
        customerData,
        auth,
        alerts,
        clock,
      });

      expect(second.failed).toHaveLength(0);
      expect(await store.findRequestByCustomer(customerId)).toBeDefined();
    } finally {
      await remove(`/rest/v1/customer_deletion_audit?request_id=eq.${requestId}`);
      await remove(`/rest/v1/customer_deletion_requests?id=eq.${requestId}`);
      await rm(tempRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
