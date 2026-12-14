import { PortalIcon } from "./PortalIcon";

type DocumentEmptyStateProps = {
  title?: string;
  description?: string;
  note?: string;
};

export function DocumentEmptyState({
  title = "No documents yet",
  description = "Your uploaded documents will appear here. Once documents are added to your account, you can view their details and track their status.",
  note = "Uploads are not connected in this preview.",
}: DocumentEmptyStateProps) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-5 py-10 text-center">
      <div aria-hidden="true" className="relative h-20 w-24">
        <span className="absolute left-2 top-4 h-14 w-11 -rotate-6 rounded-lg border border-slate-200 bg-white shadow-sm" />
        <span className="absolute right-2 top-4 h-14 w-11 rotate-6 rounded-lg border border-slate-200 bg-white shadow-sm" />
        <span className="absolute left-1/2 top-0 grid h-16 w-12 -translate-x-1/2 place-items-center rounded-lg border border-blue-100 bg-white text-blue-600 shadow-sm">
          <PortalIcon name="documents" className="h-6 w-6" />
        </span>
      </div>

      <h3 className="mt-5 text-base font-semibold text-slate-900">{title}</h3>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">{description}</p>

      <span className="mt-5 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-500">
        <PortalIcon name="lock" className="h-3.5 w-3.5" />
        Only your own documents will appear here.
      </span>

      <p className="mt-3 text-xs text-slate-400">{note}</p>
    </div>
  );
}
