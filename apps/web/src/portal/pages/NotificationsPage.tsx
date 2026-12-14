import { useCallback, useEffect, useState } from "react";
import { useOptionalAuth } from "../../auth/context";
import {
  loadCustomerNotifications,
  markAllCustomerNotificationsRead,
  markCustomerNotificationRead,
  PortalDataError,
} from "../api";
import { Alert } from "../components/Alert";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalPageContainer } from "../components/PortalPageContainer";
import type { CustomerNotificationRecord } from "../types";
import { formatPortalDate } from "../validation";

function notificationsError(error: unknown): string {
  if (error instanceof PortalDataError) return error.message;
  return "We couldn't load your notifications. Please try again.";
}

export function NotificationsPage() {
  const auth = useOptionalAuth();
  const configured = auth?.configured ?? false;
  const authenticated = auth?.status === "authenticated";
  const previewMode = !configured;
  const canLoad = configured && authenticated;
  const [items, setItems] = useState<CustomerNotificationRecord[]>([]);
  const [loading, setLoading] = useState(canLoad);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ variant: "success" | "error"; message: string } | null>(
    null,
  );

  const loadNotifications = useCallback(async () => {
    if (!canLoad) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      setItems(await loadCustomerNotifications());
    } catch (loadError) {
      setError(notificationsError(loadError));
    } finally {
      setLoading(false);
    }
  }, [canLoad]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const handleMarkRead = async (notificationId: string) => {
    setBusyId(notificationId);
    setNotice(null);
    try {
      await markCustomerNotificationRead(notificationId);
      await loadNotifications();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof PortalDataError
            ? actionError.message
            : "We couldn't update this notification. Please try again.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setBusyId("all");
    setNotice(null);
    try {
      await markAllCustomerNotificationsRead();
      setNotice({ variant: "success", message: "All notifications marked as read." });
      await loadNotifications();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof PortalDataError
            ? actionError.message
            : "We couldn't update your notifications. Please try again.",
      });
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <PortalPageContainer
        eyebrow="Customer account"
        title="Notifications"
        description="Loading your account notifications."
      >
        <LoadingSkeletonCard label="Loading notifications" />
      </PortalPageContainer>
    );
  }

  const unreadCount = items.filter((item) => item.readAt === null).length;

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title="Notifications"
      description="Application status updates that need your attention."
    >
      {previewMode ? (
        <Alert variant="info" title="Notifications are not connected">
          Connect Supabase to load notifications for your authenticated customer account. No
          notifications are simulated in this preview.
        </Alert>
      ) : null}

      {notice === null ? null : (
        <Alert variant={notice.variant} title="Notifications">
          {notice.message}
        </Alert>
      )}

      {error !== null ? (
        <div className="space-y-4">
          <Alert variant="error" title="We couldn't load your notifications">
            {error}
          </Alert>
          <Button
            type="button"
            variant="portal"
            onClick={() => {
              void loadNotifications();
            }}
            className="w-full sm:w-auto"
          >
            Try again
          </Button>
        </div>
      ) : null}

      {!previewMode && error === null && items.length === 0 ? (
        <PortalCard>
          <EmptyState
            icon="bell"
            title="No notifications yet"
            description="Updates about your applications will appear here."
          />
        </PortalCard>
      ) : null}

      {items.length > 0 ? (
        <PortalCard
          title="Recent notifications"
          action={
            unreadCount > 0 ? (
              <Button
                type="button"
                variant="secondary"
                loading={busyId === "all"}
                disabled={busyId !== null}
                onClick={() => {
                  void handleMarkAllRead();
                }}
              >
                Mark all as read
              </Button>
            ) : null
          }
        >
          <ol className="space-y-3" aria-label="Notifications">
            {items.map((item) => {
              const unread = item.readAt === null;
              return (
                <li
                  key={item.id}
                  className={`rounded-xl border p-3 ${
                    unread ? "border-blue-200 bg-blue-50/50" : "border-slate-200 bg-slate-50/60"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{item.title}</span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        unread
                          ? "border-blue-200 bg-white text-blue-800"
                          : "border-slate-200 bg-white text-slate-600"
                      }`}
                    >
                      {unread ? "Unread" : "Read"}
                    </span>
                  </div>
                  {item.body ? (
                    <p className="mt-1 text-xs leading-5 text-slate-600">{item.body}</p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-600">
                      {formatPortalDate(item.createdAt)}
                    </span>
                    {unread ? (
                      <Button
                        type="button"
                        variant="secondary"
                        loading={busyId === item.id}
                        disabled={busyId !== null}
                        onClick={() => {
                          void handleMarkRead(item.id);
                        }}
                      >
                        Mark as read
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </PortalCard>
      ) : null}
    </PortalPageContainer>
  );
}
