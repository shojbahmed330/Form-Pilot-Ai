import { PortalIcon } from "../portal/components/PortalIcon";

export function PreviewModeBanner() {
  return (
    <div
      role="status"
      className="flex items-start justify-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-xs leading-5 text-amber-900 sm:items-center"
    >
      <PortalIcon name="alertCircle" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 sm:mt-0" />
      <p className="max-w-3xl">
        <span className="font-semibold">Preview mode.</span> Authentication is not configured in
        this development environment. Portal data is not protected here.
      </p>
    </div>
  );
}
