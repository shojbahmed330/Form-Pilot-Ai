import { PortalCard } from "./PortalCard";
import { PortalIcon } from "./PortalIcon";

export function DocumentUploadPreview() {
  return (
    <PortalCard
      title="Upload documents"
      description="A preview of the document intake area for a future task."
      tone="muted"
      className="portal-card-enter h-full"
    >
      <div className="rounded-xl border border-dashed border-blue-200 bg-blue-50/40 px-4 py-7 text-center">
        <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl border border-blue-100 bg-white text-blue-600 shadow-sm">
          <PortalIcon name="upload" className="h-5 w-5" />
        </span>
        <p className="mt-3 text-sm font-semibold text-slate-800">Upload area coming soon</p>
        <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-slate-500">
          File selection, drag-and-drop, scanning, and secure storage are not connected yet.
        </p>

        <button
          type="button"
          disabled
          aria-describedby="upload-preview-note"
          title="Uploads are not available yet"
          className="mt-4 inline-flex min-h-10 cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-200 px-4 py-2 text-sm font-semibold text-slate-500"
        >
          <PortalIcon name="upload" className="h-4 w-4" />
          Upload documents
        </button>

        <p id="upload-preview-note" className="mt-3 text-[11px] leading-5 text-slate-400">
          Planned formats include PDF, JPEG, and PNG. File size limits are not finalized, and no
          upload is performed in this preview.
        </p>
      </div>
    </PortalCard>
  );
}
