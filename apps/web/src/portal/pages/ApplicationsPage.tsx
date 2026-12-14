import { useCallback, useEffect, useState } from "react";
import { useOptionalAuth } from "../../auth/context";
import {
  loadApplicationStatusHistory,
  loadCustomerApplications,
  PortalDataError,
  respondToApplicationApproval,
} from "../api";
import { Alert } from "../components/Alert";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalPageContainer } from "../components/PortalPageContainer";
import { TextField } from "../components/TextField";
import type { ApplicationStatusHistoryRecord, CustomerApplicationRecord } from "../types";
import { formatPortalDate } from "../validation";

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  in_preparation: "In preparation",
  awaiting_internal_review: "Awaiting internal review",
  changes_requested: "Changes requested",
  awaiting_customer_approval: "Awaiting your approval",
  approved: "Approved",
  submitted: "Submitted",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

const STATUS_STYLES: Record<string, string> = {
  draft: "border-slate-200 bg-slate-100 text-slate-700",
  in_preparation: "border-blue-200 bg-blue-50 text-blue-800",
  awaiting_internal_review: "border-amber-200 bg-amber-50 text-amber-800",
  changes_requested: "border-amber-200 bg-amber-50 text-amber-800",
  awaiting_customer_approval: "border-cyan-200 bg-cyan-50 text-cyan-900",
  approved: "border-emerald-200 bg-emerald-50 text-emerald-800",
  submitted: "border-emerald-200 bg-emerald-50 text-emerald-800",
  rejected: "border-rose-200 bg-rose-50 text-rose-800",
  cancelled: "border-slate-200 bg-slate-100 text-slate-700",
};

