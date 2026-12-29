import { useEffect, useRef, useState } from "react";
import type { StaffChatConversationSummary } from "../chat-api";
import { Link } from "../../portal/components/Link";
import {
  CloseIcon,
  GlobeIcon,
  LogoutIcon,
  PanelIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SparkleIcon,
  StarterIcon,
  TrashIcon,
} from "./chat-icons";
import { STARTERS, groupConversationsByDate, initials, starterIconName } from "./chat-utils";

type ChatSidebarProps = {
  organizationName: string;
  roleLabel: string;
  userName: string;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  showCollapseButton?: boolean | undefined;
  onCloseDrawer?: (() => void) | undefined;
  isDrawer?: boolean | undefined;
  conversations: StaffChatConversationSummary[];
  conversationId: string | null;
  historySearch: string;
  onHistorySearchChange: (value: string) => void;
  historyLoading: boolean;
  onNewChat: () => void;
  onOpenConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => void;
  onDeleteConversation: (id: string) => void;
  onChoosePrompt: (value: string) => void;
  portalHref: string;
  onSignOut?: (() => void) | undefined;
  searchFocusSignal: number;
  onSearchRequest: () => void;
};

export function ChatSidebar({
  organizationName,
  roleLabel,
  userName,
  collapsed,
  onToggleCollapsed,
  showCollapseButton = true,
  onCloseDrawer,
  isDrawer = false,
  conversations,
  conversationId,
  historySearch,
  onHistorySearchChange,
  historyLoading,
  onNewChat,
  onOpenConversation,
  onRenameConversation,
  onDeleteConversation,
  onChoosePrompt,
  portalHref,
  onSignOut,
  searchFocusSignal,
  onSearchRequest,
}: ChatSidebarProps) {
  const searchRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const finishRenameRef = useRef(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (collapsed || searchFocusSignal === 0) return;
    searchRef.current?.focus();
  }, [collapsed, searchFocusSignal]);

  useEffect(() => {
    if (renamingId === null) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingId]);

  useEffect(() => {
    setConfirmDeleteId(null);
  }, [conversationId]);

  const startRename = (conversation: StaffChatConversationSummary) => {
    finishRenameRef.current = false;
    setConfirmDeleteId(null);
    setRenameDraft(conversation.title);
    setRenamingId(conversation.id);
  };

  const commitRename = () => {
    if (finishRenameRef.current || renamingId === null) return;
    finishRenameRef.current = true;
    const title = renameDraft.trim().slice(0, 200);
    const id = renamingId;
    setRenamingId(null);
    const original = conversations.find((conversation) => conversation.id === id)?.title ?? "";
    if (title.length > 0 && title !== original) {
      onRenameConversation(id, title);
    }
  };

  const cancelRename = () => {
    finishRenameRef.current = true;
    setRenamingId(null);
  };

  if (collapsed) {
    return (
      <div className="flex h-full w-full flex-col items-center gap-1.5 py-3">
        <h1 className="sr-only">{organizationName}</h1>
        <div
          className="mb-1 flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-md shadow-blue-900/20"
          title="FormPilot AI"
        >
          <SparkleIcon className="h-5 w-5" />
        </div>
        <button
          type="button"
          onClick={onNewChat}
          aria-label="New chat"
          title="New chat"
          className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 to-blue-800 text-white shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
        >
          <PlusIcon className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={onSearchRequest}
          aria-label="Search chats"
          title="Search chats"
          className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
        >
          <SearchIcon className="h-5 w-5" />
        </button>
        <div className="mt-auto flex flex-col items-center gap-2">
          <span
            className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-teal-600 text-xs font-bold text-white shadow-sm"
            title={`${userName} · ${roleLabel}`}
          >
            {initials(userName)}
          </span>
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
          >
            <PanelIcon className="h-5 w-5" />
          </button>
        </div>
      </div>
    );
  }

  const query = historySearch.trim().toLowerCase();
  const filtered = conversations.filter((conversation) =>
    conversation.title.toLowerCase().includes(query),
  );
  const groups = groupConversationsByDate(filtered);

  return (
    <div className="flex h-full w-full flex-col bg-white">
      <div className="flex items-center gap-2.5 border-b border-slate-200/70 px-4 py-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-md shadow-blue-900/20">
          <SparkleIcon className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold tracking-tight text-slate-950">
            FormPilot AI
          </p>
          {isDrawer ? (
            <p className="truncate text-[11px] text-slate-500">{organizationName}</p>
          ) : (
            <h1 className="truncate text-[11px] font-normal text-slate-500">{organizationName}</h1>
          )}
        </div>
        {showCollapseButton ? (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 md:inline-flex"
          >
            <PanelIcon className="h-5 w-5" />
          </button>
        ) : null}
        {onCloseDrawer === undefined ? null : (
          <button
            type="button"
            onClick={onCloseDrawer}
            aria-label="Close sidebar"
            title="Close sidebar"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 md:hidden"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="px-3 pt-3">
        <button
          type="button"
          onClick={onNewChat}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-slate-900 via-blue-900 to-blue-800 px-3 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-900/15 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
        >
          <PlusIcon className="h-4 w-4" />
          New chat
        </button>
      </div>

      <div className="px-3 pt-3">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={searchRef}
            type="search"
            aria-label="Search conversations"
            value={historySearch}
            onChange={(event) => onHistorySearchChange(event.target.value)}
            placeholder="Search chats..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-3 text-xs text-slate-700 outline-none transition placeholder:text-slate-400 focus:border-blue-300 focus:bg-white focus:ring-4 focus:ring-blue-100/70"
          />
        </div>
      </div>

      <div className="chat-scroll mt-2 min-h-0 flex-1 overflow-y-auto px-3 pb-2">
        {historyLoading && conversations.length === 0 ? (
          <div className="space-y-2 px-2 py-2" aria-hidden="true">
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-8 animate-pulse rounded-xl bg-slate-100" />
            ))}
          </div>
        ) : null}

        {!historyLoading && conversations.length === 0 ? (
          <p className="px-2 py-3 text-[11px] leading-5 text-slate-400">
            Your conversations will appear here after you send a message.
          </p>
        ) : null}

        {conversations.length > 0 && filtered.length === 0 ? (
          <p className="px-2 py-3 text-[11px] leading-5 text-slate-500">
            No chats match &ldquo;{historySearch.trim()}&rdquo;.
          </p>
        ) : null}

        {groups.map((group) => (
          <div key={group.label} className="mb-3">
            <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((conversation) => {
                const active = conversation.id === conversationId;
                if (renamingId === conversation.id) {
                  return (
                    <li key={conversation.id}>
                      <input
                        ref={renameInputRef}
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            commitRename();
                          } else if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            cancelRename();
                          }
                        }}
                        onBlur={commitRename}
                        aria-label={`Rename conversation ${conversation.title}`}
                        maxLength={200}
                        className="w-full rounded-xl border border-blue-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none ring-4 ring-blue-100"
                      />
                    </li>
                  );
                }
                return (
                  <li
                    key={conversation.id}
                    className={`group relative flex items-center gap-0.5 rounded-xl pr-1 transition ${
                      active ? "bg-blue-50/80" : "hover:bg-slate-100/80"
                    }`}
                  >
                    {active ? (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-full bg-blue-600"
                      />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onOpenConversation(conversation.id)}
                      aria-current={active ? "page" : undefined}
                      title={conversation.title}
                      className={`min-w-0 flex-1 truncate rounded-xl px-3 py-2 text-left text-[12.5px] transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 ${
                        active
                          ? "font-semibold text-slate-950"
                          : "font-medium text-slate-600 group-hover:text-slate-900"
                      }`}
                    >
                      {conversation.title}
                    </button>
                    {confirmDeleteId === conversation.id ? (
                      <span className="flex shrink-0 items-center gap-1 pr-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteConversation(conversation.id);
                          }}
                          aria-label={`Confirm delete conversation ${conversation.title}`}
                          className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white transition hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                        >
                          Delete?
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          aria-label={`Cancel delete conversation ${conversation.title}`}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-200"
                        >
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <span className="flex shrink-0 items-center opacity-0 transition focus-within:opacity-100 group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={() => startRename(conversation)}
                          aria-label={`Rename conversation ${conversation.title}`}
                          title="Rename"
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-200"
                        >
                          <PencilIcon className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(conversation.id);
                            setRenamingId(null);
                          }}
                          aria-label={`Delete conversation ${conversation.title}`}
                          title="Delete"
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      <div className="border-t border-slate-200/70 px-3 py-3">
        <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
          Quick actions
        </p>
        <div className="space-y-0.5">
          {STARTERS.map((starter) => (
            <button
              key={starter.key}
              type="button"
              onClick={() => onChoosePrompt(starter.value)}
              className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
            >
              <StarterIcon
                name={starterIconName(starter.key)}
                className="h-3.5 w-3.5 shrink-0 text-slate-400"
              />
              <span className="min-w-0 flex-1 truncate">{starter.label}</span>
              <span aria-hidden="true" className="text-slate-300">
                ›
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="border-t border-slate-200/70 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-teal-600 text-xs font-bold text-white shadow-sm">
            {initials(userName)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-slate-900">{userName}</p>
            <p className="truncate text-[11px] text-slate-500">
              {roleLabel} · {organizationName}
            </p>
          </div>
        </div>
        <div className="mt-2.5 flex items-center gap-1.5">
          <Link
            href={portalHref}
            className="inline-flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-200"
          >
            <GlobeIcon className="h-3.5 w-3.5" />
            Customer portal
          </Link>
          {onSignOut === undefined ? null : (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200"
            >
              <LogoutIcon className="h-3.5 w-3.5" />
              Sign out
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
