export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-3 text-sm text-slate-600"
    >
      <span
        aria-hidden="true"
        className="h-5 w-5 animate-spin rounded-full border-2 border-teal-700 border-t-transparent"
      />
      <span>{label}</span>
    </div>
  );
}

export function FullPageLoader({ label = "Loading your account" }: { label?: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-6">
      <Spinner label={label} />
    </div>
  );
}
