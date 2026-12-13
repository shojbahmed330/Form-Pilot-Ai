import { useEffect, useRef, useState } from "react";
import { Alert } from "../components/Alert";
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
  profileFieldsByGroup,
  profileInitials,
  validateProfileDraft,
  type ProfileDraft,
  type ProfileErrors,
  type ProfileFieldConfig,
  type ProfileFieldGroup,
  type ProfileFieldKey,
} from "../profile";
import { formatPortalDate } from "../validation";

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
    title: "Supports your workflow",
    description:
      "Your profile is the foundation for documents, applications, and approval steps in later tasks.",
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

export function ProfilePage() {
  const [saved, setSaved] = useState<ProfileDraft>({ ...EMPTY_PROFILE });
  const [draft, setDraft] = useState<ProfileDraft>({ ...EMPTY_PROFILE });
  const [editing, setEditing] = useState(false);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [focusSummary, setFocusSummary] = useState(false);
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  const active = editing ? draft : saved;
  const completion = calculateProfileCompletion(active);
  const displayName = profileDisplayName(active);
  const initials = profileInitials(active);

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
    setDraft({ ...saved });
    setErrors({});
    setNotice(null);
    setEditing(true);
  };

  const cancelEditing = () => {
    setDraft({ ...saved });
    setErrors({});
    setEditing(false);
  };

  const changeField = (field: ProfileFieldKey, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (current[field] === undefined) return current;

      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const saveProfile = () => {
    const cleaned = { ...draft };

    for (const key of Object.keys(cleaned) as ProfileFieldKey[]) {
      cleaned[key] = cleaned[key].trim();
    }

    const nextErrors = validateProfileDraft(cleaned);
    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      setFocusSummary(true);
      return;
    }

    setSaved(cleaned);
    setDraft(cleaned);
    setEditing(false);
    setNotice("Profile preview updated locally. These changes are not saved to an account.");
  };

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title={editing ? "Edit profile" : "My Profile"}
      description={
        editing
          ? "Update the preview fields below. Nothing is sent to a server or saved to an account."
          : "Keep your personal and contact details accurate for the applications prepared on your behalf."
      }
      actions={
        editing ? (
          <span className="inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700">
            <PortalIcon name="edit" className="h-3.5 w-3.5" />
            Editing preview
          </span>
        ) : (
          <button
            type="button"
            onClick={startEditing}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-800 focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
          >
            <PortalIcon name="edit" className="h-4 w-4" />
            Edit profile
          </button>
        )
      }
    >
      {notice === null ? null : (
        <Alert variant="info" title="Preview updated">
          {notice}
        </Alert>
      )}

      {editing ? null : (
        <section className="portal-card-enter rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.25)] sm:p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-navy-900 text-xl font-semibold tracking-tight text-white shadow-sm">
                {initials === "" ? (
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
                    Preview
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-500">Customer profile</p>
                <p className="mt-1 text-xs text-slate-400">No account data is connected yet.</p>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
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
                onSubmit={saveProfile}
                onCancel={cancelEditing}
                errorSummaryRef={errorSummaryRef}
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
              <ProfileSection
                title="Additional information"
                description="Optional context that can make applications easier to prepare."
                group="additional"
                draft={saved}
              />
            </>
          )}
        </div>

        <div className="space-y-5">
          <ProfileCompletionCard
            percent={completion.percent}
            missing={completion.missing}
            onEdit={editing ? undefined : startEditing}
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
            <p className="mt-4 text-[11px] leading-5 text-slate-400">
              This preview does not request national ID, passport, or financial details.
            </p>
          </PortalCard>

          <PortalCard
            title="Customer privacy"
            description="Your profile stays within the customer workspace."
            tone="muted"
            className="portal-card-enter"
          >
            <p className="text-xs leading-5 text-slate-600">
              This preview is scoped to one customer profile. It does not display other customers,
              their documents or applications, business analytics, staff notes, or organization
              administration.
            </p>
            <p className="mt-3 text-[11px] leading-5 text-slate-400">
              No verification badges or external checks are shown because none are connected.
            </p>
          </PortalCard>
        </div>
      </div>
    </PortalPageContainer>
  );
}
