import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { NotificationsPage } from "./NotificationsPage";

const loadCustomerNotifications = vi.fn();
const markCustomerNotificationRead = vi.fn();
const markAllCustomerNotificationsRead = vi.fn();

vi.mock("../api", () => ({
  loadCustomerNotifications: (...args: unknown[]) => loadCustomerNotifications(...args),
  markCustomerNotificationRead: (...args: unknown[]) => markCustomerNotificationRead(...args),
  markAllCustomerNotificationsRead: (...args: unknown[]) =>
    markAllCustomerNotificationsRead(...args),
  PortalDataError: class PortalDataError extends Error {},
}));

const baseAuth: AuthContextValue = {
  configured: true,
  loading: false,
  status: "authenticated",
  error: null,
  session: null,
  user: null,
  role: "customer",
  signIn: async () => ({}),
  signUp: async () => ({}),
  signOut: async () => ({}),
  resetPassword: async () => ({}),
  updateEmail: async () => ({}),
  updatePassword: async () => ({}),
  refreshSession: async () => ({}),
  retryInitialization: async () => {},
};

function renderPage(overrides: Partial<AuthContextValue> = {}) {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <NotificationsPage />
    </AuthContext.Provider>,
  );
}

const unreadNotification = {
  id: "n-1",
  kind: "application_status",
  title: "Application ready for your approval",
  body: 'Review "Universities" and approve or request changes.',
  sourceType: "application",
  sourceId: "app-1",
  readAt: null,
  createdAt: "2026-12-15T10:00:00.000Z",
};

beforeEach(() => {
  loadCustomerNotifications.mockReset();
  markCustomerNotificationRead.mockReset();
  markAllCustomerNotificationsRead.mockReset();
});

describe("NotificationsPage", () => {
  it("loads notifications and marks one as read", async () => {
    loadCustomerNotifications
      .mockResolvedValueOnce([unreadNotification])
      .mockResolvedValueOnce([{ ...unreadNotification, readAt: "2026-12-15T11:00:00.000Z" }]);
    markCustomerNotificationRead.mockResolvedValue(undefined);

    renderPage();

    expect(await screen.findByText("Application ready for your approval")).toBeInTheDocument();
    expect(screen.getByText("Unread")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /mark as read/i }));

    await waitFor(() => expect(markCustomerNotificationRead).toHaveBeenCalledWith("n-1"));
    expect(await screen.findByText("Read")).toBeInTheDocument();
  });

  it("marks all notifications as read", async () => {
    loadCustomerNotifications
      .mockResolvedValueOnce([unreadNotification])
      .mockResolvedValueOnce([{ ...unreadNotification, readAt: "2026-12-15T11:00:00.000Z" }]);
    markAllCustomerNotificationsRead.mockResolvedValue(undefined);

    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /mark all as read/i }));

    await waitFor(() => expect(markAllCustomerNotificationsRead).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("All notifications marked as read.")).toBeInTheDocument();
  });

  it("shows an honest empty state", async () => {
    loadCustomerNotifications.mockResolvedValueOnce([]);
    renderPage();

    expect(await screen.findByText("No notifications yet")).toBeInTheDocument();
  });

  it("shows error and retries", async () => {
    loadCustomerNotifications.mockRejectedValueOnce(new Error("network"));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load your notifications/i);

    loadCustomerNotifications.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(loadCustomerNotifications).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("No notifications yet")).toBeInTheDocument();
  });

  it("does not simulate notifications in preview mode", () => {
    renderPage({ configured: false, status: "unauthenticated", role: null });

    expect(screen.getByText("Notifications are not connected")).toBeInTheDocument();
    expect(loadCustomerNotifications).not.toHaveBeenCalled();
  });
});
