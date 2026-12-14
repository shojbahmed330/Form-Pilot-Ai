import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "../portal/components/Button";
import { PortalIcon } from "../portal/components/PortalIcon";

type AppErrorBoundaryProps = {
  children: ReactNode;
};

type AppErrorBoundaryState = {
  hasError: boolean;
  errorName: string | null;
  errorMessage: string | null;
};

const isDevelopment = Boolean(import.meta.env.DEV);

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorName: null,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    if (error instanceof Error) {
      return { hasError: true, errorName: error.name, errorMessage: error.message };
    }

    return { hasError: true, errorName: "Error", errorMessage: null };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (isDevelopment) {
      console.error("Unhandled application render error", error, info.componentStack);
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorName: null, errorMessage: null });
  };

  private handleReload = (): void => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main
        id="app-main"
        tabIndex={-1}
        role="alert"
        className="flex min-h-screen items-center justify-center bg-[#f4f7fb] px-4 py-10 text-slate-900 outline-none"
      >
        <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04),0_24px_60px_-32px_rgba(15,23,42,0.35)]">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-rose-200 bg-rose-50 text-rose-700">
            <PortalIcon name="alertCircle" className="h-5 w-5" />
          </span>
          <h1 className="mt-5 text-lg font-semibold tracking-tight text-slate-950">
            Something went wrong
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            This screen could not be displayed. You can try again, or reload the application.
          </p>
          {isDevelopment && this.state.errorName !== null ? (
            <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-left text-xs leading-5 text-slate-600">
              <span className="font-semibold">{this.state.errorName}</span>
              {this.state.errorMessage ? `: ${this.state.errorMessage}` : ""}
            </p>
          ) : null}
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <Button type="button" variant="portal" onClick={this.handleRetry} className="w-full">
              Try again
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={this.handleReload}
              className="w-full"
            >
              Reload application
            </Button>
          </div>
        </div>
      </main>
    );
  }
}
