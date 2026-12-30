import type {} from "../../../api/src/types/fastify.js";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalJWKSet } from "jose";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../../api/src/app.js";
import { DocumentUploadService } from "../../../api/src/documents/upload-service.js";
import type { DocumentStorageAdapter } from "../../../api/src/documents/storage-runtime.js";
import { createLiveOrchestratorAdapters } from "../../../api/src/orchestrator/live-adapters.js";
import { InMemoryJobSignalPublisher } from "../../../api/src/queue/job-signal.js";
import {
  createJobTokenIssuer,
  parseEd25519PrivateKeyPem,
} from "../../../api/src/workers/job-token-issuer.js";
import { WorkerApiService } from "../../../api/src/workers/service.js";
import { createJobTokenVerifier } from "../runtime/job-token-core.js";
import { processVaultScanJob } from "../vault/scan-worker.js";
import { createDocumentPipelineProcessor, type WorkerAiInputs } from "./document-pipeline.js";
import { AiWorkerError } from "./errors.js";
import { createHttpAiWorkerApiClient } from "./http-ai-worker-api.js";
import { AiWorkerLoop } from "./job-loop.js";
import type {
  OpenRouterVisionInvocation,
  OpenRouterVisionProvider,
  OpenRouterVisionResult,
} from "./openrouter-vision.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const customerAuthUserId = "33333333-3333-4333-8333-333333333333";
const applicationId = "44444444-4444-4444-8444-444444444444";
const automationJobId = "55555555-5555-4555-8555-555555555555";
const requirementSetId = "66666666-6666-4666-8666-666666666666";
const policyVersionId = "77777777-7777-4777-8777-777777777777";
const grantConsentId = "88888888-8888-4888-8888-888888888888";
const workerApiToken = "synthetic-worker-api-token-0123456789abcdef";
const serviceRoleKey = "synthetic-service-role-key-1234567890";
const supabaseUrl = "https://project.supabase.test";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type StoredObject = { bytes: Buffer; contentType: string };

type AiJobRow = {
  id: string;
  tenant_id: string;
  customer_id: string;
  application_id: string;
  automation_job_id: string | null;
  job_type: "ai_extract" | "ai_map";
  status: string;
  idempotency_key: string;
  input_refs: Record<string, unknown>;
  output_refs: Record<string, unknown>;
  attempt: number;
  max_attempts: number;
  authorization_version: number;
  next_run_at: string;
  lease_id: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  error_code: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
};

function parseQuery(url: URL): { path: string; params: URLSearchParams } {
  return { path: url.pathname, params: url.searchParams };
}

function matchEq(params: URLSearchParams, key: string, actual: unknown): boolean {
  const raw = params.get(key);
  if (raw === null) return true;
  if (raw.startsWith("eq.")) return String(actual) === raw.slice(3);
  if (raw.startsWith("in.(") && raw.endsWith(")")) {
    const values = raw.slice(4, -1).split(",");
    return values.includes(String(actual));
  }
  if (raw === "not.is.null") return actual !== null && actual !== undefined;
  if (raw === "is.null") return actual === null || actual === undefined;
  return true;
}

