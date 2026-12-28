import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import type {
  AccessGrantRecord,
  ApplicationStatusHistoryRecord,
  ConsentPolicyRecord,
  ConsentPurpose,
  CustomerActivityRecord,
  CustomerApplicationRecord,
  CustomerConsentRecord,
  CustomerDocumentRecord,
  CustomerDocumentsResult,
  CustomerNotificationRecord,
  CustomerProfileRecord,
  PortalProfile,
  ProfileSaveResult,
  VaultDocumentCategory,
  VaultDocumentRecord,
  VaultDocumentScanStatus,
  VaultDocumentUploadResult,
} from "./types";
import { toProfilePayload } from "./validation";

const AVATAR_BUCKET = "customer-avatars";
const AVATAR_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

export class PortalDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortalDataError";
  }
}

function requireClient(): SupabaseClient {
  if (supabase === null) {
    throw new PortalDataError("Supabase is not configured for this environment.");
  }

  return supabase;
}

function mapDataError(error: { message?: string }, fallback: string): string {
  const message = error.message?.toLowerCase() ?? "";

  if (message.includes("document_upload_token_invalid")) {
    return "This document request link is not valid for your account.";
  }

  if (message.includes("document_request_closed")) {
    return "This document request is no longer accepting uploads.";
  }

  if (message.includes("document_request_item_closed")) {
    return "This document has already been accepted for the request.";
  }

  if (message.includes("customer_deletion_pending")) {
    return "Your account is being deleted, so profile changes are blocked.";
  }

  if (message.includes("customer_not_active")) {
    return "Your account is not active. Contact support for help.";
  }

  if (message.includes("customer_auth_required")) {
    return "Your session could not be linked to a customer account. Please sign in again.";
  }

  if (message.includes("profile_field")) {
    return "One or more profile fields are invalid. Check the form and try again.";
  }

  if (message.includes("profile_fields_required")) {
    return "Add at least one profile detail before saving.";
  }

  if (message.includes("avatar_path")) {
    return "The avatar path is invalid.";
  }

  if (message.includes("policy_not_found") || message.includes("policy_not_active")) {
    return "This consent notice version is no longer active. Reload and review the current version.";
  }

  if (message.includes("not_authorized")) {
    return "This consent action is not available for your account.";
  }

  if (message.includes("deletion_pending")) {
    return "Your account is being deleted, so consent changes are blocked.";
  }

  if (message.includes("unauthenticated")) {
    return "Your session has expired. Please sign in again.";
  }

  return fallback;
}

export async function loadCustomerProfile(): Promise<CustomerProfileRecord> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const identityResult = await client
    .from("customer_identities")
    .select("id,status,created_at")
    .limit(1)
    .maybeSingle();

  if (identityResult.error !== null) {
    throw new PortalDataError(
      mapDataError(identityResult.error, "We could not load your customer account."),
    );
  }

  if (identityResult.data === null) {
    throw new PortalDataError(
      "Your customer profile is not ready yet. Sign out and sign in again, or contact support.",
    );
  }

  const identity = identityResult.data;
  const versionsResult = await client
    .from("customer_profile_versions")
    .select("id,version,status,created_at")
    .order("version", { ascending: false })
    .limit(1);

  if (versionsResult.error !== null) {
    throw new PortalDataError(
      mapDataError(versionsResult.error, "We could not load your profile."),
    );
  }

  const latestVersion = versionsResult.data?.[0];
  const fields: Record<string, string> = {};

  if (latestVersion !== undefined) {
    const fieldsResult = await client
      .from("customer_profile_fields")
      .select("field_name,field_value")
      .eq("profile_version_id", latestVersion.id)
      .order("field_name", { ascending: true });

    if (fieldsResult.error !== null) {
      throw new PortalDataError(
        mapDataError(fieldsResult.error, "We could not load your profile details."),
      );
    }

    for (const field of fieldsResult.data ?? []) {
      fields[field.field_name] = field.field_value;
    }
  }

  return {
    customerId: identity.id,
    status: identity.status,
    createdAt: identity.created_at,
    email: userData.user.email ?? "",
    fields,
    ...(latestVersion === undefined
      ? {}
      : {
          profileVersion: latestVersion.version,
          profileVersionId: latestVersion.id,
          profileStatus: latestVersion.status,
        }),
  };
}