function applicationError(error: unknown): string {
  if (error instanceof PortalDataError) return error.message;
  return "We couldn't load your applications. Please try again.";
}

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function ApplicationsPage() {
  const auth = useOptionalAuth();
  const configured = auth?.configured ?? false;
  const authenticated = auth?.status === "authenticated";
  const previewMode = !configured;
  const canLoad = configured && authenticated;
  const [applications, setApplications] = useState<CustomerApplicationRecord[]>([]);
  const [loading, setLoading] = useState(canLoad);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<ApplicationStatusHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [approvalNotes, setApprovalNotes] = useState<Record<string, string>>({});
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ variant: "success" | "error"; message: string } | null>(
    null,
  );

  const loadApplications = useCallback(async () => {
    if (!canLoad) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      setApplications(await loadCustomerApplications());
    } catch (loadError) {
      setError(applicationError(loadError));
    } finally {
      setLoading(false);
    }
  }, [canLoad]);

  useEffect(() => {
    void loadApplications();
  }, [loadApplications]);

  const handleApproval = async (
    applicationId: string,
    decision: "approved" | "changes_requested",
  ) => {
    setApprovalBusyId(applicationId);
    setNotice(null);

    try {
      await respondToApplicationApproval(
        applicationId,
        decision,
        approvalNotes[applicationId] ?? "",
      );
      setSelectedId(null);
      setNotice({
        variant: "success",
        message:
          decision === "approved"
            ? "Application approved."
            : "Changes requested. Your service provider will review your note.",
      });
      await loadApplications();
    } catch (approvalError) {
      setNotice({
        variant: "error",
        message: applicationError(approvalError),
      });
    } finally {
      setApprovalBusyId(null);
    }
  };

  const viewDetails = async (applicationId: string) => {
    if (selectedId === applicationId) {
      setSelectedId(null);
      return;
    }

    setSelectedId(applicationId);
    setHistory([]);
    setHistoryError(null);
    setHistoryLoading(true);

    try {
      setHistory(await loadApplicationStatusHistory(applicationId));
    } catch {
      setHistoryError("We couldn't load the status history for this application.");
    } finally {
      setHistoryLoading(false);
    }
  };

  if (loading) {
    return (
      <PortalPageContainer
        eyebrow="Customer account"
        title="My Applications"
        description="Loading applications prepared on your behalf."
      >
        <LoadingSkeletonCard label="Loading applications" />
      </PortalPageContainer>
    );
  }

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title="My Applications"
      description="Applications prepared by authorized businesses on your behalf. Each application remains separate and requires its own authorization."
    >
      {previewMode ? (
        <Alert variant="info" title="Applications are not connected">
          Connect Supabase to load applications for your authenticated customer account. No
          applications are simulated in this preview.
        </Alert>
      ) : null}

      {notice === null ? null : (
        <Alert variant={notice.variant} title="Application approval">
          {notice.message}
        </Alert>
      )}

      {error !== null ? (
        <div className="space-y-4">
          <Alert variant="error" title="We couldn't load your applications">
            {error}
          </Alert>
          <Button
            type="button"
            variant="portal"
            onClick={() => {
              void loadApplications();
            }}
            className="w-full sm:w-auto"
          >
            Try again
          </Button>
        </div>
      ) : null}

      {!previewMode && error === null && applications.length === 0 ? (
        <PortalCard>
          <EmptyState
            icon="applications"
            title="No applications yet"
            description="When an authorized business prepares an application for you, it will appear here with its status."
          />
        </PortalCard>
      ) : null}

      {applications.length > 0 ? (
        <ul className="space-y-4" aria-label="Your applications">
          {applications.map((application) => {
            const expanded = selectedId === application.id;

            return (
              <li key={application.id}>
                <PortalCard
                  title={application.title}
                  description={`Destination: ${application.destinationName}`}
                  action={
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        void viewDetails(application.id);
                      }}
                      aria-expanded={expanded}
                    >
                      {expanded ? "Hide details" : "View details"}
                    </Button>
                  }
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                        STATUS_STYLES[application.status] ?? STATUS_STYLES.draft
                      }`}
                    >
                      {statusLabel(application.status)}
                    </span>
                    <span className="text-xs text-slate-600">
                      Updated {formatPortalDate(application.updatedAt)}
                    </span>
                    {application.submittedAt === null ? null : (
                      <span className="text-xs text-slate-600">
                        Submitted {formatPortalDate(application.submittedAt)}
                      </span>
                    )}
                  </div>

                  {application.status === "awaiting_customer_approval" ? (
                    <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                      <p className="text-xs leading-5 text-slate-600">
                        Internal review is complete. Approve this application or request changes.
                        Approval does not submit it to an external destination by itself.
                      </p>
                      <TextField
                        label={`Approval note for ${application.title}`}
                        value={approvalNotes[application.id] ?? ""}
                        onChange={(event) =>
                          setApprovalNotes((current) => ({
                            ...current,
                            [application.id]: event.target.value,
                          }))
                        }
                        disabled={approvalBusyId !== null}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="portal"
                          loading={approvalBusyId === application.id}
                          disabled={approvalBusyId !== null}
                          onClick={() => void handleApproval(application.id, "approved")}
                        >
                          Approve application
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          loading={approvalBusyId === application.id}
                          disabled={approvalBusyId !== null}
                          onClick={() => void handleApproval(application.id, "changes_requested")}
                        >
                          Request changes
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {expanded ? (
                    <div className="mt-4 border-t border-slate-200 pt-4">
                      <h3 className="text-sm font-semibold text-slate-900">Status history</h3>
                      {historyLoading ? (
                        <p className="mt-2 text-xs text-slate-600">Loading status history…</p>
                      ) : historyError !== null ? (
                        <p role="alert" className="mt-2 text-xs text-rose-700">
                          {historyError}
                        </p>
                      ) : history.length === 0 ? (
                        <p className="mt-2 text-xs text-slate-600">
                          No status events have been recorded yet.
                        </p>
                      ) : (
                        <ol className="mt-3 space-y-2">
                          {history.map((entry) => (
                            <li key={entry.id} className="text-xs text-slate-700">
                              <span className="font-semibold">{statusLabel(entry.toStatus)}</span>
                              {" · "}
                              {formatPortalDate(entry.createdAt)}
                              {entry.note ? ` · ${entry.note}` : ""}
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  ) : null}
                </PortalCard>
              </li>
            );
          })}
        </ul>
      ) : null}
    </PortalPageContainer>
  );
}
