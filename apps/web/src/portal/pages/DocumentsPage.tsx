import { DOCUMENT_CATEGORIES } from "../documents";
import { DocumentCategoryCard } from "../components/DocumentCategoryCard";
import { DocumentEmptyState } from "../components/DocumentEmptyState";
import { DocumentUploadPreview } from "../components/DocumentUploadPreview";
import { PortalCard } from "../components/PortalCard";
import { PortalIcon } from "../components/PortalIcon";
import { PortalPageContainer } from "../components/PortalPageContainer";
import { PortalSectionHeader } from "../components/PortalSectionHeader";
import { StatCard } from "../components/StatCard";

const overviewCards = [
  {
    label: "Total documents",
    hint: "All documents in your workspace.",
    icon: "documents",
    accent: "blue",
  },
  {
    label: "Under review",
    hint: "Documents currently being checked.",
    icon: "clock",
    accent: "cyan",
  },
  {
    label: "Action required",
    hint: "Documents that need your attention.",
    icon: "alertCircle",
    accent: "amber",
  },
  {
    label: "Approved documents",
    hint: "Documents accepted for your applications.",
    icon: "checkCircle",
    accent: "emerald",
  },
] as const;

const guidanceItems = [
  "Keep important supporting documents organized by category.",
  "Provide clear and readable document files.",
  "Check document status when document data is connected.",
  "Follow any additional document requests for an application.",
  "Upload only documents relevant to the requested service.",
] as const;

export function DocumentsPage() {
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
                Keep identity, education, employment, and supporting documents organized for your
                applications.
              </p>
              <p className="mt-1 text-xs text-slate-400">No document data is connected yet.</p>
            </div>
          </div>
          <span className="inline-flex w-fit items-center gap-2 whitespace-nowrap rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-cyan-100">
            <PortalIcon name="shield" className="h-3.5 w-3.5" />
            Preview only
          </span>
        </div>
      </section>

      <section aria-labelledby="document-overview-heading">
        <PortalSectionHeader
          id="document-overview-heading"
          title="Document overview"
          description="A summary of your document activity will appear here once documents are connected."
          action={
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-slate-400" />
              No live data
            </span>
          }
        />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {overviewCards.map((card, index) => (
            <div
              key={card.label}
              className="portal-card-enter h-full"
              style={{ animationDelay: `${index * 40}ms` }}
            >
              <StatCard
                label={card.label}
                value="—"
                hint={card.hint}
                icon={card.icon}
                accent={card.accent}
                badge="Not connected"
              />
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-400">
          No document counts, statuses, or records are simulated in this preview.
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
      </section>

      <div className="grid gap-5 xl:grid-cols-[1.4fr_0.8fr]">
        <PortalCard
          title="My Documents"
          description="View documents associated with your personal service and application workflows."
          className="portal-card-enter h-full"
        >
          <DocumentEmptyState />
        </PortalCard>

        <DocumentUploadPreview />
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">
        <PortalCard
          title="Document guidance"
          description="A few practical reminders for when uploads are connected."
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
          <p className="mt-4 text-[11px] leading-5 text-slate-400">
            Guidance is informational only. No document is uploaded, scanned, or processed in this
            preview.
          </p>
        </PortalCard>

        <PortalCard
          title="Customer privacy"
          description="Your document workspace stays customer-scoped."
          tone="muted"
          className="portal-card-enter h-full"
        >
          <p className="text-xs leading-5 text-slate-600">
            This page represents your own customer document workspace. It does not display other
            customers&apos; documents or personal information, business documents, staff-only
            attachments, or internal reviewer notes.
          </p>
          <p className="mt-3 text-[11px] leading-5 text-slate-400">
            Document storage, access policies, and staff permissions are not connected or verified
            in this preview.
          </p>
        </PortalCard>
      </div>
    </PortalPageContainer>
  );
}