export async function loadCustomerDocuments(): Promise<CustomerDocumentsResult> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const { data, error, count } = await client
    .from("customer_document_objects")
    .select("id,created_at", { count: "exact" })
    .order("created_at", { ascending: false });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not load your documents. Please try again."),
    );
  }

  const documents: CustomerDocumentRecord[] = (data ?? []).map((record) => ({
    id: record.id,
    createdAt: record.created_at,
  }));

  return {
    documents,
    total: count ?? documents.length,
  };
}

export const WORD_DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function resolveVaultFileMime(file: File): string | null {
  const declared = (file.type || "").trim().toLowerCase().split(";")[0] ?? "";
  if (
    declared === "application/pdf" ||
    declared === "image/jpeg" ||
    declared === "image/png" ||
    declared === WORD_DOCX_MIME
  ) {
    return declared;
  }
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".docx")) return WORD_DOCX_MIME;
  return null;
}

export function validateVaultUploadFile(file: File): string | null {
  const mime = resolveVaultFileMime(file);
  const maxBytes =
    mime === "application/pdf" || mime === WORD_DOCX_MIME
      ? 50 * 1024 * 1024
      : mime === "image/jpeg" || mime === "image/png"
        ? 30 * 1024 * 1024
        : null;

  if (maxBytes === null) {
    return "Choose a PDF, Word (.docx), JPEG, or PNG file.";
  }

  if (file.size <= 0) {
    return "Choose a non-empty file.";
  }

  if (file.size > maxBytes) {
    return mime === "application/pdf" || mime === WORD_DOCX_MIME
      ? "PDF and Word files must be 50 MB or smaller."
      : "Images must be 30 MB or smaller.";
  }

  return null;
}

export async function loadCustomerVaultDocuments(): Promise<VaultDocumentRecord[]> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const documentsResult = await client
    .from("customer_documents")
    .select("id,category,scope,reusable,status,expires_at,created_at,updated_at,current_version_id")
    .order("updated_at", { ascending: false });

  if (documentsResult.error !== null) {
    throw new PortalDataError(
      mapDataError(documentsResult.error, "We could not load your documents. Please try again."),
    );
  }

  const documents = documentsResult.data ?? [];

  if (documents.length === 0) return [];

  const documentIds = documents.map((document) => document.id);
  const versionsResult = await client
    .from("customer_document_versions")
    .select("id,document_id,version,mime_type,size_bytes,scan_status,source,created_at")
    .in("document_id", documentIds)
    .order("version", { ascending: false });

  if (versionsResult.error !== null) {
    throw new PortalDataError(
      mapDataError(versionsResult.error, "We could not load your documents. Please try again."),
    );
  }

  const versions = versionsResult.data ?? [];

  return documents.map((document) => {
    const current =
      versions.find(
        (version) =>
          version.document_id === document.id &&
          (document.current_version_id === null || version.id === document.current_version_id),
      ) ?? versions.find((version) => version.document_id === document.id);

    return {
      id: document.id,
      category: document.category as VaultDocumentCategory,
      scope: document.scope,
      reusable: document.reusable,
      status: document.status,
      expiresAt: document.expires_at ?? null,
      createdAt: document.created_at,
      updatedAt: document.updated_at,
      currentVersion:
        current === undefined
          ? null
          : {
              id: current.id,
              version: current.version,
              mimeType: current.mime_type,
              sizeBytes: current.size_bytes,
              scanStatus: current.scan_status as VaultDocumentScanStatus,
              source: current.source,
              createdAt: current.created_at,
            },
    };
  });
}

