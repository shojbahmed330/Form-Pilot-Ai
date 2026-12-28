export type PortalActivity = {
  label: string;
  at: string;
};

export type PortalProfile = {
  customerId: string;
  status: string;
  createdAt: string;
  email: string;
  fields: Record<string, string>;
  profileVersion?: number;
  profileVersionId?: string;
  profileStatus?: string;
  profileVersionCount: number;
  documentCount: number;
  recentActivity: PortalActivity[];
};

export type ProfileSaveResult = {
  version: number;
  fieldCount: number;
};

export type CustomerProfileRecord = {
  customerId: string;
  status: string;
  createdAt: string;
  email: string;
  fields: Record<string, string>;
  profileVersion?: number;
  profileVersionId?: string;
  profileStatus?: string;
};

export type CustomerDocumentRecord = {
  id: string;
  createdAt: string;
};

export type CustomerDocumentsResult = {
  documents: CustomerDocumentRecord[];
  total: number;
};

export type VaultDocumentCategory = "passport" | "id_card" | "proof_of_address" | "cv" | "other";

export type VaultDocumentScanStatus = "pending" | "clean" | "suspicious" | "malicious" | "error";

export type VaultDocumentRecord = {
  id: string;
  category: VaultDocumentCategory;
  scope: string;
  reusable: boolean;
  status: string;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  currentVersion: {
    id: string;
    version: number;
    mimeType: string;
    sizeBytes: number;
    scanStatus: VaultDocumentScanStatus;
    source: string;
    createdAt: string;
  } | null;
};

export type VaultDocumentUploadResult = {
  documentId: string;
  documentVersionId: string;
  version: number;
  scanStatus: VaultDocumentScanStatus;
};

export const DOCUMENT_REQUEST_ITEM_STATUSES = [
  "missing",
  "uploaded",
  "validating",
  "scan_pending",
  "ready",
  "needs_replacement",
  "available",
  "unavailable",
  "ambiguous",
  "cancelled",
] as const;

export type DocumentRequestItemStatus = (typeof DOCUMENT_REQUEST_ITEM_STATUSES)[number];

export const DOCUMENT_REQUEST_STATUSES = [
  "open",
  "notified",
  "uploading",
  "validating",
  "scan_pending",
  "ready",
  "partially_ready",
  "expired",
  "cancelled",
] as const;

export type DocumentRequestStatus = (typeof DOCUMENT_REQUEST_STATUSES)[number];

export type DocumentRequestItemRecord = {
  id: string;
  requirementItemId: string;
  kind: string;
  key: string;
  label: string;
  status: DocumentRequestItemStatus;
  documentCategory?: VaultDocumentCategory;
  acceptedMimeTypes?: string[];
  maxSizeBytes?: number;
  formatHint?: string;
};

export type DocumentRequestRecord = {
  requestId: string;
  status: DocumentRequestStatus;
  expiresAt: string;
  applicationTitle?: string;
  applicationDestination?: string;
  items: DocumentRequestItemRecord[];
};

export type DocumentRequestRedeemResult =
  | { ok: true; request: DocumentRequestRecord }
  | { ok: false; reason: string };

export type DocumentRequestUploadResult = {
  requestId: string;
  status: DocumentRequestItemStatus;
};

export type AccessGrantRecord = {
  id: string;
  tenantId: string;
  purposes: string[];
  status: "active" | "revoked" | "expired" | string;
  grantedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
};

export type ConsentPurpose =
  | "document_storage"
  | "ai_extraction"
  | "ai_form_filling"
  | "external_submission"
  | "credential_handoff"
  | "analytics"
  | "marketing";

export type ConsentPolicyRecord = {
  id: string;
  purpose: ConsentPurpose;
  version: string;
  locale: string;
  title: string;
  textMd: string;
  textHash: string;
  effectiveFrom: string;
  retiredAt: string | null;
};

export type CustomerConsentRecord = {
  id: string;
  tenantId: string;
  purpose: ConsentPurpose;
  status: "granted" | "revoked" | "expired";
  policyVersionId: string;
  grantedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
};

export type CustomerActivityRecord = {
  occurredAt: string;
  eventType: string;
  sourceId: string | null;
  title: string;
  description: string;
};

export type CustomerNotificationRecord = {
  id: string;
  kind: string;
  title: string;
  body: string;
  sourceType: string | null;
  sourceId: string | null;
  readAt: string | null;
  createdAt: string;
};

export type CustomerApplicationRecord = {
  id: string;
  title: string;
  destinationName: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
};

export type ApplicationStatusHistoryRecord = {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  actorType: string;
  createdAt: string;
};
