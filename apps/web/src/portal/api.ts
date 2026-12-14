import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import type {
  CustomerDocumentRecord,
  CustomerDocumentsResult,
  CustomerProfileRecord,
  PortalProfile,
  ProfileSaveResult,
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
