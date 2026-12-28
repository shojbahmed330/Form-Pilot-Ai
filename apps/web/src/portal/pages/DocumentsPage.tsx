import { useCallback, useEffect, useState } from "react";
import { useOptionalAuth } from "../../auth/context";
import {
  loadCustomerVaultDocuments,
  PortalDataError,
  uploadVaultDocument,
  validateVaultUploadFile,
} from "../api";
import { DOCUMENT_CATEGORIES } from "../documents";
import { Alert } from "../components/Alert";
import { Badge, type BadgeTone } from "../components/Badge";
import { Button } from "../components/Button";
import { DocumentCategoryCard } from "../components/DocumentCategoryCard";
import { DocumentEmptyState } from "../components/DocumentEmptyState";
import { DocumentUploadPanel } from "../components/DocumentUploadPanel";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalIcon } from "../components/PortalIcon";
import { PortalPageContainer } from "../components/PortalPageContainer";
import { PortalSectionHeader } from "../components/PortalSectionHeader";
import { StatCard } from "../components/StatCard";
import type { VaultDocumentCategory, VaultDocumentRecord } from "../types";
import { formatPortalDate } from "../validation";

const CATEGORY_LABELS: Record<VaultDocumentCategory, string> = {
  cv: "CV / Résumé",
  passport: "Passport / identity",
  id_card: "ID card",
  proof_of_address: "Proof of address",
  other: "Other document",
};

function scanStatusLabel(document: VaultDocumentRecord): string {
  if (document.status !== "active") return "Unavailable";
  if (document.currentVersion === null) return "Upload incomplete";
  if (document.currentVersion.scanStatus === "pending") return "Scan pending";
  if (document.currentVersion.scanStatus === "clean") return "Available";
  if (document.currentVersion.scanStatus === "error") return "Scan error";
  return "Unavailable";
}

function scanStatusTone(document: VaultDocumentRecord): BadgeTone {
  if (document.status !== "active") return "neutral";
  if (document.currentVersion?.scanStatus === "clean") return "success";
  if (document.currentVersion?.scanStatus === "pending") return "warning";
  if (
    document.currentVersion?.scanStatus === "malicious" ||
    document.currentVersion?.scanStatus === "suspicious" ||
    document.currentVersion?.scanStatus === "error"
  ) {
    return "danger";
  }
  return "neutral";
}

function documentError(error: unknown): string {
  if (error instanceof PortalDataError) return error.message;
  return "We couldn't load your documents. Please try again.";
}

