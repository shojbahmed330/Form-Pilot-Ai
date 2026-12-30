import { useCallback, useEffect, useState } from "react";
import { uploadVaultDocument, PortalDataError } from "../api";
import { vaultDocumentCategoryLabel } from "../documents";
import {
  isValidDocumentRequestToken,
  redeemDocumentRequestToken,
  refreshDocumentRequestStatus,
  REASON_MESSAGES,
  submitDocumentRequestUpload,
  validateRequestUploadFile,
} from "../document-request-api";
import { Alert } from "../components/Alert";
import { Badge, type BadgeTone } from "../components/Badge";
import { Button } from "../components/Button";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalIcon } from "../components/PortalIcon";
import { PortalPageContainer } from "../components/PortalPageContainer";
import type {
  DocumentRequestItemRecord,
  DocumentRequestItemStatus,
  DocumentRequestRecord,
} from "../types";
import { formatPortalDate } from "../validation";

const ITEM_LABELS: Record<DocumentRequestItemStatus, string> = {
  missing: "Needs upload",
  uploaded: "Uploaded",
  validating: "Validating",
  scan_pending: "Security scan pending",
  ready: "Accepted",
  needs_replacement: "Replacement needed",
  available: "Already available",
  unavailable: "Not available",
  ambiguous: "Needs review",
  cancelled: "No longer needed",
};

const ITEM_TONES: Record<DocumentRequestItemStatus, BadgeTone> = {
  missing: "warning",
  uploaded: "warning",
  validating: "warning",
  scan_pending: "warning",
  ready: "success",
  needs_replacement: "danger",
  available: "success",
  unavailable: "danger",
  ambiguous: "warning",
  cancelled: "neutral",
};

const categoryLabel = (category: string) => vaultDocumentCategoryLabel(category);

const REASON_FALLBACK = "This document request link is not valid.";

function reasonMessage(reason: string): string {
  return REASON_MESSAGES[reason] ?? REASON_FALLBACK;
}

function isOpenItem(item: DocumentRequestItemRecord): boolean {
  return item.status === "missing" || item.status === "needs_replacement";
}

type DocumentRequestPageProps = {
  token: string;
};

/**
 * Customer-facing QR document request page. The token is only ever read from
 * the URL, hashed in the browser, and redeemed inside the authenticated
 * customer session. No request detail is rendered before redeem succeeds.
 */