export async function uploadVaultDocument(
  file: File,
  category: VaultDocumentCategory,
  existingDocumentId: string | null = null,
): Promise<VaultDocumentUploadResult> {
  const fileError = validateVaultUploadFile(file);

  if (fileError !== null) {
    throw new PortalDataError(fileError);
  }

  const apiBaseRaw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (apiBaseRaw.length === 0) {
    throw new PortalDataError("Document upload API is not configured for this environment.");
  }
  let apiBaseUrl: URL;
  try {
    apiBaseUrl = new URL(apiBaseRaw);
  } catch {
    throw new PortalDataError("Document upload API URL is invalid.");
  }
  if (
    apiBaseUrl.protocol !== "https:" &&
    !(apiBaseUrl.protocol === "http:" && ["localhost", "127.0.0.1"].includes(apiBaseUrl.hostname))
  ) {
    throw new PortalDataError("Document upload API must use HTTPS.");
  }

  const client = requireClient();
  const { data: sessionData, error: sessionError } = await client.auth.getSession();

  if (sessionError !== null || sessionData.session === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${sessionData.session.access_token}`,
    "Content-Type": resolveVaultFileMime(file) ?? file.type,
    "x-document-category": category,
    "x-document-scope": "vault",
    "x-document-reusable": "true",
  };
  if (existingDocumentId !== null) {
    headers["x-document-id"] = existingDocumentId;
  }

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl.toString().replace(/\/+$/, "")}/v1/documents/upload`, {
      method: "POST",
      headers,
      body: file,
    });
  } catch {
    throw new PortalDataError("We could not reach the document upload API. Please try again.");
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const error =
      body !== null && typeof body === "object" && "error" in body
        ? (body as { error?: { code?: unknown; message?: unknown } }).error
        : undefined;
    const code = typeof error?.code === "string" ? error.code : "";
    if (code === "consent_required") {
      throw new PortalDataError(
        "Document storage consent is required before uploading documents. Please review Access & consent.",
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new PortalDataError("Your session is not authorized to upload documents.");
    }
    if (response.status === 413) {
      throw new PortalDataError("The document is larger than the allowed upload limit.");
    }
    if (code === "conflict") {
      throw new PortalDataError(
        "This document can no longer be replaced because the application was submitted.",
      );
    }
    throw new PortalDataError("We could not upload your document. Please try again.");
  }

  if (body === null || typeof body !== "object") {
    throw new PortalDataError("The document upload response was invalid.");
  }
  const record = body as Record<string, unknown>;
  if (
    typeof record.documentId !== "string" ||
    typeof record.documentVersionId !== "string" ||
    typeof record.version !== "number" ||
    typeof record.scanStatus !== "string"
  ) {
    throw new PortalDataError("The document upload response was invalid.");
  }

  return {
    documentId: record.documentId,
    documentVersionId: record.documentVersionId,
    version: record.version,
    scanStatus: record.scanStatus as VaultDocumentScanStatus,
  };
}

export async function loadCustomerDocumentCount(): Promise<number> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const { count, error } = await client
    .from("customer_document_objects")
    .select("id", { count: "exact", head: true });

  if (error !== null) {
    throw new PortalDataError(mapDataError(error, "We could not load your document count."));
  }

  return count ?? 0;
}

export async function loadCustomerAccessGrants(): Promise<AccessGrantRecord[]> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const { data, error } = await client
    .from("shop_access_grants")
    .select("id,tenant_id,purposes,status,granted_at,expires_at,revoked_at")
    .order("granted_at", { ascending: false });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not load your access grants. Please try again."),
    );
  }

  return (data ?? []).map((record) => ({
    id: record.id,
    tenantId: record.tenant_id,
    purposes: record.purposes ?? [],
    status: record.status,
    grantedAt: record.granted_at,
    expiresAt: record.expires_at ?? null,
    revokedAt: record.revoked_at ?? null,
  }));
}

const CONSENT_PURPOSES: readonly ConsentPurpose[] = [
  "document_storage",
  "ai_extraction",
  "ai_form_filling",
  "external_submission",
];

export async function loadCustomerVaultOrganizationId(): Promise<string> {
  const client = requireClient();
  const { data, error } = await client.rpc("customer_vault_organization_id");

  if (error !== null || typeof data !== "string" || !/^[0-9a-f-]{36}$/i.test(data)) {
    throw new PortalDataError(
      mapDataError(error ?? {}, "We could not load your vault consent settings. Please try again."),
    );
  }

  return data;
}

export async function loadCustomerBusinessDirectory(): Promise<
  Array<{ tenantId: string; organizationName: string }>
> {
  const client = requireClient();
  const { data, error } = await client.rpc("customer_list_business_directory");
  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not load your business access directory."),
    );
  }
  if (!Array.isArray(data)) return [];
  return data.flatMap((raw) => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
    const record = raw as Record<string, unknown>;
    if (typeof record.tenant_id !== "string") return [];
    return [
      {
        tenantId: record.tenant_id,
        organizationName:
          typeof record.organization_name === "string" && record.organization_name.trim().length > 0
            ? record.organization_name
            : `Business ${record.tenant_id.slice(0, 8)}`,
      },
    ];
  });
}

