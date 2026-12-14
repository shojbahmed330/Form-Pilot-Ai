import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { useOptionalAuth } from "../../auth/context";
import { navigate } from "../../lib/navigate";
import { findPortalNavItem } from "../navigation";
import { Link } from "./Link";
import { PortalIcon } from "./PortalIcon";

type PortalHeaderProps = {
  pathname: string;
  onOpenNavigation: () => void;
};

function customerDisplayName(user: User | null): string {
  if (user === null) return "Customer account";

  const metadata = user.user_metadata;
  const fullName = typeof metadata.full_name === "string" ? metadata.full_name.trim() : "";

  return fullName || user.email || "Customer account";
}

export function PortalHeader({ pathname, onOpenNavigation }: PortalHeaderProps) {
  const current = findPortalNavItem(pathname);
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const signingOutRef = useRef(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const displayName = customerDisplayName(user);
  const previewMode = auth !== null && !auth.configured;

  const closeMenu = useCallback((restoreFocus = false) => {
    const details = detailsRef.current;

    if (details !== null) {
      details.open = false;
    }

    if (restoreFocus) {
      summaryRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;

      if (detailsRef.current?.open === true && !detailsRef.current.contains(event.target)) {
        closeMenu(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && detailsRef.current?.open === true) {
        event.preventDefault();
        closeMenu(true);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeMenu]);

  useEffect(() => {
    closeMenu(false);
  }, [closeMenu, pathname]);

  const handleSignOut = async () => {
    if (auth === null || signingOutRef.current) return;

    signingOutRef.current = true;
    setSigningOut(true);
    setLogoutError(null);

    try {
      const result = await auth.signOut();

      if (result.error !== undefined) {
        setLogoutError(result.error);
        return;
      }

      navigate("/portal/login");
    } catch {
      setLogoutError("We couldn't sign you out. Please try again.");
    } finally {
      signingOutRef.current = false;
      setSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onOpenNavigation}
          className="grid h-11 w-11 touch-manipulation place-items-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-950 lg:hidden"
          aria-label="Open navigation"
        >
          <PortalIcon name="menu" className="h-5 w-5" />
        </button>

        <Link
          href="/portal"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-navy-900 text-[11px] font-bold tracking-tight text-white shadow-sm lg:hidden"
        >
          <span aria-hidden="true">FP</span>
          <span className="sr-only">FormPilot AI customer portal home</span>
        </Link>

        <div className="min-w-0 flex-1">
          <p className="hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-600 sm:block">
            Customer portal
          </p>
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold tracking-tight text-slate-900">
              {current.label}
            </h2>
            {current.comingSoon ? (
              <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500 sm:inline">
                Coming soon
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            disabled
            className="grid h-11 w-11 place-items-center rounded-xl text-slate-600 transition disabled:cursor-not-allowed"
            aria-label="Notifications are not available in this UI shell"
            title="Notifications will be available in a later task"
          >
            <PortalIcon name="bell" className="h-5 w-5" />
          </button>

          <details ref={detailsRef} className="group relative">
            <summary
              ref={summaryRef}
              className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-1.5 py-1.5 transition hover:bg-slate-100 [&::-webkit-details-marker]:hidden"
              aria-label="Open account menu"
            >
              <span className="grid h-8 w-8 place-items-center rounded-full border border-slate-200 bg-slate-50 text-slate-500">
                <PortalIcon name="user" className="h-4 w-4" />
              </span>
              <span className="hidden max-w-32 truncate text-xs font-medium text-slate-600 sm:block">
                {user === null ? "Account" : displayName}
              </span>
              <PortalIcon
                name="chevronDown"
                className="hidden h-4 w-4 text-slate-600 transition group-open:rotate-180 sm:block"
              />
            </summary>

            <div className="absolute right-0 top-full z-40 mt-2 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              <div className="border-b border-slate-100 px-4 py-3">
                {user === null ? (
                  <>
                    <p className="text-xs font-semibold text-slate-800">
                      {previewMode ? "Preview mode" : "Guest preview"}
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-slate-500">
                      {previewMode
                        ? "Authentication is not configured in this development environment."
                        : "Sign in to access your customer account."}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="truncate text-xs font-semibold text-slate-800">{displayName}</p>
                    {user.email === undefined ? null : (
                      <p className="mt-0.5 truncate text-xs text-slate-500">{user.email}</p>
                    )}
                    <p className="mt-0.5 text-[11px] text-slate-600">Customer account</p>
                  </>
                )}
              </div>

              {logoutError === null ? null : (
                <p
                  role="alert"
                  className="mx-1.5 mt-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-800"
                >
                  {logoutError}
                </p>
              )}

              <div className="p-1.5">
                <Link
                  href="/portal/settings"
                  onClick={() => closeMenu(false)}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 transition hover:bg-slate-50"
                >
                  <PortalIcon name="settings" className="h-4 w-4 text-slate-600" />
                  Account settings
                </Link>

                {user === null ? (
                  <Link
                    href="/portal/login"
                    onClick={() => closeMenu(false)}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                  >
                    <PortalIcon name="lock" className="h-4 w-4 text-slate-600" />
                    Sign in
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      void handleSignOut();
                    }}
                    disabled={signingOut}
                    aria-busy={signingOut}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <PortalIcon name="logout" className="h-4 w-4 text-slate-600" />
                    {signingOut ? "Signing out…" : "Sign out"}
                  </button>
                )}

                <button
                  type="button"
                  disabled
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-600 disabled:cursor-not-allowed"
                  title="Help and support will be added later"
                >
                  <PortalIcon name="sparkles" className="h-4 w-4" />
                  Help &amp; support
                </button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}
