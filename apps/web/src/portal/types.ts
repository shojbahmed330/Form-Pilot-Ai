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

export type AccessGrantRecord = {
  id: string;
  purposes: string[];
  status: "active" | "revoked" | "expired" | string;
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
