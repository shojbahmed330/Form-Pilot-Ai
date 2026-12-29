import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

beforeEach(() => {
  sendStaffChatMessageStream.mockReset();
  listStaffChatConversations.mockResolvedValue([]);
});

function sendChatMessage(text: string) {
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

describe("StaffChatPanel", () => {
  it("connects a customer with OTP and starts an autopilot job from chat", async () => {
    sendStaffChatMessageStream
      .mockResolvedValueOnce({
        kind: "otp_required",
        reply: "OTP sent to Shojib Ahmed via email (r***@gmail.com).",
        challenge: {
          id: "challenge-1",
          channel: "email",
          maskedDestination: "r***@gmail.com",
          expiresAt: "2026-12-29T10:10:00.000Z",
          expiresInSeconds: 600,
        },
      })
      .mockResolvedValueOnce({
        kind: "connected",
        reply: "Shojib Ahmed is connected for 30 minutes.",
        session: {
          id: "session-1",
          customerId: "customer-1",
          displayName: "Shojib Ahmed",
          email: "rajshahi.jibon@gmail.com",
          phone: "+8801700000000",
          expiresAt: "2026-12-29T10:30:00.000Z",
          expiresInSeconds: 1800,
        },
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
    expect(screen.getByRole("button", { name: "Open Autopilot" })).toBeInTheDocument();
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
});
