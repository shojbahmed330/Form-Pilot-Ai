import type { Ref } from "react";
import { Link } from "../../portal/components/Link";
import {
  ChevronDownIcon,
  GlobeIcon,
  LogoutIcon,
  MenuIcon,
  MoreIcon,
  SettingsIcon,
} from "./chat-icons";
import type { ChatToolLink, ChatWorkspaceOption } from "./chat-utils";

type ChatTopbarProps = {
  title: string;
  workspaces: ChatWorkspaceOption[];
  activeWorkspaceId?: string | undefined;
  onSwitchWorkspace?: ((organizationId: string) => void) | undefined;
  switchingWorkspace?: boolean | undefined;
  tools: ChatToolLink[];
  portalHref: string;
  onSignOut?: (() => void) | undefined;
  onOpenSidebar: () => void;
  menuButtonRef?: Ref<HTMLButtonElement> | undefined;
};

export function ChatTopbar({
  title,
  workspaces,
  activeWorkspaceId,
  onSwitchWorkspace,
  switchingWorkspace = false,
  tools,
  portalHref,
  onSignOut,
  onOpenSidebar,
  menuButtonRef,
}: ChatTopbarProps) {
  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200/70 bg-white/85 px-3 backdrop-blur sm:px-5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <button
          ref={menuButtonRef}
          type="button"
          aria-label="Open sidebar"
          aria-haspopup="dialog"
          onClick={onOpenSidebar}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 md:hidden"
        >
          <MenuIcon className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold tracking-tight text-slate-950 sm:text-[15px]">
            {title}
          </h2>
          <p className="hidden truncate text-[11px] text-slate-500 sm:block">
            Connect customers, verify OTP &amp; run applications
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        {workspaces.length > 1 && onSwitchWorkspace !== undefined ? (
          <select
            aria-label="Switch organization"
            value={activeWorkspaceId ?? ""}
            onChange={(event) => onSwitchWorkspace(event.target.value)}
            disabled={switchingWorkspace}
            className="h-10 max-w-[7rem] rounded-xl border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 outline-none transition focus:border-blue-300 focus:ring-4 focus:ring-blue-100/70 disabled:opacity-50 sm:max-w-[12rem] sm:px-2.5 sm:text-xs"
          >
            {workspaces.map((entry) => (
              <option key={entry.organizationId} value={entry.organizationId}>
                {entry.organizationName} ({entry.role})
              </option>
            ))}
          </select>
        ) : null}

        {tools.length > 0 ? (
          <details className="group relative">
            <summary
              aria-label="More tools"
              title="More tools"
              className="inline-flex h-10 cursor-pointer list-none items-center gap-1 rounded-xl border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 sm:px-2.5 [&::-webkit-details-marker]:hidden"
            >
              <SettingsIcon className="h-4 w-4 sm:hidden" />
              <span className="hidden sm:inline">More tools</span>
              <ChevronDownIcon className="h-3.5 w-3.5 text-slate-400 transition group-open:rotate-180" />
            </summary>
            <div className="absolute right-0 z-40 mt-2 flex w-56 flex-col rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10">
              {tools.map((tool) => (
                <Link
                  key={tool.href}
                  href={tool.href}
                  className={`rounded-xl px-3 py-2 text-[13px] transition ${
                    tool.active === true
                      ? "bg-blue-50 font-semibold text-blue-800"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {tool.label}
                </Link>
              ))}
            </div>
          </details>
        ) : null}

        <span
          className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 xl:inline-flex"
          title="AI assistant online"
        >
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          AI online
          <span className="sr-only">AI assistant online</span>
        </span>
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-500 xl:hidden" />

        <details className="group relative">
          <summary
            aria-label="Account menu"
            title="Account"
            className="inline-flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 [&::-webkit-details-marker]:hidden"
          >
            <MoreIcon className="h-5 w-5" />
          </summary>
          <div className="absolute right-0 z-40 mt-2 flex w-48 flex-col rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10">
            <Link
              href={portalHref}
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-[13px] text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <GlobeIcon className="h-4 w-4" />
              Customer portal
            </Link>
            {onSignOut === undefined ? null : (
              <button
                type="button"
                onClick={onSignOut}
                className="flex items-center gap-2 rounded-xl px-3 py-2 text-left text-[13px] text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
              >
                <LogoutIcon className="h-4 w-4" />
                Sign out
              </button>
            )}
          </div>
        </details>
      </div>
    </header>
  );
}