export async function loadConsentPolicies(): Promise<ConsentPolicyRecord[]> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const { data, error } = await client
    .from("consent_policies")
    .select("id,purpose,version,locale,title,text_md,text_hash,effective_from,retired_at")
    .in("purpose", [...CONSENT_PURPOSES])
    .order("effective_from", { ascending: false });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not load the consent notices. Please try again."),
    );
  }

  return (data ?? []).map((record) => ({
    id: record.id,
    purpose: record.purpose as ConsentPurpose,
    version: record.version,
    locale: record.locale,
    title: record.title,
    textMd: record.text_md,
    textHash: record.text_hash,
    effectiveFrom: record.effective_from,
    retiredAt: record.retired_at ?? null,
  }));
}

export async function loadCustomerConsents(): Promise<CustomerConsentRecord[]> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const { data, error } = await client
    .from("consents")
    .select("id,tenant_id,purpose,status,policy_version_id,granted_at,expires_at,revoked_at")
    .order("granted_at", { ascending: false });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not load your consent history. Please try again."),
    );
  }

  return (data ?? []).map((record) => ({
    id: record.id,
    tenantId: record.tenant_id,
    purpose: record.purpose as ConsentPurpose,
    status: record.status,
    policyVersionId: record.policy_version_id,
    grantedAt: record.granted_at,
    expiresAt: record.expires_at ?? null,
    revokedAt: record.revoked_at ?? null,
  }));
}

export async function grantCustomerConsent(
  tenantId: string,
  policyVersionId: string,
): Promise<{ consentId: string; purpose: ConsentPurpose }> {
  const client = requireClient();
  const { data, error } = await client.rpc("customer_consent_grant", {
    p_tenant_id: tenantId,
    p_policy_version_id: policyVersionId,
  });

  if (error !== null || data === null) {
    throw new PortalDataError(
      mapDataError(error ?? {}, "We could not record your consent. Please try again."),
    );
  }

  const record = data as Record<string, unknown>;

  if (record.ok !== true) {
    throw new PortalDataError(
      mapDataError(
        { message: typeof record.reason === "string" ? record.reason : "" },
        "We could not record your consent. Please try again.",
      ),
    );
  }

  return {
    consentId: String(record.consent_id),
    purpose: record.purpose as ConsentPurpose,
  };
}

export async function revokeCustomerConsent(consentId: string): Promise<void> {
  const client = requireClient();
  const { data, error } = await client.rpc("customer_consent_revoke", {
    p_consent_id: consentId,
  });

  if (error !== null || data === null) {
    throw new PortalDataError(
      mapDataError(error ?? {}, "We could not revoke your consent. Please try again."),
    );
  }

  const record = data as Record<string, unknown>;

  if (record.ok !== true) {
    throw new PortalDataError(
      mapDataError(
        { message: typeof record.reason === "string" ? record.reason : "" },
        "We could not revoke your consent. Please try again.",
      ),
    );
  }
}

export async function requestCustomerWebsiteSupport(input: {
  domain: string;
  url?: string;
  categoryKey?: string;
  countryCode?: string;
  reason: string;
}): Promise<{ requestId: string; status: string }> {
  const client = requireClient();
  const { data, error } = await client.rpc("customer_website_registry_request", {
    p_domain: input.domain,
    p_url: input.url ?? null,
    p_category_key: input.categoryKey ?? null,
    p_country_code: input.countryCode ?? null,
    p_reason: input.reason,
  });
  if (error !== null || data === null) {
    throw new PortalDataError(
      mapDataError(error ?? {}, "We could not submit the website request. Please try again."),
    );
  }
  const record = data as Record<string, unknown>;
  if (record.ok !== true) {
    const reason = typeof record.reason === "string" ? record.reason : "";
    if (reason === "invalid_domain") {
      throw new PortalDataError("Enter a valid domain, for example example.gov.bd.");
    }
    if (reason === "invalid_url") {
      throw new PortalDataError("The website URL must use HTTPS.");
    }
    if (reason === "invalid_category") {
      throw new PortalDataError("Choose a valid website category.");
    }
    if (reason === "invalid_country") {
      throw new PortalDataError("Country code must be two letters, for example BD.");
    }
    if (
      reason === "invalid_reason" ||
      reason === "deletion_pending" ||
      reason === "unauthenticated"
    ) {
      throw new PortalDataError(
        reason === "deletion_pending"
          ? "Your account is being deleted, so requests are blocked."
          : reason === "unauthenticated"
            ? "Your session has expired. Please sign in again."
            : "Describe the website request in 1-1000 characters.",
      );
    }
    throw new PortalDataError("We could not submit the website request. Please try again.");
  }
  return { requestId: String(record.request_id), status: String(record.status) };
}

