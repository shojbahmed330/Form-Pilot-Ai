import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../auth/context";
import {
  getAvatarUrl,
  loadCustomerProfile,
  PortalDataError,
  removeAvatar,
  savePortalProfile,
  uploadAvatar,
} from "../api";
import { Alert } from "../components/Alert";
import { Button } from "../components/Button";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalIcon } from "../components/PortalIcon";
import { PortalPageContainer } from "../components/PortalPageContainer";
import { ProfileCompletionCard } from "../components/ProfileCompletionCard";
import { ProfileField } from "../components/ProfileField";
import { ProfileForm } from "../components/ProfileForm";
import {
  calculateProfileCompletion,
  EMPTY_PROFILE,
  profileDisplayName,
  profileDraftFromFields,
  profileFieldsByGroup,
  profileFieldsForSave,
  profileInitials,
  validateProfileDraft,
  type ProfileDraft,
  type ProfileErrors,
  type ProfileFieldConfig,
  type ProfileFieldGroup,
  type ProfileFieldKey,
} from "../profile";
import type { CustomerProfileRecord } from "../types";
import { formatPortalDate } from "../validation";

type ProfileNotice = {
  variant: "success" | "info" | "error";
  title: string;
  message: string;
};

const helpItems = [
  {
    title: "Accurate personal details",
    description: "Correct information helps applications be prepared without avoidable delays.",
  },
  {
    title: "Current contact details",
    description:
      "Authorized staff can reach you when an application needs clarification or a decision.",
  },
  {
    title: "Versioned profile history",
    description:
      "Each save creates a new profile version so the latest saved details stay traceable.",
  },
  {
    title: "Scoped staff access",
    description:
      "Authorized staff can process customer information only within their permitted responsibilities.",
  },
] as const;

function formatFieldValue(field: ProfileFieldConfig, value: string): string {
  if (value.trim().length === 0) return "";

  if (field.key === "date_of_birth") {
    return formatPortalDate(value);
  }

  return value;
}

function ProfileSection({
  title,
  description,
  group,
  draft,
}: {
  title: string;
  description: string;
  group: ProfileFieldGroup;
  draft: ProfileDraft;
}) {
  return (
    <PortalCard title={title} description={description} className="portal-card-enter">
      <dl className="grid gap-3 sm:grid-cols-2">
        {profileFieldsByGroup(group).map((field) => (
          <ProfileField
            key={field.key}
            icon={field.icon}
            label={field.label}
            value={formatFieldValue(field, draft[field.key])}
          />
        ))}
      </dl>
    </PortalCard>
  );
}

function profileLoadError(error: unknown): string {
  if (error instanceof PortalDataError) return error.message;

  return "We couldn't load your profile. Please try again.";
}

function profileSaveError(error: unknown): string {
  if (error instanceof PortalDataError) return error.message;

  return "We couldn't save your profile. Please try again.";
}

