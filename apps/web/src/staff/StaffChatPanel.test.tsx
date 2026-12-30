import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StaffChatPanel } from "./StaffChatPanel";

const sendStaffChatMessageStream = vi.fn();
const listStaffChatConversations = vi.fn().mockResolvedValue([]);
const getStaffChatConversation = vi.fn();
const renameStaffChatConversation = vi.fn();
const deleteStaffChatConversation = vi.fn();

vi.mock("./chat-api", () => ({
  sendStaffChatMessageStream: (...args: unknown[]) => sendStaffChatMessageStream(...args),
  listStaffChatConversations: (...args: unknown[]) => listStaffChatConversations(...args),
  getStaffChatConversation: (...args: unknown[]) => getStaffChatConversation(...args),
  renameStaffChatConversation: (...args: unknown[]) => renameStaffChatConversation(...args),
  deleteStaffChatConversation: (...args: unknown[]) => deleteStaffChatConversation(...args),
}));

function installMemoryStorage() {
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
  return storage;
}

beforeEach(() => {
  installMemoryStorage();
  sendStaffChatMessageStream.mockReset();
  listStaffChatConversations.mockReset().mockResolvedValue([]);
  getStaffChatConversation.mockReset();
  renameStaffChatConversation.mockReset().mockResolvedValue(undefined);
  deleteStaffChatConversation.mockReset().mockResolvedValue(undefined);
});