export type AccountDeletionRequestResult = {
  created: boolean;
  requestId: string;
  deadlineAt: string;
};

export async function requestAccountDeletion(): Promise<AccountDeletionRequestResult> {
  const client = requireClient();
  const { data, error } = await client.rpc("customer_request_account_deletion");

  if (error !== null || data === null) {
    throw new PortalDataError(
      mapDataError(error ?? {}, "We could not start account deletion. Please try again."),
    );
  }

  const record = data as Record<string, unknown>;
  return {
    created: Boolean(record.created),
    requestId: String(record.request_id),
    deadlineAt: String(record.deadline_at),
  };
}

export async function revokeCustomerAccessGrant(grantId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("customer_revoke_access_grant", {
    p_grant_id: grantId,
  });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not revoke this access grant. Please try again."),
    );
  }
}

export async function loadCustomerActivity(): Promise<CustomerActivityRecord[]> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const { data, error } = await client
    .from("customer_activity")
    .select("occurred_at,event_type,source_id,title,description")
    .order("occurred_at", { ascending: false })
    .limit(50);

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not load your activity history. Please try again."),
    );
  }

  return (data ?? []).map((record) => ({
    occurredAt: record.occurred_at,
    eventType: record.event_type,
    sourceId: record.source_id ?? null,
    title: record.title,
    description: record.description ?? "",
  }));
}

export async function loadCustomerNotifications(): Promise<CustomerNotificationRecord[]> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const { data, error } = await client
    .from("customer_notifications")
    .select("id,kind,title,body,source_type,source_id,read_at,created_at")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not load your notifications. Please try again."),
    );
  }

  return (data ?? []).map((record) => ({
    id: record.id,
    kind: record.kind,
    title: record.title,
    body: record.body ?? "",
    sourceType: record.source_type ?? null,
    sourceId: record.source_id ?? null,
    readAt: record.read_at ?? null,
    createdAt: record.created_at,
  }));
}

export async function markCustomerNotificationRead(notificationId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("customer_mark_notification_read", {
    p_notification_id: notificationId,
  });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not update this notification. Please try again."),
    );
  }
}

export async function markAllCustomerNotificationsRead(): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("customer_mark_all_notifications_read");

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not update your notifications. Please try again."),
    );
  }
}

export async function loadCustomerApplications(): Promise<CustomerApplicationRecord[]> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const { data, error } = await client
    .from("applications")
    .select("id,title,destination_name,status,created_at,updated_at,submitted_at")
    .order("updated_at", { ascending: false });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not load your applications. Please try again."),
    );
  }

  return (data ?? []).map((record) => ({
    id: record.id,
    title: record.title,
    destinationName: record.destination_name,
    status: record.status,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    submittedAt: record.submitted_at ?? null,
  }));
}

export async function respondToApplicationApproval(
  applicationId: string,
  decision: "approved" | "changes_requested",
  note: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("customer_respond_application_approval", {
    p_application_id: applicationId,
    p_decision: decision,
    p_note: note,
  });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not record your approval decision. Please try again."),
    );
  }
}

export async function loadApplicationStatusHistory(
  applicationId: string,
): Promise<ApplicationStatusHistoryRecord[]> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const { data, error } = await client
    .from("application_status_history")
    .select("id,from_status,to_status,note,actor_type,created_at")
    .eq("application_id", applicationId)
    .order("created_at", { ascending: true });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not load the application history. Please try again."),
    );
  }

  return (data ?? []).map((record) => ({
    id: record.id,
    fromStatus: record.from_status ?? null,
    toStatus: record.to_status,
    note: record.note ?? null,
    actorType: record.actor_type,
    createdAt: record.created_at,
  }));
}