export function ProfilePage() {
  const { configured, status, session } = useAuth();
  const initialEmail = session?.user.email ?? "";
  const [saved, setSaved] = useState<ProfileDraft>({ ...EMPTY_PROFILE, email: initialEmail });
  const [draft, setDraft] = useState<ProfileDraft>({ ...EMPTY_PROFILE, email: initialEmail });
  const [editing, setEditing] = useState(false);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [notice, setNotice] = useState<ProfileNotice | null>(null);
  const [focusSummary, setFocusSummary] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(configured);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profileVersion, setProfileVersion] = useState<number | null>(null);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);

  const active = editing ? draft : saved;
  const completion = calculateProfileCompletion(active);
  const displayName = profileDisplayName(active);
  const initials = profileInitials(active);

  const applyRecord = useCallback((record: CustomerProfileRecord) => {
    const next = profileDraftFromFields(record.fields, record.email);
    setSaved(next);
    setDraft(next);
    setProfileVersion(record.profileVersion ?? null);
    setCustomerId(record.customerId);
    const storedAvatar = record.fields.avatar_path?.trim() ?? "";
    setAvatarPath(storedAvatar.length > 0 ? storedAvatar : null);
  }, []);

  useEffect(() => {
    if (avatarPath === null) {
      setAvatarUrl(null);
      return;
    }

    let active = true;
    void getAvatarUrl(avatarPath)
      .then((url) => {
        if (active) setAvatarUrl(url);
      })
      .catch(() => {
        if (active) setAvatarUrl(null);
      });

    return () => {
      active = false;
    };
  }, [avatarPath]);

  const loadProfile = useCallback(async () => {
    if (!configured) {
      setLoadingProfile(false);
      return;
    }

    setLoadingProfile(true);
    setLoadError(null);

    try {
      const record = await loadCustomerProfile();
      applyRecord(record);
    } catch (error) {
      setLoadError(profileLoadError(error));
    } finally {
      setLoadingProfile(false);
    }
  }, [applyRecord, configured]);

  useEffect(() => {
    if (configured && status === "authenticated") {
      void loadProfile();
    }
  }, [configured, loadProfile, status]);

  useEffect(() => {
    if (!editing) return;

    const firstField = document.getElementById("profile-full_name");
    if (firstField instanceof HTMLInputElement) {
      firstField.focus();
    }
  }, [editing]);

  useEffect(() => {
    if (focusSummary) {
      errorSummaryRef.current?.focus();
      setFocusSummary(false);
    }
  }, [focusSummary]);

  const startEditing = () => {
    if (!configured || loadingProfile || loadError !== null) return;

    setDraft({ ...saved });
    setErrors({});
    setNotice(null);
    setEditing(true);
  };

  const cancelEditing = () => {
    if (savingRef.current) return;

    setDraft({ ...saved });
    setErrors({});
    setEditing(false);
  };

  const changeField = (field: ProfileFieldKey, value: string) => {
    if (savingRef.current) return;

    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (current[field] === undefined) return current;

      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const saveProfile = async () => {
    if (savingRef.current) return;

    const cleaned = { ...draft };

    for (const key of Object.keys(cleaned) as ProfileFieldKey[]) {
      if (key !== "email") {
        cleaned[key] = cleaned[key].trim();
      }
    }

    const nextErrors = validateProfileDraft(cleaned);
    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      setFocusSummary(true);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setNotice(null);

    try {
      const result = await savePortalProfile(profileFieldsForSave(cleaned));
      setSaved(cleaned);
      setDraft(cleaned);
      setProfileVersion(result.version);
      setEditing(false);
      setNotice({
        variant: "success",
        title: "Profile saved",
        message: "Your profile changes have been saved to your customer account.",
      });

      try {
        const refreshed = await loadCustomerProfile();
        applyRecord(refreshed);
      } catch {
        // The save succeeded; retain the submitted values if refresh is temporarily unavailable.
      }
    } catch (error) {
      setNotice({
        variant: "error",
        title: "Profile not saved",
        message: profileSaveError(error),
      });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleAvatarSelected = async (file: File | undefined) => {
    if (file === undefined || savingRef.current || avatarBusy) return;

    if (customerId === null) {
      setNotice({
        variant: "error",
        title: "Photo not updated",
        message: "Your customer account is not ready for a photo yet.",
      });
      return;
    }

    setAvatarBusy(true);
    setNotice(null);

    try {
      const nextPath = await uploadAvatar(file, customerId);
      const result = await savePortalProfile({
        ...profileFieldsForSave(saved),
        avatar_path: nextPath,
      });

      if (avatarPath !== null && avatarPath !== nextPath) {
        await removeAvatar(avatarPath).catch(() => undefined);
      }

      setAvatarPath(nextPath);
      setProfileVersion(result.version);
      setNotice({
        variant: "success",
        title: "Photo updated",
        message: "Your profile photo has been saved to your customer account.",
      });
    } catch (error) {
      setNotice({
        variant: "error",
        title: "Photo not updated",
        message:
          error instanceof PortalDataError
            ? error.message
            : "We couldn't update your profile photo. Please try again.",
      });
    } finally {
      setAvatarBusy(false);
      if (avatarInputRef.current !== null) {
        avatarInputRef.current.value = "";
      }
    }
  };

  const handleAvatarRemove = async () => {
    if (avatarPath === null || savingRef.current || avatarBusy) return;

    setAvatarBusy(true);
    setNotice(null);

    try {
      const result = await savePortalProfile(profileFieldsForSave(saved));
      await removeAvatar(avatarPath).catch(() => undefined);
      setAvatarPath(null);
      setAvatarUrl(null);
      setProfileVersion(result.version);
      setNotice({
        variant: "success",
        title: "Photo removed",
        message: "Your profile photo has been removed from your customer account.",
      });
    } catch (error) {
      setNotice({
        variant: "error",
        title: "Photo not updated",
        message:
          error instanceof PortalDataError
            ? error.message
            : "We couldn't remove your profile photo. Please try again.",
      });
    } finally {
      setAvatarBusy(false);
    }
  };

  if (configured && loadingProfile) {
    return (
      <PortalPageContainer
        eyebrow="Customer account"
        title="My Profile"
        description="Loading the profile saved to your customer account."
      >
        <div className="portal-page-enter space-y-5">
          <LoadingSkeletonCard label="Loading your profile" />
          <div className="grid gap-5 md:grid-cols-2">
            <LoadingSkeletonCard label="Loading personal information" />
            <LoadingSkeletonCard label="Loading contact information" />
          </div>
        </div>
      </PortalPageContainer>
    );
  }

  if (loadError !== null) {
    return (
      <PortalPageContainer
        eyebrow="Customer account"
        title="My Profile"
        description="Your saved customer profile could not be loaded."
      >
        <div className="space-y-4">
          <Alert variant="error" title="We couldn't load your profile">
            {loadError}
          </Alert>
          <Button
            type="button"
            variant="portal"
            onClick={() => {
              void loadProfile();
            }}
            className="w-full sm:w-auto"
          >
            Try again
          </Button>
        </div>
      </PortalPageContainer>
    );
  }

  const previewMode = !configured;

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title={editing ? "Edit profile" : "My Profile"}
      description={
        editing
          ? "Update the details saved to your customer account. Changes are recorded as a new profile version."
          : "Keep your personal and contact details accurate for the applications prepared on your behalf."
      }
      actions={
        editing ? (
          <span className="inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700">
            <PortalIcon name="edit" className="h-3.5 w-3.5" />
            Editing profile
          </span>
        ) : previewMode ? (
          <span className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">
            <PortalIcon name="lock" className="h-3.5 w-3.5" />
            Preview only
          </span>
        ) : (
          <button
            type="button"
            onClick={startEditing}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-800 focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
          >
            <PortalIcon name="edit" className="h-4 w-4" />
            Edit profile
          </button>
        )
      }
    >
      {previewMode ? (
        <Alert variant="info" title="Profile persistence is not configured">
          Supabase is not configured in this environment. You can review the profile layout, but
          editing and saving are unavailable.
        </Alert>
      ) : null}

      {notice === null ? null : (
        <Alert variant={notice.variant} title={notice.title}>
          {notice.message}
        </Alert>
      )}

      {editing ? null : (
        <section className="portal-card-enter rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.25)] sm:p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-navy-900 text-xl font-semibold tracking-tight text-white shadow-sm">
                {avatarUrl !== null ? (
                  <img src={avatarUrl} alt="Profile photo" className="h-full w-full object-cover" />
                ) : initials === "" ? (
                  <PortalIcon name="user" className="h-7 w-7" />
                ) : (
                  <span aria-hidden="true">{initials}</span>
                )}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-xl font-semibold tracking-tight text-slate-950">
                    {displayName}
                  </h2>
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                    {previewMode
                      ? "Preview"
                      : profileVersion === null
                        ? "No profile version"
                        : "Saved profile"}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-500">Customer profile</p>
                <p className="mt-1 text-xs text-slate-600">
                  {previewMode
                    ? "Connect Supabase to load and save profile data."
                    : profileVersion === null
                      ? "No profile details have been saved yet."
                      : `Profile version ${profileVersion} · Saved to your customer account`}
                </p>
                {!previewMode ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      aria-label="Upload profile photo"
                      className="sr-only"
                      disabled={avatarBusy}
                      onChange={(event) => {
                        void handleAvatarSelected(event.target.files?.[0]);
                      }}
                    />
                    <button
                      type="button"
                      disabled={avatarBusy}
                      onClick={() => avatarInputRef.current?.click()}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100 disabled:opacity-60"
                    >
                      <PortalIcon name="upload" className="h-3.5 w-3.5" />
                      {avatarBusy ? "Updating photo…" : "Upload photo"}
                    </button>
                    {avatarPath === null ? null : (
                      <button
                        type="button"
                        disabled={avatarBusy}
                        onClick={() => {
                          void handleAvatarRemove();
                        }}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-rose-100 disabled:opacity-60"
                      >
                        Remove photo
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-600">
                  Completion
                </p>
                <p className="mt-0.5 text-sm font-semibold text-slate-800">{completion.percent}%</p>
              </div>
              <PortalIcon
                name={completion.percent >= 100 ? "checkCircle" : "clock"}
                className="h-5 w-5 text-blue-600"
              />
            </div>
          </div>
        </section>
      )}

      <div className="grid gap-5 xl:grid-cols-[1.35fr_0.65fr]">
        <div className="space-y-5">
          {editing ? (
            <PortalCard className="portal-card-enter">
              <ProfileForm
                value={draft}
                errors={errors}
                onChange={changeField}
                onSubmit={() => {
                  void saveProfile();
                }}
                onCancel={cancelEditing}
                errorSummaryRef={errorSummaryRef}
                saving={saving}
              />
            </PortalCard>
          ) : (
            <>
              <ProfileSection
                title="Personal information"
                description="Core identity details used to prepare your applications."
                group="personal"
                draft={saved}
              />
              <ProfileSection
                title="Contact information"
                description="Keep these details current so authorized staff can reach you."
                group="contact"
                draft={saved}
              />
            </>
          )}
        </div>

        <div className="space-y-5">
          <ProfileCompletionCard
            percent={completion.percent}
            missing={completion.missing}
            onEdit={previewMode || editing ? undefined : startEditing}
            editing={editing}
          />

          <PortalCard
            title="Profile help"
            description="Why keeping this information current matters."
            tone="muted"
            className="portal-card-enter"
          >
            <ul className="space-y-3">
              {helpItems.map((item) => (
                <li key={item.title} className="flex items-start gap-2.5">
                  <PortalIcon
                    name="checkCircle"
                    className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"
                  />
                  <span className="text-xs leading-5 text-slate-600">
                    <span className="font-semibold text-slate-800">{item.title}. </span>
                    {item.description}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[11px] leading-5 text-slate-600">
              This profile does not request national ID, passport, or financial details.
            </p>
          </PortalCard>

          <PortalCard
            title="Customer privacy"
            description="Your profile stays within the customer workspace."
            tone="muted"
            className="portal-card-enter"
          >
            <p className="text-xs leading-5 text-slate-600">
              Profile reads and saves are scoped to your authenticated customer account. This page
              does not display other customers, business analytics, staff notes, or organization
              administration.
            </p>
            <p className="mt-3 text-[11px] leading-5 text-slate-600">
              Access is enforced by Supabase row-level policies. No verification badges or external
              checks are shown because none are connected.
            </p>
          </PortalCard>
        </div>
      </div>
    </PortalPageContainer>
  );
}
