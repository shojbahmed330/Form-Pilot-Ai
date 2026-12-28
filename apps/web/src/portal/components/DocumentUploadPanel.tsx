import { useId, useState } from "react";
import { Button } from "./Button";
import { PortalCard } from "./PortalCard";
import { PortalIcon } from "./PortalIcon";
import { SelectField } from "./SelectField";
import type { VaultDocumentCategory } from "../types";

const CATEGORY_OPTIONS = [
  { value: "cv", label: "CV / Résumé" },
  { value: "passport", label: "Passport / identity document" },
  { value: "id_card", label: "ID card" },
  { value: "proof_of_address", label: "Proof of address" },
  { value: "other", label: "Other supporting document" },
] as const;

type DocumentUploadPanelProps = {
  available: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  onUpload: (file: File, category: VaultDocumentCategory) => void;
};

export function DocumentUploadPanel({
  available,
  busy,
  error,
  notice,
  onUpload,
}: DocumentUploadPanelProps) {
  const inputId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState<VaultDocumentCategory>("cv");

  return (
    <PortalCard
      title="Upload a document"
      description="Files upload to a private quarantine bucket and stay unavailable until security scanning is clean."
      tone="muted"
      className="portal-card-enter h-full"
    >
      {!available ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-6 text-center">
          <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500">
            <PortalIcon name="upload" className="h-5 w-5" />
          </span>
          <p className="mt-3 text-sm font-semibold text-slate-800">Document upload not connected</p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-slate-600">
            Connect authentication and configure the vault bucket to upload documents. No upload is
            simulated in this preview.
          </p>
        </div>
      ) : (
        <form
          className="space-y-4"
          aria-label="Upload document"
          onSubmit={(event) => {
            event.preventDefault();
            if (file === null || busy) return;
            onUpload(file, category);
            setFile(null);
          }}
        >
          <div>
            <label htmlFor={inputId} className="block text-sm font-medium text-slate-700">
              Document file
            </label>
            <input
              id={inputId}
              type="file"
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/jpeg,image/png"
              disabled={busy}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              className="mt-2 block min-h-11 w-full cursor-pointer rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
            <p className="mt-1.5 text-xs text-slate-600">
              PDF or Word (.docx) up to 50 MB, or JPEG/PNG up to 30 MB. Files remain unverified
              until scanned and reviewed.
            </p>
          </div>
          <SelectField
            label="Document category"
            value={category}
            onChange={(event) => setCategory(event.target.value as VaultDocumentCategory)}
            options={CATEGORY_OPTIONS}
            disabled={busy}
          />
          {error === null ? null : (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-900"
            >
              {error}
            </div>
          )}
          {notice === null ? null : (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-900"
            >
              {notice}
            </div>
          )}
          <Button
            type="submit"
            variant="portal"
            loading={busy}
            disabled={file === null}
            className="w-full"
          >
            <PortalIcon name="upload" className="h-4 w-4" />
            Upload document
          </Button>
        </form>
      )}
    </PortalCard>
  );
}
