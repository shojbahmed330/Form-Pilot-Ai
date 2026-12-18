import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PortalDataError } from "../api";
import { HandoffPage } from "./HandoffPage";

const apiMocks = vi.hoisted(() => ({
  loadCustomerHandoff: vi.fn(),
  completeRemoteHandoff: vi.fn(),
}));

vi.mock("../handoff-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../handoff-api")>();
  return {
    ...actual,
    loadCustomerHandoff: apiMocks.loadCustomerHandoff,
    completeRemoteHandoff: apiMocks.completeRemoteHandoff,
  };
});

const handoffId = "11111111-1111-4111-8111-111111111111";

const pendingHandoff = {
  handoffId,
  handoffType: "otp_mfa",
  mode: "assisted_kiosk",
  status: "pending",
  reason: "OTP/MFA requires a human step.",
  instructions: "Complete the required human step in the isolated browser session.",
  expiresAt: "2026-12-16T10:15:00.000Z",
  completedAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/");
  apiMocks.loadCustomerHandoff.mockResolvedValue(pendingHandoff);
  apiMocks.completeRemoteHandoff.mockResolvedValue(undefined);
});

describe("HandoffPage", () => {
  it("shows safe handoff instructions without secret inputs and refreshes status", async () => {
    render(<HandoffPage handoffId={handoffId} />);

    expect(await screen.findByRole("heading", { name: "Human handoff required" })).toBeVisible();
    expect(screen.getByText("One-time code / MFA")).toBeInTheDocument();
    expect(screen.getByText("OTP/MFA requires a human step.")).toBeInTheDocument();
    expect(
      screen.getByText(/Never share passwords or one-time codes in chat/i),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/password|one-time code|otp/i)).not.toBeInTheDocument();
    expect(apiMocks.loadCustomerHandoff).toHaveBeenCalledWith(handoffId);

    apiMocks.loadCustomerHandoff.mockResolvedValueOnce({
      ...pendingHandoff,
      status: "completed",
      completedAt: "2026-12-16T10:05:00.000Z",
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
    await waitFor(() => expect(apiMocks.loadCustomerHandoff).toHaveBeenCalledTimes(2));

    expect(await screen.findByText("Step completed")).toBeInTheDocument();
  });

  it("shows cancelled and expired handoff states honestly", async () => {
    apiMocks.loadCustomerHandoff.mockResolvedValueOnce({
      ...pendingHandoff,
      status: "cancelled",
    });
    const { unmount } = render(<HandoffPage handoffId={handoffId} />);
    expect(await screen.findByText("Handoff cancelled")).toBeInTheDocument();
    unmount();

    apiMocks.loadCustomerHandoff.mockResolvedValueOnce({
      ...pendingHandoff,
      status: "expired",
    });
    render(<HandoffPage handoffId={handoffId} />);
    expect(await screen.findByText("Handoff expired")).toBeInTheDocument();
  });

  it("completes a remote handoff with a URL token without rendering secret inputs", async () => {
    const remoteToken = "A".repeat(43);
    window.history.replaceState({}, "", `/portal/handoffs/${handoffId}?token=${remoteToken}`);
    apiMocks.loadCustomerHandoff
      .mockResolvedValueOnce({
        ...pendingHandoff,
        mode: "remote_handoff",
        handoffType: "login_required",
      })
      .mockResolvedValueOnce({
        ...pendingHandoff,
        mode: "remote_handoff",
        handoffType: "login_required",
        status: "completed",
        completedAt: "2026-12-16T10:05:00.000Z",
      });

    render(<HandoffPage handoffId={handoffId} />);

    expect(await screen.findByText("Remote handoff")).toBeInTheDocument();
    expect(screen.getByText(/secure remote handoff link is active/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/password|one-time code|otp|token/i)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(remoteToken)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Complete remote handoff" }));
    await waitFor(() => {
      expect(apiMocks.completeRemoteHandoff).toHaveBeenCalledWith(handoffId, remoteToken);
    });
    expect(await screen.findByText("Step completed")).toBeInTheDocument();
  });

  it("does not show remote completion for assisted kiosk or invalid tokens", async () => {
    window.history.replaceState({}, "", `/portal/handoffs/${handoffId}?token=bad`);
    render(<HandoffPage handoffId={handoffId} />);

    expect(await screen.findByRole("heading", { name: "Human handoff required" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Complete remote handoff" }),
    ).not.toBeInTheDocument();
  });

  it("shows a safe error for invalid or foreign handoff and retries", async () => {
    apiMocks.loadCustomerHandoff.mockRejectedValueOnce(
      new PortalDataError("This handoff request is not available for your account."),
    );

    render(<HandoffPage handoffId={handoffId} />);

    expect(await screen.findByText(/not available for your account/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(apiMocks.loadCustomerHandoff).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Human handoff required")).toBeInTheDocument();
  });
});