describe("local background pipeline E2E (upload, scan, background AI, retry, audit, notification)", () => {
  it("runs the 14-stage local pipeline end-to-end through API mediation", async () => {
    const storage = new Map<string, StoredObject>();
    const signals = new InMemoryJobSignalPublisher();
    const nowIso = () => new Date().toISOString();
    const db = {
      documents: [] as Array<Record<string, unknown>>,
      versions: [] as Array<Record<string, unknown>>,
      applicationFields: [] as Array<Record<string, unknown>>,
      customerNotifications: [] as Array<Record<string, unknown>>,
      organizationAuditEvents: [] as Array<Record<string, unknown>>,
      aiRuns: [] as Array<Record<string, unknown>>,
      aiJobs: [] as AiJobRow[],
      automationStages: [] as Array<Record<string, unknown>>,
      automationEvents: [] as Array<Record<string, unknown>>,
      automationJob: {
        id: automationJobId,
        tenant_id: tenantId,
        customer_id: customerId,
        application_id: applicationId,
        status: "filling",
        attempt: 1,
        max_attempts: 5,
        cost_budget_cents: 500,
        cost_spent_cents: 0,
        pause_reason: null as string | null,
        error_code: null as string | null,
      },
      replays: new Set<string>(),
    };
    const consentIdFor = (purpose: string): string => {
      if (purpose === "ai_extraction") return "99999999-9999-4999-8999-999999999999";
      if (purpose === "ai_form_filling") return "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      return grantConsentId;
    };

    const storageKey = (bucket: string, path: string) => `${bucket}/${path}`;
    const storageAdapter: DocumentStorageAdapter = {
      async upload(input) {
        storage.set(storageKey(input.bucket, input.path), {
          bytes: Buffer.from(input.bytes),
          contentType: input.contentType,
        });
      },
      async download(input) {
        const entry = storage.get(storageKey(input.bucket, input.path));
        if (entry === undefined) throw new Error("not found");
        return { bytes: entry.bytes, contentType: entry.contentType };
      },
      async remove(input) {
        storage.delete(storageKey(input.bucket, input.path));
      },
      async createReadSignedUrl() {
        return { url: "https://local.invalid/signed", expiresAt: nowIso() };
      },
    };

    const dbFetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const url = new URL(String(input));
      const { path, params } = parseQuery(url);
      const method = init.method ?? "GET";
      const body =
        typeof init.body === "string" && init.body.length > 0
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : {};

      if (path === "/rest/v1/customer_identities" && method === "GET") {
        return jsonResponse([{ id: customerId, status: "active" }]);
      }
      if (path === "/rest/v1/customer_deletion_requests" && method === "GET") {
        return jsonResponse([]);
      }
      if (path === "/rest/v1/consents" && method === "GET") {
        const purpose = (params.get("purpose") ?? "").replace("eq.", "");
        return jsonResponse([{ tenant_id: tenantId, purpose: purpose || "document_storage" }]);
      }
      if (path === "/rest/v1/rpc/consent_check" && method === "POST") {
        const purpose = String(body.p_purpose ?? "");
        return jsonResponse({
          allowed: true,
          reason: "active",
          consent_id: consentIdFor(purpose),
          policy_version_id: policyVersionId,
        });
      }
      if (path === "/rest/v1/rpc/service_customer_register_document_version") {
        const documentId = randomUUID();
        const versionId = randomUUID();
        const version = {
          id: versionId,
          document_id: documentId,
          customer_id: body.p_customer_id,
          version: 1,
          scan_status: "pending",
          mime_type: body.p_mime_type,
          size_bytes: body.p_size_bytes,
          sha256: body.p_sha256,
          storage_bucket: "customer-document-quarantine",
          storage_path: body.p_storage_path,
          clean_storage_bucket: null,
          clean_storage_path: null,
          uploaded_by_auth_user_id: body.p_auth_user_id,
        };
        db.documents.push({
          id: documentId,
          customer_id: body.p_customer_id,
          category: body.p_category,
          status: "active",
          current_version_id: versionId,
        });
        db.versions.push(version);
        return jsonResponse({
          document_id: documentId,
          document_version_id: versionId,
          version: 1,
          scan_status: "pending",
          storage_bucket: "customer-document-quarantine",
          storage_path: body.p_storage_path,
        });
      }
      if (path === "/rest/v1/customer_documents" && method === "GET") {
        const rows = db.documents.filter(
          (row) =>
            matchEq(params, "id", row.id) &&
            matchEq(params, "customer_id", row.customer_id) &&
            matchEq(params, "status", row.status) &&
            matchEq(params, "category", row.category),
        );
        return jsonResponse(rows);
      }
      if (path === "/rest/v1/customer_document_versions" && method === "GET") {
        const rows = db.versions.filter(
          (row) =>
            matchEq(params, "id", row.id) &&
            matchEq(params, "customer_id", row.customer_id) &&
            matchEq(params, "scan_status", row.scan_status) &&
            matchEq(params, "clean_storage_bucket", row.clean_storage_bucket) &&
            matchEq(params, "clean_storage_path", row.clean_storage_path),
        );
        return jsonResponse(rows);
      }
      if (path === "/rest/v1/rpc/ai_worker_job_enqueue" && method === "POST") {
        const key = String(body.p_idempotency_key);
        const existing = db.aiJobs.find(
          (job) => job.tenant_id === body.p_tenant_id && job.idempotency_key === key,
        );
        if (existing !== undefined) {
          return jsonResponse({ ...existing, created: false });
        }
        const row: AiJobRow = {
          id: randomUUID(),
          tenant_id: String(body.p_tenant_id),
          customer_id: String(body.p_customer_id),
          application_id: String(body.p_application_id),
          automation_job_id:
            typeof body.p_automation_job_id === "string" ? body.p_automation_job_id : null,
          job_type: body.p_job_type as AiJobRow["job_type"],
          status: "queued",
          idempotency_key: key,
          input_refs: (body.p_input_refs ?? {}) as Record<string, unknown>,
          output_refs: {},
          attempt: 0,
          max_attempts: Number(body.p_max_attempts ?? 3),
          authorization_version: 1,
          next_run_at: new Date(0).toISOString(),
          lease_id: null,
          lease_owner: null,
          lease_expires_at: null,
          error_code: null,
          created_at: nowIso(),
          updated_at: nowIso(),
          started_at: null,
          finished_at: null,
        };
        db.aiJobs.push(row);
        db.automationEvents.push({
          job_id: row.automation_job_id,
          tenant_id: row.tenant_id,
          event: "ai_job_enqueued",
          metadata: { ai_job_id: row.id, job_type: row.job_type },
        });
        return jsonResponse({ ...row, created: true });
      }
      if (path === "/rest/v1/rpc/ai_worker_job_claim" && method === "POST") {
        const candidate = db.aiJobs.find(
          (job) => job.status === "queued" && Date.parse(job.next_run_at) <= Date.now(),
        );
        if (candidate === undefined) return jsonResponse(null);
        candidate.status = "leased";
        candidate.attempt += 1;
        candidate.lease_id = randomUUID();
        candidate.lease_owner = String(body.p_worker_id);
        candidate.lease_expires_at = new Date(Date.now() + 120_000).toISOString();
        candidate.started_at = candidate.started_at ?? nowIso();
        candidate.error_code = null;
        db.automationEvents.push({
          job_id: candidate.automation_job_id,
          tenant_id: candidate.tenant_id,
          event: "ai_job_claimed",
          metadata: { ai_job_id: candidate.id, attempt: candidate.attempt },
        });
        return jsonResponse(candidate);
      }
      if (path === "/rest/v1/ai_worker_jobs" && method === "GET") {
        const rows = db.aiJobs.filter(
          (job) =>
            matchEq(params, "id", job.id) &&
            matchEq(params, "tenant_id", job.tenant_id) &&
            matchEq(params, "customer_id", job.customer_id) &&
            matchEq(params, "application_id", job.application_id) &&
            matchEq(params, "lease_id", job.lease_id) &&
            matchEq(params, "lease_owner", job.lease_owner),
        );
        if (params.get("select") === "input_refs") {
          return jsonResponse(rows.map((row) => ({ input_refs: row.input_refs })));
        }
        if (params.get("select") === "authorization_version,status,error_code") {
          return jsonResponse(
            rows.map((row) => ({
              authorization_version: row.authorization_version,
              status: row.status,
              error_code: row.error_code,
            })),
          );
        }
        return jsonResponse(rows);
      }
      if (path === "/rest/v1/rpc/ai_worker_job_record_result" && method === "POST") {
        const job = db.aiJobs.find(
          (row) =>
            row.id === body.p_job_id &&
            row.lease_id === body.p_lease_id &&
            row.lease_owner === body.p_worker_id &&
            row.status === "leased",
        );
        if (job === undefined) return jsonResponse({ message: "lease invalid" }, 400);
        job.output_refs = (body.p_output_refs ?? {}) as Record<string, unknown>;
        return jsonResponse(job);
      }
      if (path === "/rest/v1/rpc/ai_worker_job_retry" && method === "POST") {
        const job = db.aiJobs.find(
          (row) =>
            row.id === body.p_job_id &&
            row.lease_id === body.p_lease_id &&
            row.lease_owner === body.p_worker_id &&
            row.status === "leased",
        );
        if (job === undefined) return jsonResponse({ message: "lease invalid" }, 400);
        const delay = Number(body.p_delay_ms ?? 0);
        if (job.attempt >= job.max_attempts) {
          job.status = "failed";
          job.error_code = String(body.p_error_code);
          job.finished_at = nowIso();
        } else {
          job.status = "queued";
          job.error_code = String(body.p_error_code);
          job.next_run_at = new Date(Date.now() + delay).toISOString();
        }
        job.lease_id = null;
        job.lease_owner = null;
        job.lease_expires_at = null;
        db.automationEvents.push({
          job_id: job.automation_job_id,
          tenant_id: job.tenant_id,
          event: job.status === "failed" ? "ai_job_failed" : "ai_job_retry",
          metadata: {
            ai_job_id: job.id,
            attempt: job.attempt,
            error_code: job.error_code,
          },
        });
        return jsonResponse(job);
      }
      if (path === "/rest/v1/rpc/ai_worker_job_complete" && method === "POST") {
        const job = db.aiJobs.find(
          (row) =>
            row.id === body.p_job_id &&
            row.lease_id === body.p_lease_id &&
            row.lease_owner === body.p_worker_id &&
            row.status === "leased",
        );
        if (job === undefined) return jsonResponse({ message: "lease invalid" }, 400);
        job.status = "succeeded";
        job.lease_id = null;
        job.lease_owner = null;
        job.lease_expires_at = null;
        job.finished_at = nowIso();
        db.automationEvents.push({
          job_id: job.automation_job_id,
          tenant_id: job.tenant_id,
          event: "ai_job_succeeded",
          metadata: { ai_job_id: job.id, attempt: job.attempt },
        });
        return jsonResponse(job);
      }
      if (path === "/rest/v1/rpc/ai_worker_job_fail" && method === "POST") {
        const job = db.aiJobs.find(
          (row) =>
            row.id === body.p_job_id &&
            row.lease_id === body.p_lease_id &&
            row.lease_owner === body.p_worker_id &&
            row.status === "leased",
        );
        if (job === undefined) return jsonResponse({ message: "lease invalid" }, 400);
        job.status = "failed";
        job.error_code = String(body.p_error_code);
        job.lease_id = null;
        job.lease_owner = null;
        job.lease_expires_at = null;
        job.finished_at = nowIso();
        return jsonResponse(job);
      }
      if (path === "/rest/v1/rpc/ai_worker_job_cancel" && method === "POST") {
        const job = db.aiJobs.find((row) => row.id === body.p_job_id && row.status === "leased");
        if (job === undefined) return jsonResponse({ message: "not cancellable" }, 400);
        job.status = "cancelled";
        job.lease_id = null;
        job.lease_owner = null;
        job.lease_expires_at = null;
        return jsonResponse(job);
      }
      if (path === "/rest/v1/rpc/ai_run_record" && method === "POST") {
        const row = {
          ...body,
          id: randomUUID(),
          created_at: nowIso(),
        };
        db.aiRuns.push(row);
        return jsonResponse(row);
      }
      if (path === "/rest/v1/application_fields" && method === "POST") {
        const rows = Array.isArray(body) ? body : [body];
        for (const raw of rows as Array<Record<string, unknown>>) {
          const existing = db.applicationFields.find(
            (row) => row.application_id === raw.application_id && row.field_key === raw.field_key,
          );
          if (existing !== undefined) Object.assign(existing, raw);
          else db.applicationFields.push({ ...raw });
        }
        return new Response("", { status: 201 });
      }
      if (path === "/rest/v1/customer_notifications" && method === "POST") {
        db.customerNotifications.push(body);
        return new Response("", { status: 201 });
      }
      if (path === "/rest/v1/organization_audit_events" && method === "POST") {
        db.organizationAuditEvents.push(body);
        return new Response("", { status: 201 });
      }
      if (path === "/rest/v1/rpc/automation_job_transition" && method === "POST") {
        if (body.p_job_id !== db.automationJob.id) {
          return jsonResponse({ message: "automation_job_not_found" }, 400);
        }
        if (db.automationJob.status !== body.p_expected_status) {
          return jsonResponse({ message: "automation_job_status_conflict" }, 400);
        }
        db.automationJob.status = String(body.p_next_status);
        const patch = (body.p_patch ?? {}) as Record<string, unknown>;
        if (typeof patch.pause_reason === "string")
          db.automationJob.pause_reason = patch.pause_reason;
        if (typeof patch.error_code === "string") db.automationJob.error_code = patch.error_code;
        if (typeof patch.cost_delta_cents === "number") {
          db.automationJob.cost_spent_cents += patch.cost_delta_cents;
        }
        if (typeof body.p_stage === "string") {
          const metadata = (body.p_metadata ?? {}) as Record<string, unknown>;
          db.automationStages.push({
            job_id: db.automationJob.id,
            stage: body.p_stage,
            status: metadata.stage_status ?? "succeeded",
            output_refs: metadata.output_refs ?? {},
            error_code: metadata.error_code ?? null,
          });
        }
        return jsonResponse(db.automationJob);
      }
      if (path === "/rest/v1/rpc/worker_job_token_consume_replay" && method === "POST") {
        const jti = String(body.p_jti_hash);
        const consumed = !db.replays.has(jti);
        db.replays.add(jti);
        return jsonResponse({ consumed });
      }
      return jsonResponse({ message: `unhandled ${method} ${url.pathname}` }, 404);
    };
    const dbTypeFetch = dbFetch as unknown as typeof fetch;

    // Stage 1: consent is active for document_storage and AI purposes.
    expect(consentIdFor("document_storage")).toBe(grantConsentId);

    // Stage 2-3: API-mediated upload writes private quarantine and registers pending version.
    const uploadService = new DocumentUploadService({
      supabase: { url: supabaseUrl, serviceRoleKey, fetchImpl: dbTypeFetch },
      storage: storageAdapter,
      // This synthetic pipeline test exercises the Vault scan worker path.
      scanEnabled: true,
    });
    const { privateKey } = generateKeyPairSync("ed25519");
    const issuer = createJobTokenIssuer({
      privateKey: parseEd25519PrivateKeyPem(
        privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
      ),
      kid: "e2e-key-1",
      ttlSeconds: 300,
    });
    const workerService = new WorkerApiService({
      supabase: { url: supabaseUrl, serviceRoleKey, fetchImpl: dbTypeFetch },
      issuer,
      loadObject: async ({ bucket, path }) => {
        const entry = storage.get(storageKey(bucket, path));
        if (entry === undefined) throw new Error("not found");
        return { bytes: entry.bytes, contentType: entry.contentType };
      },
    });
    const completionCalls: string[] = [];
    workerService.setAiCompletionHandler(async (input) => {
      completionCalls.push(input.nextStatus);
    });
    const app = buildApp({
      logger: false,
      sessionResolver: async () => ({
        type: "customer",
        userId: customerAuthUserId,
        tenantId,
        customerId,
      }),
      documentUpload: uploadService,
      workerApi: { service: workerService, issuer, workerApiToken },
    });
    const pdfBytes = Buffer.from("%PDF-1.7\nsynthetic passport 1234567890");
    const uploadResponse = await app.inject({
      method: "POST",
      url: "/v1/documents/upload",
      headers: {
        "content-type": "application/pdf",
        "x-document-category": "passport",
        "x-document-scope": "vault",
        "x-document-reusable": "true",
      },
      payload: pdfBytes,
    });
    expect(uploadResponse.statusCode).toBe(201);
    const uploaded = uploadResponse.json() as {
      documentId: string;
      documentVersionId: string;
      scanStatus: string;
      sha256: string;
    };
    expect(uploaded.scanStatus).toBe("pending");
    expect(uploaded.sha256).toBe(createHash("sha256").update(pdfBytes).digest("hex"));
    expect(db.versions).toHaveLength(1);
    const version = db.versions[0]!;
    expect(String(version.storage_path).startsWith(`${customerId}/`)).toBe(true);
    expect(
      storage.has(storageKey("customer-document-quarantine", String(version.storage_path))),
    ).toBe(true);

    // Stage 4: isolated ClamAV scan promotes only clean objects to the clean vault.
    const tempFiles: string[] = [];
    const scanResult = await processVaultScanJob(
      {
        jobId: randomUUID(),
        documentVersionId: uploaded.documentVersionId,
        customerId,
        sourceBucket: "customer-document-quarantine",
        sourcePath: String(version.storage_path),
        targetBucket: "customer-document-clean",
        targetPath: `${customerId}/clean/${uploaded.documentVersionId}.pdf`,
      },
      {
        scanner: {
          engine: "clamav-test",
          async scan() {
            return { status: "clean", engine: "clamav-test", checkedAt: nowIso() };
          },
        },
        storage: {
          async downloadToTemp(input) {
            const entry = storage.get(storageKey(input.bucket, input.path));
            if (entry === undefined) throw new Error("missing");
            const filePath = join(tmpdir(), `formpilot-e2e-${randomUUID()}.pdf`);
            await writeFile(filePath, entry.bytes);
            tempFiles.push(filePath);
            return { tempFilePath: filePath };
          },
          async promote(input) {
            const source = storage.get(storageKey(input.sourceBucket, input.sourcePath));
            if (source === undefined) throw new Error("missing");
            storage.set(storageKey(input.targetBucket, input.targetPath), source);
            storage.delete(storageKey(input.sourceBucket, input.sourcePath));
          },
          async cleanup(filePath) {
            await unlink(filePath).catch(() => undefined);
          },
        },
        store: {
          async markClean(input) {
            version.scan_status = "clean";
            version.clean_storage_bucket = input.cleanBucket;
            version.clean_storage_path = input.cleanPath;
          },
          async markBlocked() {
            throw new Error("unexpected blocked");
          },
          async markError() {
            throw new Error("unexpected scan error");
          },
        },
      },
    );
    expect(scanResult).toEqual({ status: "clean", promoted: true });
    expect(version.scan_status).toBe("clean");
    expect(
      storage.has(
        storageKey(
          "customer-document-clean",
          `${customerId}/clean/${uploaded.documentVersionId}.pdf`,
        ),
      ),
    ).toBe(true);
    for (const filePath of tempFiles) await unlink(filePath).catch(() => undefined);

    // Stage 5: orchestrator enqueues a durable background AI job and emits a wake-up signal.
    const documentRequestRepository = {
      async findRequirementSet() {
        return {
          requirementSetId,
          applicationId,
          customerId,
          version: 1,
          status: "validated",
          createdBy: "system:e2e",
          createdAt: nowIso(),
          integrationRevision: undefined,
          items: [
            {
              requirementId: randomUUID(),
              kind: "field",
              key: "full_name",
              label: "Full name",
              mandatory: true,
              sourceUrl: "https://registry.example/",
              sourceLocator: "e2e",
              sourceHash: "a".repeat(64),
              confidence: 1,
              origin: "explicit",
              discoveredAt: nowIso(),
            },
            {
              requirementId: randomUUID(),
              kind: "field",
              key: "email",
              label: "Email",
              mandatory: true,
              sourceUrl: "https://registry.example/",
              sourceLocator: "e2e",
              sourceHash: "a".repeat(64),
              confidence: 1,
              origin: "explicit",
              discoveredAt: nowIso(),
            },
            {
              requirementId: randomUUID(),
              kind: "field",
              key: "phone",
              label: "Phone",
              mandatory: true,
              sourceUrl: "https://registry.example/",
              sourceLocator: "e2e",
              sourceHash: "a".repeat(64),
              confidence: 1,
              origin: "explicit",
              discoveredAt: nowIso(),
            },
            {
              requirementId: randomUUID(),
              kind: "document",
              key: "passport_copy",
              label: "Passport copy",
              mandatory: true,
              sourceUrl: "https://registry.example/",
              sourceLocator: "e2e",
              sourceHash: "a".repeat(64),
              confidence: 1,
              origin: "explicit",
              discoveredAt: nowIso(),
              documentCategory: "passport",
              acceptedMimeTypes: ["application/pdf"],
            },
          ],
        };
      },
      async listProfileFields() {
        return [
          {
            field: "email",
            value: "synthetic@example.test",
            source: "customer",
            status: "verified",
          },
        ];
      },
    };
    const adapters = createLiveOrchestratorAdapters({
      supabase: { url: supabaseUrl, serviceRoleKey, fetchImpl: dbTypeFetch },
      documentRequestsRepository: documentRequestRepository as never,
      signalPublisher: signals,
    });
    const prepareInput = {
      tenantId,
      customerId,
      applicationId,
      jobId: automationJobId,
      requirementSetId,
      attempt: 1,
    };
    const firstPrepare = await adapters.aiFill.prepare(prepareInput);
    const secondPrepare = await adapters.aiFill.prepare(prepareInput);
    const aiJobId = firstPrepare.pending?.jobId;
    expect(aiJobId).toBeDefined();
    expect(secondPrepare.pending?.jobId).toBe(aiJobId);
    expect(db.aiJobs).toHaveLength(1);
    expect(signals.signals).toHaveLength(2);
    expect(signals.signals[0]).toMatchObject({
      kind: "ai_job_enqueued",
      jobId: aiJobId,
      tenantId,
      jobType: "ai_extract",
    });
    expect(db.aiJobs[0]!.input_refs).toMatchObject({
      documentVersionIds: [uploaded.documentVersionId],
      requirementSetId,
      targetFields: expect.arrayContaining([
        expect.objectContaining({ fieldKey: "phone", required: true }),
      ]),
    });

    // Simulate engine transition filling -> ai_processing after enqueue.
    db.automationJob.status = "ai_processing";

    // Stage 6: worker claims via API endpoints and receives authenticated context/token.
    const bridgeFetch = async (
      input: RequestInfo | URL,
      init: RequestInit = {},
    ): Promise<Response> => {
      const parsed = new URL(String(input));
      const headers: Record<string, string> = {};
      const provided = new Headers(init.headers);
      provided.forEach((value, key) => {
        headers[key] = value;
      });
      const injected = await app.inject({
        method: (init.method ?? "GET") as "GET" | "POST",
        url: `${parsed.pathname}${parsed.search}`,
        headers,
        ...(typeof init.body === "string" ? { payload: init.body } : {}),
      });
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(injected.headers)) {
        if (value !== undefined && key !== "content-length") {
          responseHeaders.set(key, Array.isArray(value) ? value.join(", ") : String(value));
        }
      }
      return new Response(injected.rawPayload, {
        status: injected.statusCode,
        headers: responseHeaders,
      });
    };
    const worker = {
      workerId: "ai-worker-e2e",
      pool: "ai" as const,
      instanceId: "instance-e2e-1",
      version: "0.1.0",
    };
    const workerClient = createHttpAiWorkerApiClient({
      baseUrl: "http://api.local",
      workerApiToken,
      worker,
      fetchImpl: bridgeFetch as unknown as typeof fetch,
    });
    const jwks = await workerClient.fetchJwks();
    const tokenVerifier = createJobTokenVerifier({
      jwks: createLocalJWKSet(jwks),
      replayStore: workerClient.replayStore,
      revocationProvider: workerClient.revocationProvider,
    });

    // Stage 7-10: OCR/extraction fails transiently first, then succeeds with
    // classification, mapping and schema validation.
    let extractAttempts = 0;
    const providerCalls: OpenRouterVisionInvocation[] = [];
    const providerResult = (output: unknown, tokenCount: number): OpenRouterVisionResult => ({
      provider: "openrouter",
      model: "deepseek/deepseek-v4.1-flash-1214",
      output,
      durationMs: 3,
      tokenCount,
      responseHash: "b".repeat(64),
    });
    const visionProvider: OpenRouterVisionProvider = {
      config: {
        enabled: true,
        provider: "openrouter",
        model: "deepseek/deepseek-v4.1-flash-1214",
        baseUrl: "https://openrouter.ai/api/v1",
        timeoutMs: 30_000,
        maxResponseBytes: 1_048_576,
        promptVersion: "e2e-v1",
      },
      async invoke(invocation) {
        providerCalls.push(invocation);
        if (invocation.operation === "extract_documents") {
          extractAttempts += 1;
          if (extractAttempts === 1) {
            throw new AiWorkerError("provider_failed", "Synthetic transient provider failure.", {
              retryable: true,
            });
          }
          return providerResult(
            {
              fields: [
                {
                  key: "full_name",
                  value: "Synthetic Student",
                  sourceDocumentVersionId: uploaded.documentVersionId,
                  sourceLocator: "image page 1",
                  confidence: 0.97,
                },
                {
                  key: "passport_number",
                  value: "P0000000",
                  sourceDocumentVersionId: uploaded.documentVersionId,
                  sourceLocator: "image page 1",
                  confidence: 0.95,
                },
              ],
            },
            120,
          );
        }
        return providerResult(
          {
            mappings: [
              { fieldKey: "full_name", sourceKey: "document_0_full_name", confidence: 0.96 },
              { fieldKey: "email", sourceKey: "profile_email", confidence: 0.92 },
            ],
          },
          80,
        );
      },
    };
    const stagesObserved: string[] = [];
    const processor = createDocumentPipelineProcessor({
      provider: visionProvider,
      loadInputs: (jobId) => workerClient.loadInputs(jobId) as Promise<WorkerAiInputs>,
      checkConsent: (input) => workerClient.checkConsent(input.jobId, input),
      loadDocument: (input) => workerClient.loadDocument(input.jobId, input.documentVersionId),
      recordAudit: (input) => workerClient.recordAudit(input.jobId, input.record),
      recordResult: (input) => workerClient.recordResult(input.jobId, input.leaseId, input.result),
      extractPdfText: async () => "",
      renderPdfImages: async () => ["aGVsbG8="],
      onStage: (stage) => stagesObserved.push(stage),
    });
    const logger = { info() {}, warn() {}, error() {} };
    const loop = new AiWorkerLoop({
      config: {
        worker,
        maxJobsPerCycle: 1,
        maxAttempts: 3,
        retryBaseMs: 0,
        retryMaxMs: 0,
        jobTimeoutMs: 10_000,
      },
      queue: workerClient.queue,
      contextBoundary: workerClient.contextBoundary,
      tokenVerifier,
      processor,
      logger,
    });

    // Stage 11: transient failure retries cleanly.
    const firstCycle = await loop.runOnce();
    expect(firstCycle).toEqual({ claimed: 1, completed: 0, retried: 1, failed: 0 });
    expect(db.aiJobs[0]!.attempt).toBe(1);
    expect(db.aiJobs[0]!.status).toBe("queued");
    expect(db.automationEvents.map((event) => event.event)).toContain("ai_job_retry");

    // Second cycle: claim attempt 2, OCR/classification/mapping/validation succeed.
    stagesObserved.length = 0;
    const secondCycle = await loop.runOnce();
    expect(secondCycle).toEqual({ claimed: 1, completed: 1, retried: 0, failed: 0 });
    expect(stagesObserved).toEqual([
      "document_preparing",
      "ocr",
      "classification",
      "mapping",
      "validation",
      "result_recorded",
    ]);
    expect(providerCalls.map((call) => call.operation)).toEqual([
      "extract_documents",
      "extract_documents",
      "map_fields",
    ]);
    expect(providerCalls[1]?.images?.[0]).toMatchObject({ mimeType: "image/png" });

    // Stage 12: durable job state, stage output and resumable automation status updated.
    expect(db.aiJobs[0]!.status).toBe("succeeded");
    expect(db.aiJobs[0]!.output_refs).toMatchObject({
      provider: "openrouter",
      fields_count: 2,
      needs_input: ["phone"],
      classification: [expect.objectContaining({ label: "passport" })],
    });
    expect(db.automationJob.status).toBe("awaiting_clarification");
    expect(db.automationJob.pause_reason).toBe("needs_input");
    expect(db.automationStages).toHaveLength(1);
    expect(db.automationStages[0]).toMatchObject({
      stage: "filling",
      output_refs: expect.objectContaining({ ai_job_id: aiJobId, needs_input_count: 1 }),
    });
    expect(db.automationEvents.map((event) => event.event)).toEqual(
      expect.arrayContaining([
        "ai_job_enqueued",
        "ai_job_claimed",
        "ai_job_retry",
        "ai_job_succeeded",
      ]),
    );
    expect(db.applicationFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field_key: "full_name",
          field_value: "Synthetic Student",
          source: "ai",
        }),
        expect.objectContaining({
          field_key: "email",
          field_value: "synthetic@example.test",
          source: "ai",
        }),
      ]),
    );

    // Stage 13: AI audit trail contains failed attempt + succeeded extract/map runs.
    expect(db.aiRuns.map((run) => [run.p_purpose, run.p_status])).toEqual([
      ["extract", "failed"],
      ["extract", "succeeded"],
      ["map", "succeeded"],
    ]);
    expect(db.aiRuns.every((run) => typeof run.p_consent_id === "string")).toBe(true);

    // Stage 14: notification and operator audit event recorded for needs_input.
    expect(db.customerNotifications).toEqual([
      expect.objectContaining({
        customer_id: customerId,
        kind: "application_status",
        title: "Customer input required",
      }),
    ]);
    expect(db.organizationAuditEvents).toEqual([
      expect.objectContaining({
        organization_id: tenantId,
        action: "automation_notification:needs_input",
        target_id: automationJobId,
      }),
    ]);
    expect(completionCalls).toEqual(["awaiting_clarification"]);

    const thirdCycle = await loop.runOnce();
    expect(thirdCycle).toEqual({ claimed: 0, completed: 0, retried: 0, failed: 0 });
    await app.close();
  });
});
