import { Button } from "../portal/components/Button";
import { PortalIcon } from "../portal/components/PortalIcon";

type SessionErrorProps = {
  title: string;
  description: string;
  onRetry?: (() => void) | undefined;
};

export function SessionError({ title, description, onRetry }: SessionErrorProps) {
  return (
    <>
      <a
        href="#app-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to session message
      </a>
      <main
        id="app-main"
        tabIndex={-1}
        className="flex min-h-screen items-center justify-center bg-[#f4f7fb] px-4 py-10 outline-none"
      >
        <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04),0_24px_60px_-32px_rgba(15,23,42,0.35)]">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-rose-100 bg-rose-50 text-rose-600">
            <PortalIcon name="alertCircle" className="h-5 w-5" />
          </span>

          <h1 className="mt-5 text-lg font-semibold tracking-tight text-slate-950">{title}</h1>
          <p role="alert" className="mt-2 text-sm leading-6 text-slate-500">
            {description}
          </p>

          {onRetry === undefined ? null : (
            <Button type="button" variant="portal" onClick={onRetry} className="mt-6 w-full">
              Try again
            </Button>
          )}

          <a
            href="/"
            className="mt-4 inline-flex min-h-11 items-center justify-center text-xs font-semibold text-blue-700 underline-offset-4 transition hover:underline focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
          >
            Return to home
          </a>

          <p className="mt-4 text-[11px] leading-5 text-slate-600">
            If this continues, return later or contact support through your service provider.
          </p>
        </div>
      </main>
    </>
  );
}
