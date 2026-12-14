import { useCallback, useEffect, useState } from "react";
import { useOptionalAuth } from "../../auth/context";
import { loadCustomerActivity, PortalDataError } from "../api";
import { Alert } from "../components/Alert";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalPageContainer } from "../components/PortalPageContainer";
import type { CustomerActivityRecord } from "../types";
import { formatPortalDate } from "../validation";

function activityError(error: unknown): string {
  if (error instanceof PortalDataError) return error.message;
  return "We couldn't load your activity history. Please try again.";
}

export function ActivityPage() {
  const auth = useOptionalAuth();
  const configured = auth?.configured ?? false;
  const authenticated = auth?.status === "authenticated";
  const previewMode = !configured;
  const canLoad = configured && authenticated;
  const [items, setItems] = useState<CustomerActivityRecord[]>([]);
  const [loading, setLoading] = useState(canLoad);
  const [error, setError] = useState<string | null>(null);

  const loadActivity = useCallback(async () => {
    if (!canLoad) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      setItems(await loadCustomerActivity());
    } catch (loadError) {
      setError(activityError(loadError));
    } finally {
      setLoading(false);
    }
  }, [canLoad]);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  if (loading) {
    return (
      <PortalPageContainer
        eyebrow="Customer account"
        title="Activity"
        description="Loading your account and application activity."
      >
        <LoadingSkeletonCard label="Loading activity history" />
      </PortalPageContainer>
    );
  }

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title="Activity"
      description="Recent events from your applications, access grants, and profile versions."
    >
      {previewMode ? (
        <Alert variant="info" title="Activity is not connected">
          Connect Supabase to load activity for your authenticated customer account. No activity is
          simulated in this preview.
        </Alert>
      ) : null}

      {error !== null ? (
        <div className="space-y-4">
          <Alert variant="error" title="We couldn't load your activity">
            {error}
          </Alert>
          <Button
            type="button"
            variant="portal"
            onClick={() => {
              void loadActivity();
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
            icon="activity"
            title="No activity yet"
            description="Application status updates, access grant changes, and profile versions will appear here."
          />
        </PortalCard>
      ) : null}

      {items.length > 0 ? (
        <PortalCard title="Recent activity">
          <ol className="space-y-3" aria-label="Activity history">
            {items.map((item, index) => (
              <li
                key={`${item.eventType}-${item.sourceId ?? "event"}-${item.occurredAt}-${index}`}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{item.title}</span>
                  <span className="text-xs text-slate-600">
                    {formatPortalDate(item.occurredAt)}
                  </span>
                </div>
                {item.description ? (
                  <p className="mt-1 text-xs leading-5 text-slate-600">{item.description}</p>
                ) : null}
              </li>
            ))}
          </ol>
        </PortalCard>
      ) : null}
    </PortalPageContainer>
  );
}
