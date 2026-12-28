import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert } from "../portal/components/Alert";
import { Badge, type BadgeTone } from "../portal/components/Badge";
import { Button } from "../portal/components/Button";
import { EmptyState } from "../portal/components/EmptyState";
import { LoadingSkeletonCard } from "../portal/components/LoadingSkeleton";
import { PortalCard } from "../portal/components/PortalCard";
import { SelectField } from "../portal/components/SelectField";
import { TextField } from "../portal/components/TextField";
import { formatPortalDate } from "../portal/validation";
import {
  approveBusinessWebsite,
  grantOrganizationWebsitePermission,
  loadBusinessWebsiteAccess,
  loadStaffWebsiteRegistry,
  requestStaffWebsiteSupport,
  revokeBusinessWebsite,
  revokeOrganizationWebsitePermission,
  WEBSITE_PERMISSION_KEYS,
  type BusinessWebsiteApproval,
  type OrganizationMemberPermissionRecord,
  type StaffWebsiteRegistryEntry,
  type StaffWebsiteRegistrySnapshot,
  type WebsitePermissionKey,
} from "./website-registry-api";

type Props = {
  role: "owner" | "admin" | "operator" | "reviewer";
  organizationId: string;
  members: Array<{ id: string; displayName: string | null; role: string; status: string }>;
};

type Notice = { variant: "success" | "error" | "info"; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : "The Business website action failed. Please try again.";
}

function globallyEligible(entry: StaffWebsiteRegistryEntry): boolean {
  return (
    entry.status === "approved" &&
    entry.ownershipVerified &&
    entry.httpsVerified &&
    entry.tosStatus === "approved" &&
    entry.hostnames.some((hostname) => hostname.status === "approved" && hostname.httpsVerified)
  );
}

function approvalBadgeTone(status: string): BadgeTone {
  if (status === "active") return "success";
  if (status === "revoked") return "danger";
  if (status === "suspended") return "warning";
  return "neutral";
}

