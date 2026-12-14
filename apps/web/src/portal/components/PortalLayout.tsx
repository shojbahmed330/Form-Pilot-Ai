import { useEffect, useState, type ReactNode } from "react";
import { PortalHeader } from "./PortalHeader";
import { PortalSidebar } from "./PortalSidebar";
import { ResponsiveNavigationDrawer } from "./ResponsiveNavigationDrawer";

type PortalLayoutProps = {
  pathname: string;
  children: ReactNode;
};

export function PortalLayout({ pathname, children }: PortalLayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f4f7fb] text-slate-900">
      <a
        href="#portal-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to portal content
      </a>

      <div
        className="flex min-h-screen"
        inert={mobileOpen ? true : undefined}
        aria-hidden={mobileOpen ? true : undefined}
      >
        <aside
          className={`sticky top-0 hidden h-screen shrink-0 border-r border-slate-200/80 bg-white transition-[width] duration-300 ease-out lg:block ${
            collapsed ? "w-[88px]" : "w-[272px]"
          }`}
        >
          <PortalSidebar
            pathname={pathname}
            collapsed={collapsed}
            onToggle={() => setCollapsed((value) => !value)}
          />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <PortalHeader pathname={pathname} onOpenNavigation={() => setMobileOpen(true)} />
          <main
            id="portal-main"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8"
          >
            {children}
          </main>
          <footer className="border-t border-slate-200/70 px-4 py-5 sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-[1500px] flex-col gap-1 text-xs text-slate-600 sm:flex-row sm:items-center sm:justify-between">
              <p>FormPilot AI · Customer portal</p>
              <p>Account data appears only in authenticated areas.</p>
            </div>
          </footer>
        </div>
      </div>

      <ResponsiveNavigationDrawer open={mobileOpen} onClose={() => setMobileOpen(false)}>
        <PortalSidebar
          pathname={pathname}
          onClose={() => setMobileOpen(false)}
          onNavigate={() => setMobileOpen(false)}
        />
      </ResponsiveNavigationDrawer>
    </div>
  );
}
