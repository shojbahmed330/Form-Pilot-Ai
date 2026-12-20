import { useCallback, useEffect, useState } from "react";
import { Alert } from "../components/Alert";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { RelayViewer } from "../components/RelayViewer";
import { PortalDataError } from "../api";
import {
  completeRemoteHandoff,
  isValidRemoteHandoffToken,
  loadCustomerHandoff,
  type CustomerHandoffView,
} from "../handoff-api";
import { formatPortalDate } from "../validation";

const HANDOFF_LABELS: Record<string, string> = {
  captcha: "CAPTCHA verification",
  otp_mfa: "One-time code / MFA",
  login_required: "Secure sign-in handoff",
  account_creation: "Account creation",
  payment: "Payment authorization",
  identity_verification: "Identity verification",
  terms_acceptance: "Terms acceptance",
  selector_drift: "Site layout review",
  unexpected_field: "Unexpected field review",
  manual_fallback: "Manual-assisted step",
};

function readRemoteToken(): string | null {
  if (typeof window === "undefined") return null;
  const token = new URLSearchParams(window.location.search).get("token");
  return isValidRemoteHandoffToken(token) ? token : null;
}

export function HandoffPage({ handoffId }: { handoffId: string }) {
  const [handoff, setHandoff] = useState<CustomerHandoffView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const [remoteNotice, setRemoteNotice] = useState<string | null>(null);
  const remoteToken = readRemoteToken();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      setHandoff(await loadCustomerHandoff(handoffId));
    } catch (loadError) {
      setHandoff(null);
      setError(
        loadError instanceof PortalDataError
          ? loadError.message
          : "We couldn't load this handoff request. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [handoffId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return <LoadingSkeletonCard label="Loading handoff request" />;
  }

  if (error !== null) {
    return (
      <PortalCard title="Human handoff">
        <Alert variant="error" title="Handoff unavailable">
          {error}
        </Alert>
        <div className="mt-4">
          <Button type="button" variant="secondary" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      </PortalCard>
    );
  }

  if (handoff === null) {
    return null;
  }

  const completeRemote = async () => {
    if (remoteToken === null || completing) return;
    setCompleting(true);
    setRemoteNotice(null);
    setError(null);

    try {
      await completeRemoteHandoff(handoffId, remoteToken);
      setRemoteNotice("The remote handoff step was recorded. Automation can continue safely.");
      await load();
    } catch (completeError) {
      setRemoteNotice(
        completeError instanceof PortalDataError
          ? completeError.message
          : "We couldn't complete this remote handoff. Please try again.",
      );
    } finally {
      setCompleting(false);
    }
  };

  const isActive = handoff.status === "pending" || handoff.status === "in_progress";
  const canCompleteRemote = remoteToken !== null && handoff.mode === "remote_handoff" && isActive;
  const isCompleted = handoff.status === "completed";
  const isCancelled = handoff.status === "cancelled";
  const isExpired = handoff.status === "expired";

  return (
    <div className="space-y-4">
      <PortalCard
        title="Human handoff required"
        description="A protected step needs human action before automation can continue."
      >
        <div className="flex flex-wrap gap-2">
          <Badge tone={isCompleted ? "success" : isActive ? "warning" : "danger"}>
            {handoff.status.replace(/_/g, " ")}
          </Badge>
          <Badge tone="info">{HANDOFF_LABELS[handoff.handoffType] ?? handoff.handoffType}</Badge>
          <Badge tone="neutral">
            {handoff.mode === "remote_handoff" ? "Remote handoff" : "Assisted kiosk session"}
          </Badge>
        </div>

        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reason</dt>
            <dd className="mt-1 text-slate-900">{handoff.reason}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Expires
            </dt>
            <dd className="mt-1 text-slate-900">{formatPortalDate(handoff.expiresAt)}</dd>
          </div>
          {handoff.completedAt === null ? null : (
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Completed
              </dt>
              <dd className="mt-1 text-slate-900">{formatPortalDate(handoff.completedAt)}</dd>
            </div>
          )}
        </dl>

        {handoff.instructions === null ? null : (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
            {handoff.instructions}
          </div>
        )}

        <div className="mt-4">
          {isCompleted ? (
            <Alert variant="success" title="Step completed">
              The human step was recorded. Automation can continue; no password or one-time code is
              stored by FormPilot.
            </Alert>
          ) : isCancelled ? (
            <Alert variant="error" title="Handoff cancelled">
              This handoff was cancelled. Ask your operator to restart the job if needed.
            </Alert>
          ) : isExpired ? (
            <Alert variant="error" title="Handoff expired">
              This handoff expired. Ask your operator to restart the job to get a new handoff.
            </Alert>
          ) : (
            <Alert variant="info" title="Complete this step privately">
              Never share passwords or one-time codes in chat. Complete the step in the secure
              browser session or handoff screen; FormPilot does not store your credentials or OTP.
            </Alert>
          )}
        </div>

        {remoteNotice === null ? null : (
          <div className="mt-4">
            <Alert
              variant={canCompleteRemote ? "error" : "info"}
              title={canCompleteRemote ? "Remote handoff not completed" : "Remote handoff"}
            >
              {remoteNotice}
            </Alert>
          </div>
        )}

        {canCompleteRemote ? (
          <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/60 p-3 text-xs leading-5 text-blue-900">
            A secure remote handoff link is active for this session. Complete the protected step
            privately on the site first, then confirm here. Never share passwords or one-time codes
            in chat; FormPilot does not store them.
          </div>
        ) : null}

        {isActive ? (
          <RelayViewer
            handoffId={handoffId}
            active={isActive}
            mode={handoff.mode === "remote_handoff" ? "remote_handoff" : "assisted_kiosk"}
          />
        ) : null}

        <div className="mt-4 flex flex-wrap gap-2">
          {canCompleteRemote ? (
            <Button
              type="button"
              variant="portal"
              disabled={completing}
              onClick={() => {
                void completeRemote();
              }}
            >
              {completing ? "Completing…" : "Complete remote handoff"}
            </Button>
          ) : null}
          <Button type="button" variant="portal" onClick={() => void load()}>
            Refresh status
          </Button>
        </div>
      </PortalCard>
    </div>
  );
}
