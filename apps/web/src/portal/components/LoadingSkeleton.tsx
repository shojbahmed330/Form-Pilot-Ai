type LoadingSkeletonProps = {
  lines?: number;
  className?: string;
  label?: string;
};

export function LoadingSkeleton({ lines = 3, className, label = "Loading" }: LoadingSkeletonProps) {
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      <div className="space-y-2.5" aria-hidden="true">
        {Array.from({ length: lines }, (_, index) => (
          <div
            key={index}
            className="portal-skeleton h-3 rounded-full"
            style={{ width: `${Math.max(42, 100 - index * 14)}%` }}
          />
        ))}
      </div>
    </div>
  );
}

export function LoadingSkeletonCard({ label = "Loading card" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm"
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="space-y-4">
        <div className="portal-skeleton h-3 w-24 rounded-full" />
        <div className="portal-skeleton h-8 w-36 rounded-lg" />
        <div className="space-y-2">
          <div className="portal-skeleton h-2.5 w-full rounded-full" />
          <div className="portal-skeleton h-2.5 w-2/3 rounded-full" />
        </div>
      </div>
    </div>
  );
}
