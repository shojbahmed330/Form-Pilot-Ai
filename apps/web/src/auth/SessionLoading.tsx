type SessionLoadingProps = {
  title?: string;
  description?: string;
};

export function SessionLoading({
  title = "Checking your session",
  description = "Please wait while we confirm access to your customer portal.",
}: SessionLoadingProps) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f4f7fb] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04),0_24px_60px_-32px_rgba(15,23,42,0.35)]">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-navy-900 text-sm font-bold tracking-tight text-white shadow-sm">
          FP
        </span>

        <div role="status" aria-live="polite" className="mt-5">
          <h1 className="text-lg font-semibold tracking-tight text-slate-950">{title}</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">{description}</p>
        </div>

        <div aria-hidden="true" className="mt-6 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full w-1/2 animate-pulse rounded-full bg-blue-600" />
        </div>

        <p className="mt-4 text-[11px] leading-5 text-slate-600">
          No portal data is shown until your session is confirmed.
        </p>
      </div>
    </main>
  );
}
