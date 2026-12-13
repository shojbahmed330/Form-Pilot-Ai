import type { ReactNode } from "react";
import { usePathname } from "../../lib/navigate";
import { Button } from "./Button";
import { Link } from "./Link";

type PortalLayoutProps = {
  email: string;
  children: ReactNode;
  onSignOut: () => Promise<void>;
};

const navItems = [
  { href: "/portal", label: "Dashboard" },
  { href: "/portal/profile", label: "Profile" },
  { href: "/portal/documents", label: "Documents" },
] as const;

export function PortalLayout({ email, children, onSignOut }: PortalLayoutProps) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center justify-between gap-4">
            <Link href="/portal" className="flex items-center gap-3">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-teal-700 text-sm font-bold text-white">
                FP
              </span>
              <span>
                <span className="block text-sm font-semibold leading-tight">FormPilot AI</span>
                <span className="block text-xs text-slate-500">Customer portal</span>
              </span>
            </Link>
            <div className="flex items-center gap-2 lg:hidden">
              <span className="max-w-40 truncate text-xs text-slate-500">{email}</span>
              <Button variant="ghost" onClick={() => void onSignOut()}>
                Sign out
              </Button>
            </div>
          </div>

          <nav aria-label="Customer portal" className="flex gap-1 overflow-x-auto pb-1 lg:pb-0">
            {navItems.map((item) => {
              const active =
                item.href === "/portal"
                  ? pathname === "/portal" || pathname === "/portal/dashboard"
                  : pathname.startsWith(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition ${
                    active
                      ? "bg-teal-50 text-teal-800"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="hidden items-center gap-3 lg:flex">
            <span className="max-w-56 truncate text-sm text-slate-500">{email}</span>
            <Button variant="secondary" onClick={() => void onSignOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-10">{children}</main>
    </div>
  );
}
