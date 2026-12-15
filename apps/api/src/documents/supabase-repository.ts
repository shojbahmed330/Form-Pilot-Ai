import type {
  DocumentAccessRecord,
  DocumentAccessRepository,
  DocumentScanStatus,
  DocumentStatus,
  StaffDocumentAccessContext,
} from "./access.js";
import { SupabaseRestClient, type SupabaseServerConfig } from "./supabase-rest.js";

type DocumentRow = {
  id: string;
  customer_id: string;
  status: string;
  current_version_id: string | null;
};

type VersionRow = {
  id: string;
  scan_status: string;
  storage_bucket: string;
  storage_path: string;
  clean_storage_bucket: string | null;
  clean_storage_path: string | null;
};

const DOCUMENT_STATUSES: readonly DocumentStatus[] = [
  "active",
  "expired",
  "superseded",
  "revoked",
  "purged",
];

const SCAN_STATUSES: readonly DocumentScanStatus[] = [
  "pending",
  "clean",
  "suspicious",
  "malicious",
  "error",
];

/**
 * Server-side document access repository. It uses the service-role key so the
 * API can resolve a document and its current version without a second client
 * round-trip, but every authorization decision is explicit: customer ownership
 * for customers and the trusted document_staff_can_read RPC for staff.
 */
export class SupabaseDocumentAccessRepository implements DocumentAccessRepository {
  private readonly client: SupabaseRestClient;

  constructor(config: SupabaseServerConfig) {
    this.client = new SupabaseRestClient(config);
  }

  async findDocument(documentId: string): Promise<DocumentAccessRecord | undefined> {
    const documents = await this.client.json<DocumentRow[]>(
      `/rest/v1/customer_documents?${query({
        id: `eq.${documentId}`,
        select: "id,customer_id,status,current_version_id",
        limit: "1",
      })}`,
    );
    const document = documents[0];

    if (document === undefined) {
      return undefined;
    }

    const status = parseDocumentStatus(document.status);
    const record: DocumentAccessRecord = {
      documentId: document.id,
      customerId: document.customer_id,
      status,
      scanStatus: "error",
      bucket: "",
      objectPath: "",
    };

    if (document.current_version_id === null) {
      return record;
    }

    const versions = await this.client.json<VersionRow[]>(
      `/rest/v1/customer_document_versions?${query({
        id: `eq.${document.current_version_id}`,
        select:
          "id,scan_status,storage_bucket,storage_path,clean_storage_bucket,clean_storage_path",
        limit: "1",
      })}`,
    );
    const version = versions[0];

    if (version === undefined) {
      return record;
    }

    const scanStatus = parseScanStatus(version.scan_status);
    const cleanReady =
      scanStatus === "clean" &&
      isNonEmpty(version.clean_storage_bucket) &&
      isNonEmpty(version.clean_storage_path);

    return {
      ...record,
      // A clean row without a clean bucket/path is malformed; fail closed
      // rather than issuing a URL for the quarantine object.
      scanStatus: scanStatus === "clean" && !cleanReady ? "error" : scanStatus,
      bucket: cleanReady ? version.clean_storage_bucket! : version.storage_bucket,
      objectPath: cleanReady ? version.clean_storage_path! : version.storage_path,
    };
  }

  async isDeletionPending(customerId: string): Promise<boolean> {
    const rows = await this.client.json<{ id: string }[]>(
      `/rest/v1/customer_deletion_requests?${query({
        customer_id: `eq.${customerId}`,
        select: "id",
        limit: "1",
      })}`,
    );

    return rows.length > 0;
  }

  async isCustomerDeleted(customerId: string): Promise<boolean> {
    const rows = await this.client.json<{ status: string }[]>(
      `/rest/v1/customer_identities?${query({
        id: `eq.${customerId}`,
        select: "status",
        limit: "1",
      })}`,
    );
    const row = rows[0];

    return row === undefined || row.status !== "active";
  }

  async canStaffReadDocument(input: StaffDocumentAccessContext): Promise<boolean> {
    const result = await this.client.json<unknown>("/rest/v1/rpc/document_staff_can_read", {
      method: "POST",
      body: JSON.stringify({
        p_customer_id: input.customerId,
        p_auth_user_id: input.authUserId,
        p_organization_id: input.tenantId,
      }),
    });

    if (typeof result !== "boolean") {
      throw new Error("Staff document access check returned an invalid response.");
    }

    return result;
  }
}

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function parseDocumentStatus(value: string): DocumentStatus {
  return DOCUMENT_STATUSES.includes(value as DocumentStatus) ? (value as DocumentStatus) : "purged";
}

function parseScanStatus(value: string): DocumentScanStatus {
  return SCAN_STATUSES.includes(value as DocumentScanStatus)
    ? (value as DocumentScanStatus)
    : "error";
}

function isNonEmpty(value: string | null): value is string {
  return value !== null && value.trim().length > 0;
}
