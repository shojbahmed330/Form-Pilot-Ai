import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert } from "../portal/components/Alert";
import { StaffDataError } from "./api";
import {
  deleteStaffChatConversation,
  getStaffChatConversation,
  listStaffChatConversations,
  renameStaffChatConversation,
  sendStaffChatMessageStream,
  type StaffChatConversationSummary,
  type StaffChatReply,
} from "./chat-api";
import { OtpBanner, SessionBanner } from "./chat/ChatCards";
import { ChatComposer } from "./chat/ChatComposer";
import { ChatMessages } from "./chat/ChatMessages";
import { ChatSidebar } from "./chat/ChatSidebar";
import { ChatTopbar } from "./chat/ChatTopbar";
import {
  STARTERS,
  nowLabel,
  storedMessagesToChat,
  welcomeMessage,
  type ChatMessage,
  type ChatToolLink,
  type ChatWorkspaceOption,
} from "./chat/chat-utils";

export type StaffChatPanelProps = {
  organizationName?: string;
  roleLabel?: string;
  userName?: string;
  workspaces?: ChatWorkspaceOption[];
  activeWorkspaceId?: string | undefined;
  onSwitchWorkspace?: ((organizationId: string) => void) | undefined;
  switchingWorkspace?: boolean | undefined;
  tools?: ChatToolLink[];
  onSignOut?: (() => void) | undefined;
  portalHref?: string;
};

const SIDEBAR_STORAGE_KEY = "fp.chat.sidebar.collapsed";

function readSidebarCollapsed(): boolean {
  try {
    if (typeof window !== "undefined") {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
    }
  } catch {
    // Storage may be unavailable (private mode); fall back to expanded.
  }
  return false;
}

function persistSidebarCollapsed(collapsed: boolean): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
    }
  } catch {
    // Storage may be unavailable; the in-memory state still applies.
  }
}

function nextMessageId(counter: number): string {
  return `chat-message-${counter}`;
}

