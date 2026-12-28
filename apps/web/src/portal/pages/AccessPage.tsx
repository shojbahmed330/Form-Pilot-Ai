import { useCallback, useEffect, useState } from "react";
import { useOptionalAuth } from "../../auth/context";
import {
  grantCustomerConsent,
  loadConsentPolicies,
  loadCustomerAccessGrants,
  loadCustomerBusinessDirectory,
  loadCustomerConsents,
  loadCustomerVaultOrganizationId,
  PortalDataError,
  revokeCustomerAccessGrant,
  revokeCustomerConsent,
} from "../api";
import { Alert } from "../components/Alert";
import { Badge, type BadgeTone } from "../components/Badge";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalPageContainer } from "../components/PortalPageContainer";
import type {
  AccessGrantRecord,
  ConsentPolicyRecord,
  ConsentPurpose,
  CustomerConsentRecord,
} from "../types";
import { formatPortalDate } from "../validation";

const AI_CONSENT_PURPOSES: readonly ConsentPurpose[] = [
  "ai_extraction",
  "ai_form_filling",
  "external_submission",
  "document_storage",
];

const CONSENT_PURPOSE_LABELS: Record<ConsentPurpose, string> = {
  ai_extraction: "AI document extraction",
  ai_form_filling: "AI form filling and mapping",
  external_submission: "External application submission",
  document_storage: "Document storage and scanning",
  credential_handoff: "Login or session handoff",
  analytics: "Analytics",
  marketing: "Marketing",
};

type ConsentLocale = "bn" | "en";

function activePolicyForPurpose(
  policies: readonly ConsentPolicyRecord[],
  purpose: ConsentPurpose,
  locale: ConsentLocale,
): ConsentPolicyRecord | undefined {
  const now = Date.now();
  const active = policies.filter(
    (policy) =>
      policy.purpose === purpose &&
      policy.retiredAt === null &&
      Date.parse(policy.effectiveFrom) <= now,
  );
  return (
    active.find((policy) => policy.locale === locale) ??
    active.find((policy) => policy.locale === "en") ??
    active[0]
  );
}

const PURPOSE_LABELS: Record<string, string> = {
  "profile.read": "View profile",
  "profile.write": "Update profile",
  "documents.read": "View documents",
  "documents.write": "Upload documents",
  "applications.manage": "Manage applications",
};

function statusTone(status: string): BadgeTone {
  if (status === "active") return "success";
  if (status === "revoked") return "danger";
  return "neutral";
}

function accessError(error: unknown): string {
  if (error instanceof PortalDataError) return error.message;

  return "We couldn't load your access grants. Please try again.";
}

function statusLabel(status: string): string {
  if (status === "active") return "Active";
  if (status === "revoked") return "Revoked";
  if (status === "expired") return "Expired";
  return status;
}