function sendChatMessage(text: string) {
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

const futureIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();
const sessionExpiryIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();

const connectedSession = {
  id: "session-1",
  customerId: "customer-1",
  displayName: "Shojib Ahmed",
  email: "rajshahi.jibon@gmail.com",
  phone: "+8801700000000",
  expiresAt: sessionExpiryIso,
  expiresInSeconds: 1800,
};

const challenge = {
  id: "challenge-1",
  channel: "email" as const,
  maskedDestination: "r***@gmail.com",
  expiresAt: futureIso,
  expiresInSeconds: 600,
};

describe("StaffChatPanel", () => {
  it("connects a customer with OTP and starts an autopilot job from chat", async () => {
    sendStaffChatMessageStream
      .mockResolvedValueOnce({
        kind: "otp_required",
        reply: "OTP sent to Shojib Ahmed via email (r***@gmail.com).",
        challenge,
      })
      .mockResolvedValueOnce({
        kind: "connected",
        reply: "Shojib Ahmed is connected for 30 minutes.",
        session: connectedSession,
      })
      .mockResolvedValueOnce({
        kind: "job_created",
        reply: "Started application for Shojib Ahmed: computer operator at example.com.",
        job: {
          id: "job-1",
          applicationId: "app-1",
          title: "Apply for computer operator",
          status: "ai_processing",
          instruction:
            "Apply for Shojib Ahmed to computer operator at example.com by 2027-01-12 https://example.com/apply",
        },
      });

    render(<StaffChatPanel />);

    expect(screen.getByText(/connect a customer by email or phone/i)).toBeInTheDocument();
    sendChatMessage("connect customer rajshahi.jibon@gmail.com");

    await waitFor(() =>
      expect(sendStaffChatMessageStream).toHaveBeenCalledWith(
        "connect customer rajshahi.jibon@gmail.com",
        {},
        expect.any(Object),
      ),
    );
    expect(await screen.findByText(/OTP sent via email/i)).toBeInTheDocument();
    expect(screen.getByText(/OTP pending/i)).toBeInTheDocument();

    sendChatMessage("123456");
    await waitFor(() =>
      expect(sendStaffChatMessageStream).toHaveBeenCalledWith(
        "123456",
        { challengeId: "challenge-1" },
        expect.any(Object),
      ),
    );
    expect(await screen.findByText("Connected: Shojib Ahmed")).toBeInTheDocument();
    expect(screen.getByText(/30 min access · expires/)).toBeInTheDocument();

    sendChatMessage("apply for computer operator at https://example.com/apply");
    await waitFor(() =>
      expect(sendStaffChatMessageStream).toHaveBeenCalledWith(
        "apply for computer operator at https://example.com/apply",
        { sessionId: "session-1" },
        expect.any(Object),
      ),
    );
    expect(await screen.findByText("Apply for computer operator")).toBeInTheDocument();
    expect(screen.getByText("ai_processing")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Autopilot" })).not.toBeInTheDocument();
  });

  it("shows chat service errors as assistant messages", async () => {
    const { StaffDataError } = await import("./api");
    sendStaffChatMessageStream.mockRejectedValueOnce(
      new StaffDataError("Email/SMS delivery is not configured yet."),
    );

    render(<StaffChatPanel />);
    sendChatMessage("connect customer rajshahi.jibon@gmail.com");

    expect(
      (await screen.findAllByText("Email/SMS delivery is not configured yet.")).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Chat")).toBeInTheDocument();
  });

  it("renders a welcome state with four suggestion cards that prefill the composer", () => {
    render(<StaffChatPanel userName="Shojib Ahmed" />);
    const log = screen.getByRole("log", { name: "Chat messages" });
    const scoped = within(log);

    expect(scoped.getByRole("button", { name: /Connect a customer/i })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: /Apply at a site/i })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: /Check job status/i })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: /Open settings/i })).toBeInTheDocument();

    fireEvent.click(scoped.getByRole("button", { name: /Apply at a site/i }));
    const input = screen.getByLabelText("Message");
    expect(input).toHaveValue("apply at ");
    expect(document.activeElement).toBe(input);
  });

  it("streams assistant reply text and then shows the final reply", async () => {
    let resolveReply: ((value: unknown) => void) | null = null;
    const onDelta = vi.fn();
    sendStaffChatMessageStream.mockImplementationOnce(
      (_text: string, _context: unknown, handlers: { onDelta: (chunk: string) => void }) => {
        handlers.onDelta("Partial ");
        onDelta("Partial ");
        return new Promise((resolve) => {
          resolveReply = resolve;
        });
      },
    );

    render(<StaffChatPanel />);
    sendChatMessage("help");

    expect(await screen.findByText("Partial")).toBeInTheDocument();
    expect(document.querySelector(".chat-stream-cursor")).not.toBeNull();
    expect(onDelta).toHaveBeenCalledWith("Partial ");

    await act(async () => {
      resolveReply?.({ kind: "info", reply: "Partial final answer" });
    });

    expect(await screen.findByText("Partial final answer")).toBeInTheDocument();
    expect(document.querySelector(".chat-stream-cursor")).toBeNull();
  });

  it("groups history by date, filters, opens, renames inline and deletes with confirmation", async () => {
    const now = new Date().toISOString();
    listStaffChatConversations.mockResolvedValue([
      { id: "conv-1", title: "Today chat", createdAt: now, updatedAt: now },
      {
        id: "conv-2",
        title: "Old chat",
        createdAt: "2026-01-01T10:00:00.000Z",
        updatedAt: "2026-01-01T10:00:00.000Z",
      },
    ]);
    getStaffChatConversation.mockResolvedValue({
      conversation: {
        id: "conv-2",
        title: "Old chat",
        createdAt: "2026-01-01T10:00:00.000Z",
        updatedAt: "2026-01-01T10:00:00.000Z",
      },
      messages: [
        {
          id: "m-1",
          role: "user",
          content: "Old question",
          kind: null,
          metadata: {},
          createdAt: "2026-01-01T10:00:00.000Z",
        },
      ],
      context: {},
    });

    render(<StaffChatPanel />);

    expect(await screen.findByText("Today chat")).toBeInTheDocument();
    expect(screen.getByText("Old chat")).toBeInTheDocument();
    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.getByText("Older")).toBeInTheDocument();

    const search = screen.getByLabelText("Search conversations");
    fireEvent.change(search, { target: { value: "old" } });
    expect(screen.queryByText("Today chat")).not.toBeInTheDocument();
    expect(screen.getByText("Old chat")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "missing" } });
    expect(screen.getByText(/No chats match/i)).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: "Old chat" }));
    await waitFor(() => expect(getStaffChatConversation).toHaveBeenCalledWith("conv-2"));
    expect(await screen.findByText("Old question")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Rename conversation Old chat" }));
    const renameInput = screen.getByLabelText("Rename conversation Old chat");
    fireEvent.change(renameInput, { target: { value: "Renamed chat" } });
    fireEvent.keyDown(renameInput, { key: "Enter" });
    await waitFor(() =>
      expect(renameStaffChatConversation).toHaveBeenCalledWith("conv-2", "Renamed chat"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete conversation Old chat" }));
    expect(deleteStaffChatConversation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete conversation Old chat" }));
    await waitFor(() => expect(deleteStaffChatConversation).toHaveBeenCalledWith("conv-2"));
  });

  it("collapses the desktop sidebar, persists the preference and expands again", async () => {
    const { unmount } = render(<StaffChatPanel />);
    expect(screen.getByLabelText("Search conversations")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.queryByLabelText("Search conversations")).not.toBeInTheDocument();
    expect(window.localStorage.getItem("fp.chat.sidebar.collapsed")).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByLabelText("Search conversations")).toBeInTheDocument();
    expect(window.localStorage.getItem("fp.chat.sidebar.collapsed")).toBe("0");
    unmount();

    window.localStorage.setItem("fp.chat.sidebar.collapsed", "1");
    render(<StaffChatPanel />);
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Search conversations")).not.toBeInTheDocument();
  });

  it("opens the mobile drawer, traps initial focus and returns focus on Escape", async () => {
    render(<StaffChatPanel />);
    const openButton = screen.getByRole("button", { name: "Open sidebar" });
    fireEvent.click(openButton);

    const drawer = await screen.findByRole("dialog", { name: "Chat sidebar" });
    expect(within(drawer).getByRole("button", { name: "Close sidebar" })).toHaveFocus();
    expect(within(drawer).getByRole("button", { name: "New chat" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(openButton).toHaveFocus();
  });

  it("requires a confirmation step before sending approve", async () => {
    sendStaffChatMessageStream
      .mockResolvedValueOnce({
        kind: "job_created",
        reply: "Job is waiting for approval.",
        job: {
          id: "job-1",
          applicationId: "app-1",
          title: "Apply for computer operator",
          status: "awaiting_approval",
          instruction: "Apply for Shojib Ahmed to computer operator at example.com",
          canAdvance: true,
          canApprove: true,
        },
      })
      .mockResolvedValueOnce({
        kind: "job_created",
        reply: "Advanced to approval.",
        job: {
          id: "job-1",
          applicationId: "app-1",
          title: "Apply for computer operator",
          status: "awaiting_approval",
          instruction: "Apply for Shojib Ahmed to computer operator at example.com",
          canAdvance: false,
          canApprove: true,
        },
      })
      .mockResolvedValueOnce({ kind: "info", reply: "Submission queued." });

    render(<StaffChatPanel />);
    sendChatMessage("status");

    fireEvent.click(await screen.findByRole("button", { name: "Advance job" }));
    await waitFor(() =>
      expect(sendStaffChatMessageStream).toHaveBeenLastCalledWith(
        "advance",
        { jobId: "job-1" },
        expect.any(Object),
      ),
    );
    expect(
      (await screen.findAllByText("Apply for computer operator")).length,
    ).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getAllByRole("button", { name: "Approve & Submit" }).at(-1)!);
    expect(sendStaffChatMessageStream).toHaveBeenCalledTimes(2);
    expect(
      screen.getByText(/This records customer approval \(operator-attested\)/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm Approve & Submit" }));
    await waitFor(() =>
      expect(sendStaffChatMessageStream).toHaveBeenLastCalledWith(
        "approve",
        { jobId: "job-1" },
        expect.any(Object),
      ),
    );
    await waitFor(() => expect(screen.queryByText(/Confirm submission\?/)).not.toBeInTheDocument());
  });

  it("cancels the confirmation step without sending approve", async () => {
    sendStaffChatMessageStream.mockResolvedValueOnce({
      kind: "job_created",
      reply: "Job is waiting for approval.",
      job: {
        id: "job-1",
        applicationId: "app-1",
        title: "Apply for computer operator",
        status: "awaiting_approval",
        instruction: "Apply for Shojib Ahmed to computer operator at example.com",
        canApprove: true,
      },
    });

    render(<StaffChatPanel />);
    sendChatMessage("status");

    fireEvent.click(await screen.findByRole("button", { name: "Approve & Submit" }));
    expect(screen.getByRole("button", { name: "Confirm Approve & Submit" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Confirm Approve & Submit" })).toBeNull();
    expect(sendStaffChatMessageStream).toHaveBeenCalledTimes(1);
  });

  it("disconnects a connected session and clears the live banner", async () => {
    sendStaffChatMessageStream
      .mockResolvedValueOnce({
        kind: "connected",
        reply: "Shojib Ahmed is connected for 30 minutes.",
        session: connectedSession,
      })
      .mockResolvedValueOnce({ kind: "info", reply: "Session disconnected.", sessionEnded: true });

    render(<StaffChatPanel />);
    sendChatMessage("connect customer rajshahi.jibon@gmail.com");

    expect(await screen.findByText("Connected: Shojib Ahmed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));

    await waitFor(() =>
      expect(sendStaffChatMessageStream).toHaveBeenLastCalledWith(
        "disconnect",
        { sessionId: "session-1" },
        expect.any(Object),
      ),
    );
    await waitFor(() => expect(screen.queryByText("Connected: Shojib Ahmed")).toBeNull());
    expect(await screen.findByText("Session disconnected.")).toBeInTheDocument();
  });

  it("cancels a pending OTP challenge from the banner", async () => {
    sendStaffChatMessageStream
      .mockResolvedValueOnce({
        kind: "otp_required",
        reply: "OTP sent via email.",
        challenge,
      })
      .mockResolvedValueOnce({ kind: "info", reply: "OTP cancelled.", challengeCancelled: true });

    render(<StaffChatPanel />);
    sendChatMessage("connect customer rajshahi.jibon@gmail.com");

    expect(await screen.findByText(/OTP pending/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel OTP" }));

    await waitFor(() =>
      expect(sendStaffChatMessageStream).toHaveBeenLastCalledWith(
        "cancel otp",
        { challengeId: "challenge-1" },
        expect.any(Object),
      ),
    );
    await waitFor(() => expect(screen.queryByText(/OTP pending/i)).toBeNull());
  });

  it("renders the job timeline, status pill and missing-document QR card", async () => {
    sendStaffChatMessageStream.mockResolvedValueOnce({
      kind: "job_created",
      reply: "A document is missing.",
      job: {
        id: "job-1",
        applicationId: "app-1",
        title: "Apply for computer operator",
        status: "awaiting_documents",
        instruction: "Apply for Shojib Ahmed to computer operator at example.com",
        documentRequest: {
          requestId: "req-1",
          url: "https://example.com/upload/abc",
          expiresAt: futureIso,
        },
      },
    });

    render(<StaffChatPanel />);
    sendChatMessage("status");

    expect(await screen.findByText("awaiting_documents")).toBeInTheDocument();
    expect(screen.getByText("Waiting for documents")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Job progress" })).toBeInTheDocument();
    expect(screen.getByText("Discovery")).toBeInTheDocument();
    expect(screen.getByText("Submitted")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Document upload QR code" })).toBeInTheDocument();
    expect(screen.getByText(/Missing document — customer upload/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "https://example.com/upload/abc" })).toHaveAttribute(
      "href",
      "https://example.com/upload/abc",
    );
  });

  it("renders markdown links, code fences and ordered lists without executing raw HTML", async () => {
    const reply = [
      "**Bold text** and `inline code`",
      "",
      "- Bullet one",
      "1. Ordered one",
      "",
      "Visit https://example.com/apply.",
      "",
      "```",
      "<script>window.__xss = 1</script>",
      "```",
      "",
      "<img src=x onerror=alert(1)>",
    ].join("\n");
    sendStaffChatMessageStream.mockResolvedValueOnce({ kind: "info", reply });

    render(<StaffChatPanel />);
    sendChatMessage("help");

    const link = await screen.findByRole("link", { name: "https://example.com/apply" });
    expect(link).toHaveAttribute("href", "https://example.com/apply");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText("Bold text").tagName).toBe("STRONG");
    expect(screen.getByText("Bullet one")).toBeInTheDocument();
    expect(screen.getByText("Ordered one")).toBeInTheDocument();
    expect(screen.getByText("1.")).toBeInTheDocument();
    expect(document.querySelector("pre code")?.textContent).toBe(
      "<script>window.__xss = 1</script>",
    );
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });

  it("copies an assistant message to the clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    sendStaffChatMessageStream.mockResolvedValueOnce({
      kind: "info",
      reply: "Copy this reply.",
    });

    render(<StaffChatPanel />);
    sendChatMessage("help");
    expect(await screen.findByText("Copy this reply.")).toBeInTheDocument();

    const copyButtons = screen.getAllByRole("button", { name: /^Copy message / });
    fireEvent.click(copyButtons[copyButtons.length - 1]!);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Copy this reply."));
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });
});
