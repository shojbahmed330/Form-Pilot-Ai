import { useCallback, useEffect, useState } from "react";
import { useOptionalAuth } from "../../auth/context";
import { loadCustomerDocuments, PortalDataError } from "../api";
import { DOCUMENT_CATEGORIES } from "../documents";
import { Alert } from "../components/Alert";
import { Button } from "../components/Button";
import { DocumentCategoryCard } from "../components/DocumentCategoryCard";
import { DocumentEmptyState } from "../components/DocumentEmptyState";
import { DocumentUploadPreview } from "../components/DocumentUploadPreview";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalIcon } from "../components/PortalIcon";
import { PortalPageContainer } from "../components/PortalPageContainer";
import { PortalSectionHeader } from "../components/PortalSectionHeader";
import { StatCard } from "../components/StatCard";
import type { CustomerDocumentRecord } from "../types";
import { formatPortalDate } from "../validation";

const statusCards = [
  {
    label: "Under review",
    hint: "Status metadata is not stored in the current document index.",
    icon: "clock",
    accent: "cyan",
  },
  {
    label: "Action required",
    hint: "Status metadata is not stored in the current document index.",
    icon: "alertCircle",
    accent: "amber",
  },
  {
    label: "Approved documents",
    hint: "Status metadata is not stored in the current document index.",
    icon: "checkCircle",
    accent: "emerald",
  },
] as const;