export function StaffChatPanel({
  organizationName = "Business workspace",
  roleLabel = "Staff",
  userName = "You",
  workspaces = [],
  activeWorkspaceId,
  onSwitchWorkspace,
  switchingWorkspace = false,
  tools = [],
  onSignOut,
  portalHref = "/portal",
}: StaffChatPanelProps = {}) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [welcomeMessage()]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingChallengeId, setPendingChallengeId] = useState<string | null>(null);
  const [pendingChallenge, setPendingChallenge] = useState<NonNullable<
    StaffChatReply["challenge"]
  > | null>(null);
  const [lastJobId, setLastJobId] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<StaffChatConversationSummary[]>([]);
  const [historySearch, setHistorySearch] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [activeSession, setActiveSession] = useState<NonNullable<StaffChatReply["session"]> | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);
  const [searchFocusSignal, setSearchFocusSignal] = useState(0);
  const [scrollSignal, setScrollSignal] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const counterRef = useRef(1);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasDrawerOpenRef = useRef(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
      }
      if (event.key === "Escape" && sidebarOpen) {
        setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [sidebarOpen]);

  useEffect(() => {
    if (sidebarOpen) {
      wasDrawerOpenRef.current = true;
      if (drawerRef.current !== null) {
        const focusable = drawerRef.current.querySelector<HTMLElement>("button, input, a");
        focusable?.focus();
      }
    } else if (wasDrawerOpenRef.current) {
      wasDrawerOpenRef.current = false;
      menuButtonRef.current?.focus();
    }
  }, [sidebarOpen]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((current) => {
      const next = !current;
      persistSidebarCollapsed(next);
      return next;
    });
  };

  const handleCollapsedSearch = () => {
    setSidebarCollapsed(false);
    persistSidebarCollapsed(false);
    setSearchFocusSignal((current) => current + 1);
  };

  const refreshConversations = async () => {
    setHistoryLoading(true);
    try {
      setConversations(await listStaffChatConversations());
    } catch {
      // History is optional for the current chat session.
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    void refreshConversations();
  }, []);

  const openConversation = async (id: string) => {
    setHistoryLoading(true);
    setError(null);
    try {
      const detail = await getStaffChatConversation(id);
      setConversationId(detail.conversation.id);
      const restored = storedMessagesToChat(detail.messages);
      setMessages(restored.length === 0 ? [welcomeMessage()] : restored);
      setPendingChallengeId(detail.context.challengeId ?? null);
      const lastChallenge = [...detail.messages]
        .reverse()
        .map((message) =>
          typeof message.metadata.challenge === "object" && message.metadata.challenge !== null
            ? (message.metadata.challenge as NonNullable<StaffChatReply["challenge"]>)
            : undefined,
        )
        .find((challenge) => challenge !== undefined);
      setPendingChallenge(lastChallenge ?? null);
      setLastJobId(detail.context.jobId ?? null);
      const lastSession = [...detail.messages]
        .reverse()
        .map((message) =>
          typeof message.metadata.session === "object" && message.metadata.session !== null
            ? (message.metadata.session as NonNullable<StaffChatReply["session"]>)
            : undefined,
        )
        .find((session) => session !== undefined);
      setActiveSession(
        lastSession !== undefined && Date.parse(lastSession.expiresAt) > Date.now()
          ? lastSession
          : null,
      );
      setScrollSignal((current) => current + 1);
      setSidebarOpen(false);
    } catch (loadError) {
      setError(
        loadError instanceof StaffDataError
          ? loadError.message
          : "Conversation could not be loaded.",
      );
    } finally {
      setHistoryLoading(false);
    }
  };

  const removeConversation = async (id: string) => {
    try {
      await deleteStaffChatConversation(id);
      if (conversationId === id) {
        setConversationId(null);
        setMessages([welcomeMessage()]);
        setPendingChallengeId(null);
        setPendingChallenge(null);
        setLastJobId(null);
        setScrollSignal((current) => current + 1);
      }
      await refreshConversations();
    } catch (deleteError) {
      setError(
        deleteError instanceof StaffDataError
          ? deleteError.message
          : "Conversation could not be deleted.",
      );
    }
  };

  const renameConversation = async (id: string, title: string) => {
    try {
      await renameStaffChatConversation(id, title);
      await refreshConversations();
    } catch (renameError) {
      setError(
        renameError instanceof StaffDataError
          ? renameError.message
          : "Conversation could not be renamed.",
      );
    }
  };

  const pushMessage = (message: Omit<ChatMessage, "id">) => {
    const id = nextMessageId(counterRef.current++);
    setMessages((current) => [...current, { ...message, id }]);
  };

  const resetConversation = () => {
    setMessages([welcomeMessage()]);
    setConversationId(null);
    setPendingChallengeId(null);
    setPendingChallenge(null);
    setLastJobId(null);
    setError(null);
    setInput("");
    setSidebarOpen(false);
    setScrollSignal((current) => current + 1);
    inputRef.current?.focus();
  };

  const copyMessage = async (id: string, text: string) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
        await navigator.clipboard.writeText(text);
        setCopiedId(id);
        window.setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1500);
      }
    } catch {
      // Clipboard access may be unavailable; ignore silently.
    }
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (text.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    setSidebarOpen(false);
    setScrollSignal((current) => current + 1);
    pushMessage({ role: "user", text, at: nowLabel() });
    setInput("");
    const assistantId = nextMessageId(counterRef.current++);
    setMessages((current) => [
      ...current,
      {
        id: assistantId,
        role: "assistant",
        text: "",
        at: nowLabel(),
        kind: "info",
        streaming: true,
      },
    ]);
    try {
      const reply = await sendStaffChatMessageStream(
        text,
        {
          ...(pendingChallengeId === null ? {} : { challengeId: pendingChallengeId }),
          ...(activeSession === null ? {} : { sessionId: activeSession.id }),
          ...(lastJobId === null ? {} : { jobId: lastJobId }),
          ...(conversationId === null ? {} : { conversationId }),
        },
        {
          onDelta: (chunk) =>
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantId ? { ...message, text: message.text + chunk } : message,
              ),
            ),
        },
      );
      if (reply.conversationId !== undefined && reply.conversationId !== conversationId) {
        setConversationId(reply.conversationId);
        void refreshConversations();
      }
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId
            ? {
                ...message,
                text: reply.reply,
                at: nowLabel(),
                kind: reply.kind,
                streaming: false,
                ...(reply.challenge === undefined ? {} : { challenge: reply.challenge }),
                ...(reply.session === undefined ? {} : { session: reply.session }),
                ...(reply.job === undefined ? {} : { job: reply.job }),
              }
            : message,
        ),
      );
      if (reply.challenge !== undefined) {
        setPendingChallengeId(reply.challenge.id);
        setPendingChallenge(reply.challenge);
      }
      if (reply.challengeCancelled === true) {
        setPendingChallengeId(null);
        setPendingChallenge(null);
      }
      if (reply.session !== undefined) {
        setActiveSession(reply.session);
        setPendingChallengeId(null);
        setPendingChallenge(null);
        setLastJobId(null);
      }
      if (reply.sessionEnded === true) {
        setActiveSession(null);
        setLastJobId(null);
      }
      if (reply.job !== undefined) {
        setLastJobId(reply.job.id);
      }
    } catch (sendError) {
      const message =
        sendError instanceof StaffDataError
          ? sendError.message
          : "Something went wrong. Please try again.";
      setError(message);
      setMessages((current) =>
        current.map((entry) =>
          entry.id === assistantId
            ? { ...entry, text: message, at: nowLabel(), kind: "error", streaming: false }
            : entry,
        ),
      );
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(input);
  };

  const choosePrompt = (value: string) => {
    setInput(value);
    setSidebarOpen(false);
    inputRef.current?.focus();
  };

  const placeholder =
    pendingChallengeId !== null
      ? "Enter the 6-digit OTP from the customer..."
      : activeSession !== null
        ? "Message FormPilot — e.g. apply for Computer Operator at https://..."
        : "Message FormPilot — connect customer, change settings, or ask anything...";

  const activeConversation = conversations.find((entry) => entry.id === conversationId) ?? null;
  const topbarTitle = activeConversation?.title ?? "FormPilot Chat";

  const renderSidebar = (inDrawer: boolean) => (
    <ChatSidebar
      organizationName={organizationName}
      roleLabel={roleLabel}
      userName={userName}
      collapsed={inDrawer ? false : sidebarCollapsed}
      onToggleCollapsed={toggleSidebarCollapsed}
      showCollapseButton={!inDrawer}
      onCloseDrawer={inDrawer ? () => setSidebarOpen(false) : undefined}
      isDrawer={inDrawer}
      conversations={conversations}
      conversationId={conversationId}
      historySearch={historySearch}
      onHistorySearchChange={setHistorySearch}
      historyLoading={historyLoading}
      onNewChat={resetConversation}
      onOpenConversation={(id) => void openConversation(id)}
      onRenameConversation={(id, title) => void renameConversation(id, title)}
      onDeleteConversation={(id) => void removeConversation(id)}
      onChoosePrompt={choosePrompt}
      portalHref={portalHref}
      onSignOut={onSignOut}
      searchFocusSignal={inDrawer ? 0 : searchFocusSignal}
      onSearchRequest={handleCollapsedSearch}
    />
  );

  return (
    <div className="relative flex h-full min-h-[320px] w-full overflow-hidden bg-white text-slate-900">
      <aside
        aria-label="Chat sidebar"
        className={`hidden shrink-0 flex-col border-r border-slate-200/70 bg-white transition-[width] duration-200 md:flex ${
          sidebarCollapsed ? "w-[68px]" : "w-[280px]"
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {sidebarOpen ? (
        <>
          <button
            type="button"
            aria-label="Close sidebar overlay"
            className="absolute inset-0 z-30 bg-slate-900/40 backdrop-blur-sm md:hidden"
            onClick={() => setSidebarOpen(false)}
          />
          <aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Chat sidebar"
            className="absolute inset-y-0 left-0 z-40 flex w-[85%] max-w-[320px] flex-col bg-white shadow-2xl md:hidden"
          >
            {renderSidebar(true)}
          </aside>
        </>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ChatTopbar
          title={topbarTitle}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          onSwitchWorkspace={onSwitchWorkspace}
          switchingWorkspace={switchingWorkspace}
          tools={tools}
          portalHref={portalHref}
          onSignOut={onSignOut}
          onOpenSidebar={() => setSidebarOpen(true)}
          menuButtonRef={menuButtonRef}
        />

        {activeSession === null && pendingChallengeId === null ? null : (
          <div className="shrink-0 px-4 pt-3 sm:px-6">
            <div className="mx-auto w-full max-w-3xl">
              {activeSession === null ? null : (
                <SessionBanner
                  session={activeSession}
                  busy={busy}
                  onSend={(text) => void sendMessage(text)}
                />
              )}
              {pendingChallengeId === null ? null : (
                <OtpBanner
                  challenge={pendingChallenge}
                  busy={busy}
                  onSend={(text) => void sendMessage(text)}
                />
              )}
            </div>
          </div>
        )}

        <ChatMessages
          messages={messages}
          busy={busy}
          userName={userName}
          copiedId={copiedId}
          onCopy={(id, text) => void copyMessage(id, text)}
          onSend={(text) => void sendMessage(text)}
          onChoosePrompt={choosePrompt}
          resetKey={conversationId ?? "new-chat"}
          scrollSignal={scrollSignal}
        />

        {error === null ? null : (
          <div className="shrink-0 px-4 pt-2 sm:px-6">
            <div className="mx-auto w-full max-w-3xl">
              <Alert variant="error" title="Chat">
                {error}
              </Alert>
            </div>
          </div>
        )}

        <ChatComposer
          value={input}
          onChange={setInput}
          onSubmit={handleSubmit}
          onSend={() => void sendMessage(input)}
          onClear={() => setInput("")}
          onChoosePrompt={choosePrompt}
          busy={busy}
          placeholder={placeholder}
          starters={STARTERS}
          inputRef={inputRef}
        />
      </div>
    </div>
  );
}