export async function loadPortalProfile(): Promise<PortalProfile> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new PortalDataError("Your session has expired. Please sign in again.");
  }

  const identityResult = await client
    .from("customer_identities")
    .select("id,status,created_at")
    .limit(1)
    .maybeSingle();

  if (identityResult.error !== null) {
    throw new PortalDataError(
      mapDataError(identityResult.error, "We could not load your customer account."),
    );
  }

  if (identityResult.data === null) {
    throw new PortalDataError(
      "Your customer profile is not ready yet. Sign out and sign in again, or contact support.",
    );
  }

  const identity = identityResult.data;
  const versionsResult = await client
    .from("customer_profile_versions")
    .select("id,version,status,created_at")
    .order("version", { ascending: false })
    .limit(1);

  if (versionsResult.error !== null) {
    throw new PortalDataError(
      mapDataError(versionsResult.error, "We could not load your profile."),
    );
  }

  const latestVersion = versionsResult.data?.[0];
  const fields: Record<string, string> = {};

  if (latestVersion !== undefined) {
    const fieldsResult = await client
      .from("customer_profile_fields")
      .select("field_name,field_value")
      .eq("profile_version_id", latestVersion.id)
      .order("field_name", { ascending: true });

    if (fieldsResult.error !== null) {
      throw new PortalDataError(
        mapDataError(fieldsResult.error, "We could not load your profile details."),
      );
    }

    for (const field of fieldsResult.data ?? []) {
      fields[field.field_name] = field.field_value;
    }
  }

  const [documentCountResult, versionCountResult, latestDocumentResult] = await Promise.all([
    client.from("customer_document_objects").select("id", { count: "exact", head: true }),
    client.from("customer_profile_versions").select("id", { count: "exact", head: true }),
    client
      .from("customer_document_objects")
      .select("created_at")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (documentCountResult.error !== null || versionCountResult.error !== null) {
    throw new PortalDataError("We could not load your account statistics.");
  }

  const recentActivity = [
    {
      label: "Account created",
      at: identity.created_at,
    },
    ...(latestVersion === undefined
      ? []
      : [
          {
            label: `Profile updated to version ${latestVersion.version}`,
            at: latestVersion.created_at,
          },
        ]),
    ...(latestDocumentResult.data === null
      ? []
      : [
          {
            label: "Document added to your account",
            at: latestDocumentResult.data.created_at,
          },
        ]),
  ].sort((left, right) => Date.parse(right.at) - Date.parse(left.at));

  return {
    customerId: identity.id,
    status: identity.status,
    createdAt: identity.created_at,
    email: userData.user.email ?? "",
    fields,
    ...(latestVersion === undefined
      ? {}
      : {
          profileVersion: latestVersion.version,
          profileVersionId: latestVersion.id,
          profileStatus: latestVersion.status,
        }),
    profileVersionCount: versionCountResult.count ?? 0,
    documentCount: documentCountResult.count ?? 0,
    recentActivity,
  };
}

export async function savePortalProfile(
  fields: Record<string, string>,
): Promise<ProfileSaveResult> {
  const client = requireClient();
  const payload = toProfilePayload(fields);

  if (payload.length === 0) {
    throw new PortalDataError("Add at least one profile detail before saving.");
  }

  const { data, error } = await client.rpc("customer_portal_save_profile", {
    p_fields: payload,
  });

  if (error !== null) {
    throw new PortalDataError(
      mapDataError(error, "We could not save your profile. Please try again."),
    );
  }

  const result = data as { version?: number; field_count?: number } | null;

  return {
    version: result?.version ?? 0,
    fieldCount: result?.field_count ?? payload.length,
  };
}

export async function uploadAvatar(file: File, customerId: string): Promise<string> {
  const client = requireClient();
  const extension = AVATAR_TYPES[file.type];

  if (extension === undefined) {
    throw new PortalDataError("Choose a JPG, PNG, or WebP image.");
  }

  if (file.size <= 0 || file.size > MAX_AVATAR_BYTES) {
    throw new PortalDataError("Choose an image smaller than 5 MB.");
  }

  if (!/^[0-9a-f-]{36}$/i.test(customerId)) {
    throw new PortalDataError("Your customer account is not ready for an avatar.");
  }

  const path = `${customerId}/avatar-${Date.now()}.${extension}`;
  const { error } = await client.storage.from(AVATAR_BUCKET).upload(path, file, {
    contentType: file.type,
    upsert: true,
  });

  if (error !== null) {
    throw new PortalDataError("We could not upload your avatar. Please try again.");
  }

  return path;
}

export async function removeAvatar(path: string): Promise<void> {
  if (supabase === null || path.trim().length === 0) return;
  await supabase.storage.from(AVATAR_BUCKET).remove([path]);
}

export async function getAvatarUrl(path: string | undefined): Promise<string | null> {
  if (supabase === null || path === undefined || path.trim().length === 0) {
    return null;
  }

  const { data, error } = await supabase.storage.from(AVATAR_BUCKET).createSignedUrl(path, 60 * 60);

  return error === null ? data.signedUrl : null;
}