export function DocumentsPage() {
  const auth = useOptionalAuth();
  const configured = auth?.configured ?? false;
  const authenticated = auth?.status === "authenticated";
  const previewMode = !configured;
  const canLoad = configured && authenticated;
  const [documents, setDocuments] = useState<VaultDocumentRecord[]>([]);
  const [loading, setLoading] = useState(canLoad);
  const [error, setError] = useState<string | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [replaceBusyId, setReplaceBusyId] = useState<string | null>(null);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [replaceNotice, setReplaceNotice] = useState<string | null>(null);

  const loadDocuments = useCallback(async () => {
    if (!canLoad) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      setDocuments(await loadCustomerVaultDocuments());
    } catch (loadError) {
      setError(documentError(loadError));
    } finally {
      setLoading(false);
    }
  }, [canLoad]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  const handleReplace = async (document: VaultDocumentRecord, file: File) => {
    const fileError = validateVaultUploadFile(file);
    setReplaceNotice(null);
    setReplaceError(null);

    if (fileError !== null) {
      setReplaceError(fileError);
      return;
    }

    setReplaceBusyId(document.id);
    try {
      await uploadVaultDocument(file, document.category, document.id);
      setReplaceNotice("Document replaced and queued for security scan.");
      await loadDocuments();
    } catch (replaceFailure) {
      setReplaceError(
        replaceFailure instanceof PortalDataError
          ? replaceFailure.message
          : "We couldn't replace your document. Please try again.",
      );
    } finally {
      setReplaceBusyId(null);
    }
  };

  const handleUpload = async (file: File, category: VaultDocumentCategory) => {
    const fileError = validateVaultUploadFile(file);
    setUploadNotice(null);

    if (fileError !== null) {
      setUploadError(fileError);
      return;
    }

    setUploadError(null);
    setUploadBusy(true);

    try {
      await uploadVaultDocument(file, category);
      setUploadNotice("Document uploaded and queued for security scan.");
      await loadDocuments();
    } catch (uploadFailure) {
      setUploadError(
        uploadFailure instanceof PortalDataError
          ? uploadFailure.message
          : "We couldn't upload your document. Please try again.",
      );
    } finally {
      setUploadBusy(false);
    }
  };

  if (loading) {
    return (
      <PortalPageContainer
        eyebrow="Customer account"
        title="My Documents"
        description="Loading the documents associated with your customer account."
      >
        <div className="portal-page-enter space-y-5">
          <LoadingSkeletonCard label="Loading your documents" />
          <div className="grid gap-5 md:grid-cols-2">
            <LoadingSkeletonCard label="Loading document overview" />
            <LoadingSkeletonCard label="Loading document metadata" />
          </div>
        </div>
      </PortalPageContainer>
    );
  }

  if (error !== null) {
    return (
      <PortalPageContainer
        eyebrow="Customer account"
        title="My Documents"
        description="Your documents could not be loaded."
      >
        <div className="space-y-4">
          <Alert variant="error" title="We couldn't load your documents">
            {error}
          </Alert>
          <Button
            type="button"
            variant="portal"
            onClick={() => {
              void loadDocuments();
            }}
            className="w-full sm:w-auto"
          >
            Try again
          </Button>
        </div>
      </PortalPageContainer>
    );
  }

  const pendingCount = documents.filter(
    (document) => document.currentVersion?.scanStatus === "pending",
  ).length;
  const availableCount = documents.filter(
    (document) => document.status === "active" && document.currentVersion?.scanStatus === "clean",
  ).length;
  const unavailableCount = documents.filter(
    (document) =>
      document.status !== "active" ||
      ["suspicious", "malicious", "error"].includes(document.currentVersion?.scanStatus ?? ""),
  ).length;

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title="My Documents"
      description="Upload and track the customer-owned documents used in your applications."
      actions={
        <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600">
          <PortalIcon name="lock" className="h-3.5 w-3.5 text-blue-600" />
          Customer-owned vault
        </span>
      }
    >
      {previewMode ? (
        <Alert variant="info" title="Document vault is not connected">
          Connect Supabase to load and upload documents for your authenticated customer account. No
          document records are simulated in this preview.
        </Alert>
      ) : null}

      {replaceNotice === null ? null : (
        <Alert variant="success" title="Document replaced">
          {replaceNotice}
        </Alert>
      )}
      {replaceError === null ? null : (
        <Alert variant="error" title="Document replace">
          {replaceError}
        </Alert>
      )}

      <section className="portal-card-enter relative overflow-hidden rounded-2xl bg-navy-900 p-5 text-white shadow-[0_24px_60px_-32px_rgba(15,23,42,0.75)] sm:p-6">
        <div
          aria-hidden="true"
          className="absolute -right-16 -top-24 h-56 w-56 rounded-full bg-blue-500/25 blur-3xl"
        />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-white/15 bg-white/10 text-cyan-100">
              <PortalIcon name="documents" className="h-6 w-6" />
            </span>
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Your document vault</h2>
              <p className="mt-1 max-w-xl text-sm leading-6 text-slate-300">
                {authenticated && !previewMode
                  ? "Documents are loaded from your authenticated customer account and remain private until you authorize an application."
                  : "Document uploads and metadata are not connected in this preview."}
              </p>
            </div>
          </div>
          <Badge tone={previewMode ? "warning" : "success"}>
            {previewMode ? "Preview only" : "Private vault"}
          </Badge>
        </div>
      </section>

      <section aria-labelledby="document-overview-heading">
        <PortalSectionHeader
          id="document-overview-heading"
          title="Document overview"
          description="Real scan states for your uploaded vault documents."
        />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <StatCard
            label="Total documents"
            value={previewMode ? "—" : String(documents.length)}
            hint="Documents in your vault"
            icon="documents"
            accent="blue"
            badge={previewMode ? "Not connected" : "Live"}
          />
          <StatCard
            label="Scan pending"
            value={previewMode ? "—" : String(pendingCount)}
            hint="Waiting for security scan"
            icon="clock"
            accent="amber"
            badge={previewMode ? "Not connected" : "Live"}
          />
          <StatCard
            label="Available"
            value={previewMode ? "—" : String(availableCount)}
            hint="Clean scan and safe to use"
            icon="checkCircle"
            accent="emerald"
            badge={previewMode ? "Not connected" : "Live"}
          />
          <StatCard
            label="Unavailable"
            value={previewMode ? "—" : String(unavailableCount)}
            hint="Quarantined, failed, or revoked"
            icon="alertCircle"
            accent="amber"
            badge={previewMode ? "Not connected" : "Live"}
          />
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-600">
          Scan availability is a security state, not business verification or application approval.
        </p>
      </section>

      <div className="grid gap-5 xl:grid-cols-[1.4fr_0.8fr]">
        <PortalCard
          title="My Documents"
          description="Customer-owned documents and immutable current versions."
          className="portal-card-enter h-full"
        >
          {documents.length === 0 ? (
            <DocumentEmptyState
              {...(previewMode
                ? {
                    title: "Document vault is not connected",
                    description:
                      "Connect Supabase to load documents for your authenticated customer account.",
                    note: "No documents are simulated in this preview.",
                  }
                : {
                    note: "Uploads start in quarantine and become available after a clean security scan.",
                  })}
            />
          ) : (
            <ul className="space-y-3" aria-label="Your document records">
              {documents.map((document) => (
                <li
                  key={document.id}
                  className="flex items-start gap-3 rounded-xl border border-slate-200/70 bg-slate-50/60 p-4"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600">
                    <PortalIcon name="documents" className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900">
                        {CATEGORY_LABELS[document.category]}
                      </p>
                      <Badge tone={scanStatusTone(document)}>{scanStatusLabel(document)}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      {document.currentVersion === null
                        ? "No version registered"
                        : `Version ${document.currentVersion.version} · ${document.currentVersion.mimeType} · ${Math.max(1, Math.round(document.currentVersion.sizeBytes / 1024))} KB`}
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      Updated {formatPortalDate(document.updatedAt)}
                    </p>
                    <p className="mt-2 text-xs leading-5 text-slate-600">
                      The private Storage path is never displayed. Scan status does not imply
                      business approval or verification.
                    </p>
                    {document.status === "active" ? (
                      <label className="mt-3 inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-blue-100">
                        {replaceBusyId === document.id ? "Replacing…" : "Replace file"}
                        <input
                          type="file"
                          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/jpeg,image/png"
                          aria-label={`Replace ${CATEGORY_LABELS[document.category]} file`}
                          disabled={replaceBusyId !== null}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file !== undefined) void handleReplace(document, file);
                          }}
                          className="sr-only"
                        />
                      </label>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </PortalCard>

        <DocumentUploadPanel
          available={canLoad}
          busy={uploadBusy}
          error={uploadError}
          notice={uploadNotice}
          onUpload={(file, category) => {
            void handleUpload(file, category);
          }}
        />
      </div>

      <section aria-labelledby="document-categories-heading">
        <PortalSectionHeader
          id="document-categories-heading"
          title="Document categories"
          description="Guidance for choosing the right category when uploading a document."
        />
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {DOCUMENT_CATEGORIES.map((category) => (
            <DocumentCategoryCard key={category.id} category={category} />
          ))}
        </div>
      </section>

      <PortalCard
        title="Customer privacy"
        description="Your document workspace stays customer-scoped."
        tone="muted"
        className="portal-card-enter"
      >
        <p className="text-xs leading-5 text-slate-600">
          Document metadata is loaded only for your authenticated customer account through Supabase
          row-level policies. This page does not display other customers&apos; documents, Storage
          paths, signed URLs, business documents, or internal reviewer notes.
        </p>
        <p className="mt-3 text-[11px] leading-5 text-slate-600">
          Pending account deletion blocks customer document reads and uploads through the existing
          policies.
        </p>
      </PortalCard>
    </PortalPageContainer>
  );
}