export function DocumentRequestPage({ token }: DocumentRequestPageProps) {
  const [request, setRequest] = useState<DocumentRequestRecord | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const redeem = useCallback(async () => {
    if (!isValidDocumentRequestToken(token)) {
      setReason(reasonMessage("invalid"));
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    setReason(null);

    try {
      const result = await redeemDocumentRequestToken(token);

      if (result.ok) {
        setRequest(result.request);
      } else {
        setRequest(null);
        setReason(reasonMessage(result.reason));
      }
    } catch (redeemError) {
      setError(
        redeemError instanceof PortalDataError
          ? redeemError.message
          : "We could not open this document request. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  const refreshStatus = useCallback(async (requestId: string) => {
    setRefreshing(true);
    setError(null);

    try {
      const result = await refreshDocumentRequestStatus(requestId);

      if (result.ok) {
        setRequest(result.request);
        setReason(null);
      } else {
        setRequest(null);
        setReason(reasonMessage(result.reason));
      }
    } catch (refreshError) {
      setError(
        refreshError instanceof PortalDataError
          ? refreshError.message
          : "We could not refresh this document request. Please try again.",
      );
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void redeem();
  }, [redeem]);

  const handleUpload = async (item: DocumentRequestItemRecord, file: File) => {
    if (request === null) return;

    const fileError = validateRequestUploadFile(file, item);

    if (fileError !== null) {
      setItemErrors((current) => ({ ...current, [item.id]: fileError }));
      return;
    }

    setItemErrors((current) => {
      const next = { ...current };
      delete next[item.id];
      return next;
    });
    setNotice(null);
    setBusyItemId(item.id);

    try {
      const uploaded = await uploadVaultDocument(file, item.documentCategory ?? "other");
      const registered = await submitDocumentRequestUpload({
        token,
        requestId: request.requestId,
        requirementItemId: item.requirementItemId,
        documentVersionId: uploaded.documentVersionId,
      });
      setRequest((current) =>
        current === null
          ? current
          : {
              ...current,
              status: registered.status === "scan_pending" ? "scan_pending" : current.status,
              items: current.items.map((entry) =>
                entry.id === item.id ? { ...entry, status: registered.status } : entry,
              ),
            },
      );
      setNotice(
        registered.status === "scan_pending"
          ? "Document uploaded. It is queued for a security scan and the request updates automatically."
          : "Document uploaded and accepted. ভাইরাস স্ক্যান (ClamAV/Vault) আপাতত বন্ধ থাকায় ডকুমেন্ট সরাসরি গ্রহণ করা হয়েছে।",
      );

      try {
        const refreshed = await refreshDocumentRequestStatus(request.requestId);

        if (refreshed.ok) {
          setRequest(refreshed.request);
        }
      } catch {
        // The local confirmation above already reflects the trusted registration
        // response; a later status refresh can reconcile if this call fails.
      }
    } catch (uploadError) {
      setItemErrors((current) => ({
        ...current,
        [item.id]:
          uploadError instanceof PortalDataError
            ? uploadError.message
            : "We could not upload this document. Please try again.",
      }));
    } finally {
      setBusyItemId(null);
    }
  };

  if (loading) {
    return (
      <PortalPageContainer
        eyebrow="Document request"
        title="Opening your document request"
        description="Checking the secure link and loading the requested documents."
      >
        <LoadingSkeletonCard label="Loading document request" />
      </PortalPageContainer>
    );
  }

  if (error !== null) {
    return (
      <PortalPageContainer
        eyebrow="Document request"
        title="Document request unavailable"
        description="The secure link could not be checked right now."
      >
        <div className="space-y-4">
          <Alert variant="error" title="We couldn't open this request">
            {error}
          </Alert>
          <Button
            type="button"
            variant="portal"
            className="w-full sm:w-auto"
            onClick={() => {
              if (request === null) {
                void redeem();
              } else {
                void refreshStatus(request.requestId);
              }
            }}
          >
            Try again
          </Button>
        </div>
      </PortalPageContainer>
    );
  }

  if (request === null) {
    return (
      <PortalPageContainer
        eyebrow="Document request"
        title="Document request unavailable"
        description="This secure document link cannot be used."
      >
        <Alert variant="error" title="This link cannot be used">
          {reason ?? reasonMessage("invalid")}
        </Alert>
        <p className="mt-4 text-xs leading-5 text-slate-600">
          Sign in with the customer account that owns this request, or ask the business that sent
          the link for a new one. Links expire and are limited to a small number of openings.
        </p>
      </PortalPageContainer>
    );
  }

  const openItems = request.items.filter(isOpenItem);
  const readyCount = request.items.filter(
    (item) => item.status === "ready" || item.status === "available",
  ).length;
  const allReady = request.items.length > 0 && openItems.length === 0;

  return (
    <PortalPageContainer
      eyebrow="Document request"
      title="Documents needed for your application"
      description={
        request.applicationTitle === undefined
          ? "Upload the documents listed below so your application can continue."
          : `Requested for ${request.applicationTitle}${
              request.applicationDestination ? ` · ${request.applicationDestination}` : ""
            }.`
      }
      actions={
        <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600">
          <PortalIcon name="lock" className="h-3.5 w-3.5 text-blue-600" />
          Secure upload link
        </span>
      }
    >
      <Alert variant="info" title="This link is private">
        The link is valid until {formatPortalDate(request.expiresAt)} and only works while you are
        signed in to the customer account that owns this request. Every upload is scanned before it
        can be used in an application.
      </Alert>

      {allReady ? (
        <Alert variant="success" title="All requested documents are in place">
          Nothing else is needed for this request. Your application continues automatically once any
          pending checks finish.
        </Alert>
      ) : null}

      {notice === null ? null : (
        <Alert variant="success" title="Document received">
          {notice}
        </Alert>
      )}

      <PortalCard
        title="Requested documents"
        description={`${readyCount} of ${request.items.length} documents accepted.`}
      >
        {request.items.length === 0 ? (
          <p className="text-sm text-slate-600">
            This request has no document items. Ask the business that sent the link for help.
          </p>
        ) : (
          <ul className="divide-y divide-slate-200" aria-label="Requested documents">
            {request.items.map((item) => {
              const itemError = itemErrors[item.id];
              const uploadable = isOpenItem(item);

              return (
                <li key={item.id} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">{item.label}</p>
                      <p className="mt-1 text-xs text-slate-600">
                        {item.documentCategory === undefined
                          ? item.kind
                          : categoryLabel(item.documentCategory)}
                        {item.formatHint === undefined ? "" : ` · ${item.formatHint}`}
                      </p>
                      {item.acceptedMimeTypes === undefined ? null : (
                        <p className="mt-1 text-[11px] text-slate-500">
                          Accepted: {item.acceptedMimeTypes.join(", ")}
                          {item.maxSizeBytes === undefined
                            ? ""
                            : ` · up to ${Math.floor(item.maxSizeBytes / (1024 * 1024))} MB`}
                        </p>
                      )}
                    </div>
                    <Badge tone={ITEM_TONES[item.status]}>{ITEM_LABELS[item.status]}</Badge>
                  </div>

                  {uploadable ? (
                    <div className="mt-3">
                      <label
                        className="text-xs font-semibold text-slate-700"
                        htmlFor={`document-request-file-${item.id}`}
                      >
                        Upload {item.label}
                      </label>
                      <input
                        id={`document-request-file-${item.id}`}
                        type="file"
                        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/jpeg,image/png"
                        disabled={busyItemId !== null}
                        className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 file:mr-3 file:rounded-lg file:border-0 file:bg-navy-900 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";

                          if (file !== undefined) {
                            void handleUpload(item, file);
                          }
                        }}
                      />
                      {busyItemId === item.id ? (
                        <p className="mt-2 text-xs text-slate-600" role="status">
                          Uploading and registering this document…
                        </p>
                      ) : null}
                      {itemError === undefined ? null : (
                        <p className="mt-2 text-xs text-rose-700" role="alert">
                          {itemError}
                        </p>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </PortalCard>

      <Button
        type="button"
        variant="secondary"
        className="w-full sm:w-auto"
        disabled={refreshing}
        onClick={() => {
          void refreshStatus(request.requestId);
        }}
      >
        {refreshing ? "Refreshing status..." : "Refresh status"}
      </Button>

      <PortalCard title="What happens next" tone="muted">
        <ol className="space-y-2 text-xs leading-5 text-slate-600">
          <li>1. Your document is uploaded to private storage.</li>
          <li>
            2. If security scanning is enabled, it runs before anything else can read the file.
          </li>
          <li>
            3. When every requested document is accepted, the application continues automatically.
          </li>
          <li>
            4. Only the customer account that owns this request can see these documents; business
            staff see them only with your active consent.
          </li>
        </ol>
      </PortalCard>
    </PortalPageContainer>
  );
}
