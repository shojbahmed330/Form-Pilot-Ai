import { useCallback, useEffect, useState } from "react";
import { useOptionalAuth } from "../../auth/context";
import { loadCustomerAccessGrants, PortalDataError, revokeCustomerAccessGrant } from "../api";
import { Alert } from "../components/Alert";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalPageContainer } from "../components/PortalPageContainer";
import type { AccessGrantRecord } from "../types";
import { formatPortalDate } from "../validation";

const PURPOSE_LABELS: Record<string, string> = {
  "profile.read": "View profile",
  "profile.write": "Update profile",
  "documents.read": "View documents",
  "documents.write": "Upload documents",
  "applications.manage": "Manage applications",
};

const STATUS_STYLES: Record<string, string> = {
  active: "border-emerald-200 bg-emerald-50 text-emerald-800",
  revoked: "border-rose-200 bg-rose-50 text-rose-800",
  expired: "border-slate-200 bg-slate-100 text-slate-700",
};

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

  useEffect(() => {
    void loadGrants();
  }, [loadGrants]);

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
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      STATUS_STYLES[grant.status] ?? STATUS_STYLES.expired
                    }`}
                  >
                    {statusLabel(grant.status)}
                  </span>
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
    </PortalPageContainer>
  );
}