export function BusinessWebsiteAccessPanel({ role, organizationId, members }: Props) {
  const [snapshot, setSnapshot] = useState<StaffWebsiteRegistrySnapshot | null>(null);
  const [approvals, setApprovals] = useState<BusinessWebsiteApproval[]>([]);
  const [permissions, setPermissions] = useState<OrganizationMemberPermissionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [requestDomain, setRequestDomain] = useState("");
  const [requestUrl, setRequestUrl] = useState("");
  const [requestCategory, setRequestCategory] = useState("government");
  const [requestCountry, setRequestCountry] = useState("BD");
  const [requestReason, setRequestReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [registry, access] = await Promise.all([
        loadStaffWebsiteRegistry(),
        loadBusinessWebsiteAccess(organizationId),
      ]);
      setSnapshot(registry);
      setApprovals(access.approvals);
      setPermissions(access.permissions);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const activePermission = (permission: WebsitePermissionKey): boolean =>
    role === "owner" ||
    permissions.some(
      (item) =>
        item.permission === permission && item.status === "active" && item.revokedAt === null,
    );

  const canApprove = activePermission("website.business_approve");
  const canRequest = activePermission("website.request");

  const run = async (key: string, action: () => Promise<void>, success: string) => {
    setBusy(key);
    setNotice(null);
    try {
      await action();
      setNotice({ variant: "success", message: success });
      await load();
    } catch (actionError) {
      setNotice({ variant: "error", message: errorMessage(actionError) });
    } finally {
      setBusy(null);
    }
  };

  const handleRequest = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy !== null) return;
    void run(
      "request-website",
      () =>
        requestStaffWebsiteSupport({
          domain: requestDomain,
          url: requestUrl,
          categoryKey: requestCategory,
          countryCode: requestCountry,
          reason: requestReason,
        }),
      "Website support request submitted for global Super Admin review.",
    );
    setRequestDomain("");
    setRequestUrl("");
    setRequestReason("");
  };

  if (loading && snapshot === null) {
    return <LoadingSkeletonCard label="Loading Business website access" />;
  }
  if (error !== null && snapshot === null) {
    return (
      <div className="space-y-4">
        <Alert variant="error" title="Website access unavailable">
          {error}
        </Alert>
        <Button type="button" variant="secondary" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  }
  if (snapshot === null) return null;

  const eligibleEntries = snapshot.entries.filter(globallyEligible);
  const pendingGlobal = snapshot.entries.filter(
    (entry) => entry.status === "in_review" || entry.status === "draft",
  );
  const delegableMembers = members.filter(
    (member) =>
      member.status === "active" && (member.role === "admin" || member.role === "operator"),
  );

  return (
    <div className="space-y-5">
      <Alert variant="info" title="Two-layer website approval">
        Global Website Registry approval belongs only to the platform Super Admin. Globally approved
        websites are automatically enabled for every Business (including new Businesses), so no
        manual Business approval is required. You can still disable a website for this Business to
        opt out, and re-enable it later. Business Owners may delegate Admin/Operator permissions,
        but can never override platform restrictions.
      </Alert>

      {notice === null ? null : (
        <Alert variant={notice.variant} title="Business website access">
          {notice.message}
        </Alert>
      )}

      <section className="space-y-4" aria-label="Business website approvals">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Business website approvals</h2>
          <p className="text-sm text-slate-600">
            Only websites already approved by the platform Super Admin appear here; they are
            automatically active for this Business. Disable access here to opt out for this
            Business, or re-enable it later. Revoking either layer blocks future automation.
          </p>
        </div>
        {eligibleEntries.length === 0 ? (
          <PortalCard>
            <EmptyState
              icon="shield"
              title="No globally eligible websites yet"
              description="Seeded websites remain in review until the platform Super Admin completes ownership, HTTPS and Terms of Service review."
            />
          </PortalCard>
        ) : (
          <ul className="space-y-4">
            {eligibleEntries.map((entry) => {
              const approval = approvals.find((item) => item.websiteEntryId === entry.id);
              const active = approval?.status === "active" && approval.revokedAt === null;
              return (
                <li key={entry.id}>
                  <PortalCard
                    title={entry.displayName}
                    description={`${entry.canonicalDomain} · ${entry.countryCode}${entry.region ? ` · ${entry.region}` : ""}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={approvalBadgeTone(approval?.status ?? "not_requested")}>
                        {approval?.status ?? "Not approved for this Business"}
                      </Badge>
                      {entry.riskTier === "high" ? <Badge tone="warning">high risk</Badge> : null}
                      <Badge tone="success">Global: approved</Badge>
                    </div>
                    <p className="mt-2 text-xs text-slate-600">
                      Explicit hostnames:{" "}
                      {entry.hostnames
                        .filter(
                          (hostname) => hostname.status === "approved" && hostname.httpsVerified,
                        )
                        .map((hostname) => hostname.hostname)
                        .join(", ")}
                    </p>
                    {approval?.approvedAt ? (
                      <p className="mt-1 text-xs text-slate-600">
                        Business approved {formatPortalDate(approval.approvedAt)}
                      </p>
                    ) : null}
                    <div className="mt-4 flex flex-wrap gap-2">
                      {active ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy !== null || !canApprove}
                          onClick={() =>
                            void run(
                              `revoke-${entry.id}`,
                              () =>
                                revokeBusinessWebsite(entry.id, "Revoked from Business workspace"),
                              `${entry.displayName} Business approval revoked.`,
                            )
                          }
                        >
                          Disable for this Business
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="portal"
                          disabled={busy !== null || !canApprove}
                          onClick={() =>
                            void run(
                              `approve-${entry.id}`,
                              () =>
                                approveBusinessWebsite(entry.id, "Approved in Business workspace"),
                              `${entry.displayName} approved for this Business.`,
                            )
                          }
                        >
                          Enable for this Business
                        </Button>
                      )}
                    </div>
                    {!canApprove ? (
                      <p className="mt-2 text-xs text-slate-600">
                        Your role needs Owner delegation of the `website.business_approve`
                        permission to approve or revoke Business website access.
                      </p>
                    ) : null}
                  </PortalCard>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {pendingGlobal.length > 0 ? (
        <section className="space-y-3" aria-label="Websites pending global approval">
          <h2 className="text-lg font-semibold text-slate-900">Pending global approval</h2>
          <p className="text-sm text-slate-600">
            These websites are <strong>in review</strong> and cannot be approved or used by a
            Business until the platform Super Admin completes global review.
          </p>
          <ul className="space-y-2">
            {pendingGlobal.slice(0, 12).map((entry) => (
              <li
                key={entry.id}
                className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700"
              >
                <span className="font-semibold">{entry.displayName}</span> —{" "}
                <span className="font-mono text-xs">{entry.canonicalDomain}</span>{" "}
                <Badge tone="warning">{entry.status}</Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <PortalCard
        title="Request support for a website"
        description="Ask the platform Super Admin to review a new website for the Global Registry."
      >
        <form className="space-y-4" onSubmit={handleRequest}>
          <div className="grid gap-4 md:grid-cols-2">
            <TextField
              label="Website domain"
              value={requestDomain}
              onChange={(event) => setRequestDomain(event.target.value)}
              required
            />
            <TextField
              label="Application page URL (HTTPS)"
              value={requestUrl}
              onChange={(event) => setRequestUrl(event.target.value)}
            />
            <SelectField
              label="Category"
              value={requestCategory}
              onChange={(event) => setRequestCategory(event.target.value)}
              options={snapshot.categories
                .filter((category) => category.active)
                .map((category) => ({ value: category.key, label: category.name }))}
            />
            <TextField
              label="Country code"
              value={requestCountry}
              onChange={(event) => setRequestCountry(event.target.value.toUpperCase())}
              maxLength={2}
            />
          </div>
          <TextField
            label="Reason"
            value={requestReason}
            onChange={(event) => setRequestReason(event.target.value)}
            required
          />
          <Button
            type="submit"
            variant="portal"
            loading={busy === "request-website"}
            disabled={busy !== null || !canRequest}
          >
            Submit request for global review
          </Button>
          {!canRequest ? (
            <p className="text-xs text-slate-600">
              Your role needs Owner delegation of `website.request` to submit website requests.
            </p>
          ) : null}
        </form>
      </PortalCard>

      {role === "owner" ? (
        <PortalCard
          title="Delegate website permissions"
          description="Only the Business Owner can grant or revoke these permissions for Admins and Operators."
        >
          {delegableMembers.length === 0 ? (
            <p className="text-sm text-slate-600">No active Admins or Operators to delegate.</p>
          ) : (
            <ul className="space-y-3">
              {delegableMembers.map((member) => (
                <li
                  key={member.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {member.displayName ?? member.id} ({member.role})
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {WEBSITE_PERMISSION_KEYS.map((permission) => {
                      const active = permissions.some(
                        (item) =>
                          item.memberId === member.id &&
                          item.permission === permission &&
                          item.status === "active" &&
                          item.revokedAt === null,
                      );
                      return (
                        <Button
                          key={permission}
                          type="button"
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={() =>
                            void run(
                              `perm-${member.id}-${permission}`,
                              () =>
                                active
                                  ? revokeOrganizationWebsitePermission(member.id, permission)
                                  : grantOrganizationWebsitePermission(member.id, permission),
                              `${permission} ${active ? "revoked" : "granted"} for ${member.displayName ?? member.id}.`,
                            )
                          }
                        >
                          {active ? "Revoke" : "Grant"} {permission}
                        </Button>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </PortalCard>
      ) : null}
    </div>
  );
}