const guidanceItems = [
  "Keep important supporting documents organized by category.",
  "Provide clear and readable document files.",
  "Document statuses will appear when the metadata schema supports them.",
  "Follow any additional document requests for an application.",
  "Uploads will be connected in a later task; this page is read-only.",
] as const;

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
  const [documents, setDocuments] = useState<CustomerDocumentRecord[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(canLoad);
  const [error, setError] = useState<string | null>(null);

  const loadDocuments = useCallback(async () => {
    if (!canLoad) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const result = await loadCustomerDocuments();
      setDocuments(result.documents);
      setTotal(result.total);
    } catch (loadError) {
      setError(documentError(loadError));
    } finally {
      setLoading(false);
    }
  }, [canLoad]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  if (loading) {
    return (
      <PortalPageContainer
        eyebrow="Customer account"
        title="My Documents"
        description="Loading the document metadata associated with your customer account."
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
        description="Your document metadata could not be loaded."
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

  const totalValue = previewMode ? "—" : total === null ? "—" : String(total);
  const connectionLabel = previewMode ? "Not connected" : "Live";
  const totalHint = previewMode
    ? "Document metadata is not connected in this environment."
    : "Document records associated with your customer account.";

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title="My Documents"
      description="Manage and keep track of the documents associated with your applications."
      actions={
        <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600">
          <PortalIcon name="lock" className="h-3.5 w-3.5 text-blue-600" />
          Customer-only workspace
        </span>
      }
    >
      <section className="portal-card-enter relative overflow-hidden rounded-2xl bg-navy-900 p-5 text-white shadow-[0_24px_60px_-32px_rgba(15,23,42,0.75)] sm:p-6">
        <div
          aria-hidden="true"
          className="absolute -right-16 -top-24 h-56 w-56 rounded-full bg-blue-500/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-24 left-1/3 h-48 w-48 rounded-full bg-cyan-400/10 blur-3xl"
        />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-white/15 bg-white/10 text-cyan-100">
              <PortalIcon name="documents" className="h-6 w-6" />
            </span>
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Your document workspace</h2>
              <p className="mt-1 max-w-xl text-sm leading-6 text-slate-300">
                {previewMode
                  ? "Document metadata is not configured in this environment. No records are simulated here."
                  : "These document records are loaded from your authenticated customer account."}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {previewMode
                  ? "No document data is connected yet."
                  : `${total ?? 0} document record${total === 1 ? "" : "s"} associated with your account.`}
              </p>
            </div>
          </div>
          <span className="inline-flex w-fit items-center gap-2 whitespace-nowrap rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-cyan-100">
            <PortalIcon name="shield" className="h-3.5 w-3.5" />
            {previewMode ? "Preview only" : "Read-only"}
          </span>
        </div>
      </section>

      <section aria-labelledby="document-overview-heading">
        <PortalSectionHeader
          id="document-overview-heading"
          title="Document overview"
          description="A summary of the document metadata available for your customer account."
          action={
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-slate-400" />
              {previewMode ? "No live data" : "Read-only"}
            </span>
          }
        />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <div className="portal-card-enter h-full">
            <StatCard
              label="Total documents"
              value={totalValue}
              hint={totalHint}
              icon="documents"
              accent="blue"
              badge={connectionLabel}
            />
          </div>
          {statusCards.map((card, index) => (
            <div
              key={card.label}
              className="portal-card-enter h-full"
              style={{ animationDelay: `${(index + 1) * 40}ms` }}
            >
              <StatCard
                label={card.label}
                value="—"
                hint={card.hint}
                icon={card.icon}
                accent={card.accent}
                badge="Not stored"
              />
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-600">
          The current document index stores object references and creation dates. It does not store
          document names, categories, file types, or review statuses.
        </p>
      </section>

      <section aria-labelledby="document-categories-heading">
        <PortalSectionHeader
          id="document-categories-heading"
          title="Document categories"
          description="Organizational suggestions for the documents that may support your applications. Not every category is required."
        />
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {DOCUMENT_CATEGORIES.map((category) => (
            <DocumentCategoryCard key={category.id} category={category} />
          ))}
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-600">
          Category metadata is not stored in the current document index, so these categories are
          guidance only.
        </p>
      </section>

      <div className="grid gap-5 xl:grid-cols-[1.4fr_0.8fr]">
        <PortalCard
          title="My Documents"
          description="View documents associated with your personal service and application workflows."
          className="portal-card-enter h-full"
        >
          {documents.length === 0 ? (
            <DocumentEmptyState
              {...(previewMode
                ? {
                    title: "Document metadata is not connected",
                    description:
                      "Connect Supabase to load the document records associated with your authenticated customer account.",
                    note: "No document records are simulated in this preview.",
                  }
                : {
                    note: "Uploads are not connected in this read-only task.",
                  })}
            />
          ) : (
            <ul className="space-y-3" aria-label="Your document records">
              {documents.map((document) => (
                <li
                  key={document.id}
                  className="flex items-start gap-3 rounded-xl border border-slate-200/70 bg-slate-50/60 p-4"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-500">
                    <PortalIcon name="documents" className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900">Document</p>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                        Metadata only
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Added {formatPortalDate(document.createdAt)}
                    </p>
                    <p className="mt-2 text-xs leading-5 text-slate-600">
                      Name, category, file type, and review status are not stored in the current
                      document index. The private Storage path is not displayed.
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </PortalCard>

        <DocumentUploadPreview />
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">
        <PortalCard
          title="Document guidance"
          description="A few practical reminders for when document uploads are connected."
          tone="muted"
          className="portal-card-enter h-full"
        >
          <ul className="grid gap-3 sm:grid-cols-2">
            {guidanceItems.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <PortalIcon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                <span className="text-xs leading-5 text-slate-600">{item}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[11px] leading-5 text-slate-600">
            This task is read-only. No document is uploaded, downloaded, scanned, or processed.
          </p>
        </PortalCard>

        <PortalCard
          title="Customer privacy"
          description="Your document workspace stays customer-scoped."
          tone="muted"
          className="portal-card-enter h-full"
        >
          <p className="text-xs leading-5 text-slate-600">
            Document metadata is loaded only for your authenticated customer account through
            Supabase row-level policies. This page does not display other customers&apos; documents,
            Storage paths, signed URLs, business documents, or internal reviewer notes.
          </p>
          <p className="mt-3 text-[11px] leading-5 text-slate-600">
            Pending account deletion blocks customer document reads through the existing policies.
          </p>
        </PortalCard>
      </div>
    </PortalPageContainer>
  );
}