export function AccessPage() {
  const auth = useOptionalAuth();
  const configured = auth?.configured ?? false;
  const authenticated = auth?.status === "authenticated";
  const previewMode = !configured;
  const canLoad = configured && authenticated;
  const [grants, setGrants] = useState<AccessGrantRecord[]>([]);
  const [loading, setLoading] = useState(canLoad);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [policies, setPolicies] = useState<ConsentPolicyRecord[]>([]);
  const [consents, setConsents] = useState<CustomerConsentRecord[]>([]);
  const [vaultOrganizationId, setVaultOrganizationId] = useState<string | null>(null);
  const [businesses, setBusinesses] = useState<
    Array<{ tenantId: string; organizationName: string }>
  >([]);
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [consentLocale, setConsentLocale] = useState<ConsentLocale>("bn");
  const [consentError, setConsentError] = useState<string | null>(null);
  const [consentNotice, setConsentNotice] = useState<{
    variant: "success" | "error";
    message: string;
  } | null>(null);
  const [consentBusy, setConsentBusy] = useState<ConsentPurpose | null>(null);

  const loadGrants = useCallback(async () => {
    if (!canLoad) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      setGrants(await loadCustomerAccessGrants());
    } catch (loadError) {
      setError(accessError(loadError));
    } finally {
      setLoading(false);
    }
  }, [canLoad]);

  const loadConsentState = useCallback(async () => {
    if (!canLoad) return;
    setConsentError(null);
    try {
      const [nextPolicies, nextConsents, nextVaultOrganizationId, nextBusinesses] =
        await Promise.all([
          loadConsentPolicies(),
          loadCustomerConsents(),
          loadCustomerVaultOrganizationId(),
          loadCustomerBusinessDirectory(),
        ]);
      setPolicies(nextPolicies);
      setConsents(nextConsents);
      setVaultOrganizationId(nextVaultOrganizationId);
      setBusinesses(nextBusinesses);
    } catch (loadError) {
      setConsentError(accessError(loadError));
    }
  }, [canLoad]);

  useEffect(() => {
    void loadGrants();
    void loadConsentState();
  }, [loadGrants, loadConsentState]);

  const handleGrantConsent = async (
    tenantId: string,
    policyVersionId: string,
    purpose: ConsentPurpose,
  ) => {
    setConsentBusy(purpose);
    setConsentNotice(null);
    try {
      await grantCustomerConsent(tenantId, policyVersionId);
      setConsentNotice({
        variant: "success",
        message: "Consent recorded. You can revoke it at any time.",
      });
      await loadConsentState();
    } catch (grantError) {
      setConsentNotice({ variant: "error", message: accessError(grantError) });
    } finally {
      setConsentBusy(null);
    }
  };

  const handleRevokeConsent = async (consentId: string, purpose: ConsentPurpose) => {
    setConsentBusy(purpose);
    setConsentNotice(null);
    try {
      await revokeCustomerConsent(consentId);
      setConsentNotice({
        variant: "success",
        message: "Consent revoked. Future AI processing for that purpose is blocked.",
      });
      await loadConsentState();
    } catch (revokeError) {
      setConsentNotice({ variant: "error", message: accessError(revokeError) });
    } finally {
      setConsentBusy(null);
    }
  };

  const handleRevoke = async (grantId: string) => {
    setRevokingId(grantId);
    setNotice(null);

    try {
      await revokeCustomerAccessGrant(grantId);
      setConfirmId(null);
      setNotice("Access grant revoked. The business can no longer use that grant.");
      await loadGrants();
    } catch (revokeError) {
      setNotice(accessError(revokeError));
    } finally {
      setRevokingId(null);
    }
  };

  const activeTenantIds = [
    ...new Set(grants.filter((grant) => grant.status === "active").map((grant) => grant.tenantId)),
  ];
  const effectiveTenantId =
    selectedTenantId !== null && activeTenantIds.includes(selectedTenantId)
      ? selectedTenantId
      : (activeTenantIds[0] ?? null);
  const businessName = (tenantId: string) =>
    businesses.find((entry) => entry.tenantId === tenantId)?.organizationName ??
    `Business ${tenantId.slice(0, 8)}`;

  if (loading) {
    return (
      <PortalPageContainer
        eyebrow="Customer account"
        title="Access & consent"
        description="Loading the access grants linked to your customer account."
      >
        <LoadingSkeletonCard label="Loading access grants" />
      </PortalPageContainer>
    );
  }

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title="Access & consent"
      description="Review which businesses have been granted access to your customer information, and for what purpose."
    >
      {previewMode ? (
        <Alert variant="info" title="Access grants are not connected">
          Connect Supabase to load access grants for your authenticated customer account. No grants
          are simulated in this preview.
        </Alert>
      ) : null}

      <Alert variant="info" title="Each application needs its own authorization">
        A customer account is not blanket access. Businesses only receive the specific permissions
        you grant, and every application requires separate approval. You can revoke an active grant
        below at any time.
      </Alert>

      {notice === null ? null : (
        <Alert variant={notice.includes("revoked") ? "success" : "error"} title="Access grant">
          {notice}
        </Alert>
      )}

      {error !== null ? (
        <div className="space-y-4">
          <Alert variant="error" title="We couldn't load your access grants">
            {error}
          </Alert>
          <Button
            type="button"
            variant="portal"
            onClick={() => {
              void loadGrants();
            }}
            className="w-full sm:w-auto"
          >
            Try again
          </Button>
        </div>
      ) : null}

      {!previewMode && error === null && grants.length === 0 ? (
        <PortalCard>
          <EmptyState
            icon="shield"
            title="No access grants yet"
            description="When you authorize a business to work on an application, the scoped grant will appear here."
          />
        </PortalCard>
      ) : null}

      {grants.length > 0 ? (
        <ul className="space-y-4" aria-label="Access grants">
          {grants.map((grant) => (
            <li key={grant.id}>
              <PortalCard
                title="Shop access grant"
                description={`Granted ${formatPortalDate(grant.grantedAt)}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={statusTone(grant.status)}>{statusLabel(grant.status)}</Badge>
                  <span className="text-xs text-slate-600">
                    {grant.expiresAt
                      ? `Expires ${formatPortalDate(grant.expiresAt)}`
                      : "No expiry date set"}
                  </span>
                  {grant.revokedAt === null ? null : (
                    <span className="text-xs text-slate-600">
                      Revoked {formatPortalDate(grant.revokedAt)}
                    </span>
                  )}
                </div>
                <ul className="mt-4 flex flex-wrap gap-2" aria-label="Granted purposes">
                  {grant.purposes.map((purpose) => (
                    <li
                      key={purpose}
                      className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700"
                    >
                      {PURPOSE_LABELS[purpose] ?? purpose}
                    </li>
                  ))}
                </ul>
                {grant.status === "active" ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {confirmId === grant.id ? (
                      <>
                        <Button
                          type="button"
                          variant="danger"
                          loading={revokingId === grant.id}
                          onClick={() => {
                            void handleRevoke(grant.id);
                          }}
                          className="w-full sm:w-auto"
                        >
                          {revokingId === grant.id ? "Revoking…" : "Confirm revoke"}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={revokingId === grant.id}
                          onClick={() => setConfirmId(null)}
                          className="w-full sm:w-auto"
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setConfirmId(grant.id);
                          setNotice(null);
                        }}
                        className="w-full sm:w-auto"
                      >
                        Revoke access
                      </Button>
                    )}
                  </div>
                ) : null}
              </PortalCard>
            </li>
          ))}
        </ul>
      ) : null}

      {!previewMode ? (
        <section className="space-y-4" aria-label="Document storage and AI consents">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Document storage &amp; AI consents
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Document storage consent covers malware scanning and storage in your personal
                document vault. AI consents are separate and require a business access grant; AI
                document processing sends only the needed documents to an external AI provider
                (OpenRouter) and may involve cross-border transfer. Notices are available in Bengali
                and English. Review each notice before granting, and revoke at any time.
              </p>
            </div>
            <div role="group" aria-label="Consent notice language" className="flex shrink-0 gap-2">
              <Button
                type="button"
                variant={consentLocale === "bn" ? "portal" : "secondary"}
                aria-pressed={consentLocale === "bn"}
                onClick={() => setConsentLocale("bn")}
              >
                বাংলা
              </Button>
              <Button
                type="button"
                variant={consentLocale === "en" ? "portal" : "secondary"}
                aria-pressed={consentLocale === "en"}
                onClick={() => setConsentLocale("en")}
              >
                English
              </Button>
            </div>
          </div>

          {consentError !== null ? (
            <Alert variant="error" title="We couldn't load your consent notices">
              {consentError}
            </Alert>
          ) : null}
          {consentNotice !== null ? (
            <Alert variant={consentNotice.variant} title="Consent">
              {consentNotice.message}
            </Alert>
          ) : null}

          {activeTenantIds.length > 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="text-sm font-semibold text-slate-900">Business consent workspace</h3>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                AI and external-submission consents are recorded separately for each business access
                grant you approve.
              </p>
              {activeTenantIds.length > 1 ? (
                <div className="mt-3">
                  <label
                    htmlFor="consent-business"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Choose business
                  </label>
                  <select
                    id="consent-business"
                    aria-label="Choose business for consent"
                    value={effectiveTenantId ?? ""}
                    onChange={(event) => setSelectedTenantId(event.target.value)}
                    className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 sm:max-w-md"
                  >
                    {activeTenantIds.map((tenantId) => (
                      <option key={tenantId} value={tenantId}>
                        {businessName(tenantId)}
                      </option>
                    ))}
                  </select>
                </div>
              ) : effectiveTenantId === null ? null : (
                <p className="mt-2 text-sm font-semibold text-slate-900">
                  {businessName(effectiveTenantId)}
                </p>
              )}
            </div>
          ) : null}

          <ul className="space-y-4" aria-label="Consent policies">
            {AI_CONSENT_PURPOSES.map((purpose) => {
              const policy = activePolicyForPurpose(policies, purpose, consentLocale);
              if (policy === undefined) return null;
              const tenantId =
                purpose === "document_storage" ? vaultOrganizationId : effectiveTenantId;
              if (tenantId === null) return null;
              const matchingPolicyIds = new Set(
                policies
                  .filter(
                    (candidate) =>
                      candidate.purpose === purpose && candidate.version === policy.version,
                  )
                  .map((candidate) => candidate.id),
              );
              const activeConsent = consents.find(
                (consent) =>
                  consent.tenantId === tenantId &&
                  consent.purpose === purpose &&
                  consent.status === "granted" &&
                  consent.revokedAt === null &&
                  matchingPolicyIds.has(consent.policyVersionId),
              );
              const busy = consentBusy !== null;
              return (
                <li key={purpose}>
                  <PortalCard
                    title={CONSENT_PURPOSE_LABELS[purpose]}
                    description={`Policy ${policy.version} \u00b7 ${policy.locale}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={activeConsent === undefined ? "neutral" : "success"}>
                        {activeConsent === undefined ? "Not granted" : "Active"}
                      </Badge>
                      {activeConsent === undefined ? null : (
                        <span className="text-xs text-slate-600">
                          Granted {formatPortalDate(activeConsent.grantedAt)}
                        </span>
                      )}
                    </div>
                    <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <summary className="cursor-pointer text-sm font-semibold text-slate-800">
                        Read full notice: {policy.title}
                      </summary>
                      <div className="mt-2 whitespace-pre-wrap text-sm text-slate-700">
                        {policy.textMd}
                      </div>
                    </details>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {activeConsent === undefined ? (
                        <Button
                          type="button"
                          variant="portal"
                          loading={consentBusy === purpose}
                          disabled={busy}
                          onClick={() => {
                            void handleGrantConsent(tenantId, policy.id, purpose);
                          }}
                          className="w-full sm:w-auto"
                        >
                          Grant consent
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="secondary"
                          loading={consentBusy === purpose}
                          disabled={busy}
                          onClick={() => {
                            void handleRevokeConsent(activeConsent.id, purpose);
                          }}
                          className="w-full sm:w-auto"
                        >
                          Revoke consent
                        </Button>
                      )}
                    </div>
                  </PortalCard>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </PortalPageContainer>
  );
}
