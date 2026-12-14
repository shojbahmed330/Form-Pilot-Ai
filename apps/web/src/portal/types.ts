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
