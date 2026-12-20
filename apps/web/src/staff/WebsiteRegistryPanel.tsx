import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert } from "../portal/components/Alert";
import { Badge, type BadgeTone } from "../portal/components/Badge";
import { Button } from "../portal/components/Button";
import { Checkbox } from "../portal/components/Checkbox";
import { EmptyState } from "../portal/components/EmptyState";
import { LoadingSkeletonCard } from "../portal/components/LoadingSkeleton";
import { PortalCard } from "../portal/components/PortalCard";
import { SelectField } from "../portal/components/SelectField";
import { TextField } from "../portal/components/TextField";
import { formatPortalDate } from "../portal/validation";
import { BusinessWebsiteAccessPanel } from "./BusinessWebsiteAccessPanel";
import {
  loadPlatformSuperAdminContext,
  loadStaffWebsiteRegistry,
  reviewStaffWebsiteRegistryRequest,
  setStaffWebsiteRegistryEntryStatus,
  setStaffWebsiteRegistryHostnameStatus,
  upsertStaffWebsiteRegistryEntry,
  upsertStaffWebsiteRegistryHostname,
  type PlatformSuperAdminContext,
  type StaffWebsiteRegistryEntry,
  type StaffWebsiteRegistrySnapshot,
} from "./website-registry-api";

type Props = {
  role: "owner" | "admin" | "operator" | "reviewer";
  organizationId: string;
  members: Array<{ id: string; displayName: string | null; role: string; status: string }>;
};

type Notice = { variant: "success" | "error" | "info"; message: string };

const STATUS_TONES: Record<string, BadgeTone> = {
  approved: "success",
  in_review: "warning",
  draft: "neutral",
  suspended: "warning",
  removed: "danger",
  pending: "warning",
};

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : "The website registry action failed. Please try again.";
}

function emptyEntryForm() {
  return {
    entryId: "",
    canonicalDomain: "",
    categoryKey: "government",
    countryCode: "BD",
    region: "",
    displayName: "",
    officialUrl: "",
    description: "",
    ownershipVerified: false,
    ownershipVerificationMethod: "",
    ownershipEvidenceUrl: "",
    httpsVerified: false,
    tosStatus: "unreviewed",
    tosUrl: "",
    riskTier: "standard",
    notes: "",
    hostnames: "",
  };
}

type EntryFormState = ReturnType<typeof emptyEntryForm>;

export function WebsiteRegistryPanel({ role, organizationId, members }: Props) {
  const [platformContext, setPlatformContext] = useState<PlatformSuperAdminContext | null>(null);
  const [snapshot, setSnapshot] = useState<StaffWebsiteRegistrySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [form, setForm] = useState<EntryFormState>(emptyEntryForm);
  const [requestNotes, setRequestNotes] = useState<Record<string, string>>({});
  const [decisionReason, setDecisionReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [context, registry] = await Promise.all([
        loadPlatformSuperAdminContext(),
        loadStaffWebsiteRegistry(),
      ]);
      setPlatformContext(context);
      setSnapshot(registry);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const categoryName = useCallback(
    (key: string | null) =>
      snapshot?.categories.find((category) => category.key === key)?.name ?? key ?? "Uncategorized",
    [snapshot],
  );

  const entries = useMemo(() => {
    const all = snapshot?.entries ?? [];
    const term = search.trim().toLowerCase();
    return all.filter((entry) => {
      if (categoryFilter !== "all" && entry.categoryKey !== categoryFilter) return false;
      if (statusFilter !== "all" && entry.status !== statusFilter) return false;
      if (term.length === 0) return true;
      return (
        entry.canonicalDomain.includes(term) ||
        entry.displayName.toLowerCase().includes(term) ||
        entry.countryCode.toLowerCase().includes(term)
      );
    });
  }, [snapshot, search, categoryFilter, statusFilter]);

  const runAction = async (
    key: string,
    action: () => Promise<void>,
    successMessage: string,
  ): Promise<boolean> => {
    setBusy(key);
    setNotice(null);
    try {
      await action();
      setNotice({ variant: "success", message: successMessage });
      await load();
      return true;
    } catch (error) {
      setNotice({ variant: "error", message: errorMessage(error) });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canManage || busy !== null) return;
    const hostnames = form.hostnames
      .split(/\r?\n|,/)
      .map((value) => value.trim().toLowerCase())
      .filter((value) => value.length > 0);
    void runAction(
      "save-entry",
      () =>
        upsertStaffWebsiteRegistryEntry({
          ...(form.entryId.length > 0 ? { entryId: form.entryId } : {}),
          canonicalDomain: form.canonicalDomain,
          categoryKey: form.categoryKey,
          countryCode: form.countryCode.trim().toUpperCase(),
          region: form.region,
          displayName: form.displayName,
          officialUrl: form.officialUrl,
          description: form.description,
          ownershipVerified: form.ownershipVerified,
          ownershipVerificationMethod: form.ownershipVerificationMethod,
          ownershipEvidenceUrl: form.ownershipEvidenceUrl,
          httpsVerified: form.httpsVerified,
          tosStatus: form.tosStatus as "unreviewed" | "approved" | "prohibited",
          tosUrl: form.tosUrl,
          riskTier: form.riskTier as "standard" | "high",
          notes: form.notes,
          hostnames,
        }),
      form.entryId.length > 0
        ? "Website registry entry updated."
        : "Website registry entry created.",
    ).then((ok) => {
      if (ok) setForm(emptyEntryForm());
    });
  };

  const editEntry = (entry: StaffWebsiteRegistryEntry) => {
    setForm({
      entryId: entry.id,
      canonicalDomain: entry.canonicalDomain,
      categoryKey: entry.categoryKey,
      countryCode: entry.countryCode,
      region: entry.region ?? "",
      displayName: entry.displayName,
      officialUrl: entry.officialUrl,
      description: entry.description ?? "",
      ownershipVerified: entry.ownershipVerified,
      ownershipVerificationMethod: entry.ownershipVerificationMethod ?? "",
      ownershipEvidenceUrl: entry.ownershipEvidenceUrl ?? "",
      httpsVerified: entry.httpsVerified,
      tosStatus: entry.tosStatus,
      tosUrl: entry.tosUrl ?? "",
      riskTier: entry.riskTier,
      notes: entry.notes ?? "",
      hostnames: "",
    });
    setNotice({ variant: "info", message: `Editing ${entry.displayName}.` });
  };

  if (loading && (snapshot === null || platformContext === null)) {
    return <LoadingSkeletonCard label="Loading Global Website Registry" />;
  }

  if (platformContext !== null && !platformContext.isSuperAdmin) {
    return (
      <BusinessWebsiteAccessPanel role={role} organizationId={organizationId} members={members} />
    );
  }

  const canManage = platformContext?.isSuperAdmin === true;

  if (loadError !== null && snapshot === null) {
    return (
      <div className="space-y-4">
        <Alert variant="error" title="Website registry unavailable">
          {loadError}
        </Alert>
        <Button type="button" variant="secondary" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  }

  if (snapshot === null) return null;
  const pendingRequests = snapshot.requests.filter((request) => request.status === "pending");
  const activeCategories = snapshot.categories.filter((category) => category.active);

  return (
    <div className="space-y-5">
      <Alert variant="info" title="Super Admin — Global Website Registry (default deny)">
        Platform-level Super Admin controls Global Website Registry eligibility, categories,
        countries, risk classifications and hostname approval. Businesses never receive global
        mutation authority. Automation requires BOTH global approval and Business-level approval for
        the exact hostname; subdomains are never trusted automatically. CAPTCHA, OTP, access
        controls, payment and legally significant declarations always require a human.
      </Alert>

      {notice === null ? null : (
        <Alert variant={notice.variant} title="Website registry">
          {notice.message}
        </Alert>
      )}
      {loadError !== null ? (
        <Alert variant="error" title="Website registry refresh failed">
          {loadError}
        </Alert>
      ) : null}

      {canManage ? (
        <PortalCard
          title={form.entryId.length > 0 ? "Edit website entry" : "Add website entry"}
          description="New entries start in draft/in-review. Approve ToS, entry, and each hostname explicitly before automation is allowed."
        >
          <form className="space-y-4" onSubmit={handleSubmit}>
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                label="Canonical domain"
                value={form.canonicalDomain}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    canonicalDomain: event.target.value.trim().toLowerCase(),
                  }))
                }
                required
                placeholder="example.gov.bd"
              />
              <SelectField
                label="Category"
                value={form.categoryKey}
                onChange={(event) =>
                  setForm((current) => ({ ...current, categoryKey: event.target.value }))
                }
                options={activeCategories.map((category) => ({
                  value: category.key,
                  label: category.name,
                }))}
              />
              <TextField
                label="Country code (ISO 3166-1 alpha-2)"
                value={form.countryCode}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    countryCode: event.target.value.toUpperCase(),
                  }))
                }
                required
                list="website-registry-countries"
              />
              <datalist id="website-registry-countries">
                {snapshot.countries.map((country) => (
                  <option key={country.code} value={country.code}>
                    {country.name}
                  </option>
                ))}
              </datalist>
              <TextField
                label="Region"
                value={form.region}
                onChange={(event) =>
                  setForm((current) => ({ ...current, region: event.target.value }))
                }
                placeholder="South Asia"
              />
              <TextField
                label="Display name"
                value={form.displayName}
                onChange={(event) =>
                  setForm((current) => ({ ...current, displayName: event.target.value }))
                }
                required
              />
              <TextField
                label="Official HTTPS URL"
                value={form.officialUrl}
                onChange={(event) =>
                  setForm((current) => ({ ...current, officialUrl: event.target.value }))
                }
                required
                placeholder="https://example.gov.bd/"
              />
              <TextField
                label="Ownership verification method"
                value={form.ownershipVerificationMethod}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    ownershipVerificationMethod: event.target.value,
                  }))
                }
                placeholder="official_source_review"
              />
              <TextField
                label="Ownership evidence URL"
                value={form.ownershipEvidenceUrl}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    ownershipEvidenceUrl: event.target.value,
                  }))
                }
                placeholder="https://official-source.example/"
              />
              <TextField
                label="Terms of Service URL"
                value={form.tosUrl}
                onChange={(event) =>
                  setForm((current) => ({ ...current, tosUrl: event.target.value }))
                }
              />
              <SelectField
                label="ToS status"
                value={form.tosStatus}
                onChange={(event) =>
                  setForm((current) => ({ ...current, tosStatus: event.target.value }))
                }
                options={[
                  { value: "unreviewed", label: "Unreviewed" },
                  { value: "approved", label: "Approved" },
                  { value: "prohibited", label: "Prohibited" },
                ]}
              />
              <SelectField
                label="Risk tier"
                value={form.riskTier}
                onChange={(event) =>
                  setForm((current) => ({ ...current, riskTier: event.target.value }))
                }
                options={[
                  { value: "standard", label: "Standard" },
                  { value: "high", label: "High (strict confirmation)" },
                ]}
              />
            </div>

            <div className="flex flex-wrap gap-5">
              <Checkbox
                label="Ownership verified"
                checked={form.ownershipVerified}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    ownershipVerified: event.target.checked,
                  }))
                }
              />
              <Checkbox
                label="HTTPS verified"
                checked={form.httpsVerified}
                onChange={(event) =>
                  setForm((current) => ({ ...current, httpsVerified: event.target.checked }))
                }
              />
            </div>

            <TextField
              label="Description"
              value={form.description}
              onChange={(event) =>
                setForm((current) => ({ ...current, description: event.target.value }))
              }
            />
            <TextField
              label="Explicit hostnames (one per line; no wildcards)"
              value={form.hostnames}
              onChange={(event) =>
                setForm((current) => ({ ...current, hostnames: event.target.value }))
              }
              placeholder={"example.gov.bd\napply.example.gov.bd"}
              hint="Only exact hostnames listed here and individually approved will be allowed."
            />
            <TextField
              label="Notes"
              value={form.notes}
              onChange={(event) =>
                setForm((current) => ({ ...current, notes: event.target.value }))
              }
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="portal" loading={busy === "save-entry"}>
                {form.entryId.length > 0 ? "Save entry" : "Create entry"}
              </Button>
              {form.entryId.length > 0 ? (
                <Button type="button" variant="secondary" onClick={() => setForm(emptyEntryForm())}>
                  Cancel edit
                </Button>
              ) : null}
            </div>
          </form>
        </PortalCard>
      ) : (
        <Alert variant="info" title="Super Admin required">
          Only the platform Super Admin can add, review, approve, suspend or remove Global Website
          Registry entries.
        </Alert>
      )}

      <section className="space-y-4" aria-label="Website registry entries">
        {canManage ? (
          <Alert variant="info" title="Audited decisions">
            Every global approval, suspension, removal or hostname decision is recorded with your
            Super Admin identity, website, action, timestamp and reason. Enter a reason below before
            changing a status.
          </Alert>
        ) : null}
        <div className="flex flex-wrap items-end gap-3">
          <TextField
            label="Search domain or name"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {canManage ? (
            <TextField
              label="Decision reason"
              value={decisionReason}
              onChange={(event) => setDecisionReason(event.target.value)}
              placeholder="Reference to ownership/HTTPS/ToS review"
              required
            />
          ) : null}
          <SelectField
            label="Category"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
            options={[
              { value: "all", label: "All categories" },
              ...activeCategories.map((category) => ({
                value: category.key,
                label: category.name,
              })),
            ]}
          />
          <SelectField
            label="Status"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            options={[
              { value: "all", label: "All statuses" },
              { value: "draft", label: "Draft" },
              { value: "in_review", label: "In review" },
              { value: "approved", label: "Approved" },
              { value: "suspended", label: "Suspended" },
              { value: "removed", label: "Removed" },
            ]}
          />
        </div>

        {entries.length === 0 ? (
          <PortalCard>
            <EmptyState
              icon="applications"
              title="No matching website entries"
              description="Add a verified website entry or adjust the filters. Unverified domains remain denied."
            />
          </PortalCard>
        ) : (
          <ul className="space-y-4">
            {entries.map((entry) => (
              <li key={entry.id}>
                <PortalCard
                  title={entry.displayName}
                  description={`${entry.canonicalDomain} · ${categoryName(entry.categoryKey)} · ${entry.countryCode}${entry.region ? ` · ${entry.region}` : ""}`}
                >
                  <div className="flex flex-wrap gap-2">
                    <Badge tone={STATUS_TONES[entry.status] ?? "neutral"}>{entry.status}</Badge>
                    <Badge tone={entry.tosStatus === "approved" ? "success" : "warning"}>
                      ToS: {entry.tosStatus}
                    </Badge>
                    <Badge tone={entry.ownershipVerified ? "success" : "neutral"}>
                      Ownership: {entry.ownershipVerified ? "verified" : "pending"}
                    </Badge>
                    <Badge tone={entry.httpsVerified ? "success" : "neutral"}>
                      HTTPS: {entry.httpsVerified ? "verified" : "pending"}
                    </Badge>
                    {entry.riskTier === "high" ? <Badge tone="warning">high risk</Badge> : null}
                  </div>
                  <p className="mt-2 text-xs text-slate-600">
                    Updated {formatPortalDate(entry.updatedAt)} ·{" "}
                    <a
                      className="font-semibold text-blue-700 underline-offset-4 hover:underline"
                      href={entry.officialUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      Official URL
                    </a>
                  </p>
                  {entry.notes === null ? null : (
                    <p className="mt-2 text-xs text-slate-600">{entry.notes}</p>
                  )}

                  <div className="mt-4 space-y-2" aria-label={`${entry.displayName} hostnames`}>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Explicit hostnames
                    </h3>
                    {entry.hostnames.length === 0 ? (
                      <p className="text-xs text-slate-600">No hostnames added yet.</p>
                    ) : (
                      <ul className="space-y-2">
                        {entry.hostnames.map((hostname) => (
                          <li
                            key={hostname.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-slate-900">
                                {hostname.hostname}
                              </span>
                              <Badge tone={STATUS_TONES[hostname.status] ?? "neutral"}>
                                {hostname.status}
                              </Badge>
                              <span className="text-slate-600">
                                HTTPS: {hostname.httpsVerified ? "verified" : "pending"}
                              </span>
                            </div>
                            {canManage ? (
                              <div className="flex flex-wrap gap-2">
                                {hostname.status !== "approved" ? (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={busy !== null || decisionReason.trim().length === 0}
                                    onClick={() =>
                                      void runAction(
                                        `host-${hostname.id}`,
                                        () =>
                                          setStaffWebsiteRegistryHostnameStatus(
                                            hostname.id,
                                            "approved",
                                            decisionReason,
                                          ),
                                        `${hostname.hostname} approved.`,
                                      )
                                    }
                                  >
                                    Approve hostname
                                  </Button>
                                ) : (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={busy !== null || decisionReason.trim().length === 0}
                                    onClick={() =>
                                      void runAction(
                                        `host-${hostname.id}`,
                                        () =>
                                          setStaffWebsiteRegistryHostnameStatus(
                                            hostname.id,
                                            "suspended",
                                            decisionReason,
                                          ),
                                        `${hostname.hostname} suspended.`,
                                      )
                                    }
                                  >
                                    Suspend hostname
                                  </Button>
                                )}
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {canManage ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {entry.status !== "approved" ? (
                        <Button
                          type="button"
                          variant="portal"
                          disabled={busy !== null || decisionReason.trim().length === 0}
                          onClick={() =>
                            void runAction(
                              `entry-${entry.id}`,
                              () =>
                                setStaffWebsiteRegistryEntryStatus(
                                  entry.id,
                                  "approved",
                                  decisionReason,
                                ),
                              `${entry.displayName} approved.`,
                            )
                          }
                        >
                          Approve entry
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy !== null}
                        onClick={() => editEntry(entry)}
                      >
                        Edit / update verification
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy !== null}
                        onClick={() =>
                          void runAction(
                            `host-add-${entry.id}`,
                            () =>
                              upsertStaffWebsiteRegistryHostname(
                                entry.id,
                                entry.canonicalDomain,
                                entry.httpsVerified,
                                true,
                              ),
                            "Canonical hostname ensured.",
                          )
                        }
                      >
                        Ensure primary hostname
                      </Button>
                      {entry.status !== "suspended" ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy !== null || decisionReason.trim().length === 0}
                          onClick={() =>
                            void runAction(
                              `entry-${entry.id}`,
                              () =>
                                setStaffWebsiteRegistryEntryStatus(
                                  entry.id,
                                  "suspended",
                                  decisionReason,
                                ),
                              `${entry.displayName} suspended.`,
                            )
                          }
                        >
                          Suspend
                        </Button>
                      ) : null}
                      {entry.status !== "removed" ? (
                        <Button
                          type="button"
                          variant="danger"
                          disabled={busy !== null || decisionReason.trim().length === 0}
                          onClick={() =>
                            void runAction(
                              `entry-${entry.id}`,
                              () =>
                                setStaffWebsiteRegistryEntryStatus(
                                  entry.id,
                                  "removed",
                                  decisionReason,
                                ),
                              `${entry.displayName} removed from automation.`,
                            )
                          }
                        >
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </PortalCard>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-4" aria-label="Website support requests">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Website support requests</h2>
          <p className="text-sm text-slate-600">
            Requests from customers or staff for additional legitimate form websites. Approval of a
            request does not enable automation; create a verified registry entry and complete
            ownership/HTTPS/ToS and explicit hostname approval.
          </p>
        </div>
        {snapshot.requests.length === 0 ? (
          <PortalCard>
            <EmptyState
              icon="mail"
              title="No website requests yet"
              description="Customer and staff requests for additional websites will appear here."
            />
          </PortalCard>
        ) : (
          <ul className="space-y-3">
            {snapshot.requests.map((request) => (
              <li key={request.id}>
                <PortalCard
                  title={request.requestedDomain}
                  description={`${categoryName(request.categoryKey)} · ${request.countryCode ?? "country n/a"} · ${request.status}`}
                >
                  <p className="text-sm text-slate-700">{request.reason}</p>
                  {request.reviewNote === null ? null : (
                    <p className="mt-2 text-xs text-slate-600">Review note: {request.reviewNote}</p>
                  )}
                  {canManage && request.status === "pending" ? (
                    <div className="mt-3 space-y-2">
                      <TextField
                        label={`Review note for ${request.requestedDomain}`}
                        value={requestNotes[request.id] ?? ""}
                        onChange={(event) =>
                          setRequestNotes((current) => ({
                            ...current,
                            [request.id]: event.target.value,
                          }))
                        }
                      />
                      <div className="flex flex-wrap gap-2">
                        {(["approved", "rejected", "duplicate"] as const).map((decision) => (
                          <Button
                            key={decision}
                            type="button"
                            variant={decision === "approved" ? "portal" : "secondary"}
                            disabled={busy !== null}
                            onClick={() =>
                              void runAction(
                                `request-${request.id}`,
                                () =>
                                  reviewStaffWebsiteRegistryRequest(
                                    request.id,
                                    decision,
                                    requestNotes[request.id] ?? "",
                                  ),
                                `Website request marked ${decision}.`,
                              )
                            }
                          >
                            Mark {decision}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </PortalCard>
              </li>
            ))}
          </ul>
        )}
        {pendingRequests.length === 0 && snapshot.requests.length > 0 ? (
          <p className="text-xs text-slate-600">No pending website support requests.</p>
        ) : null}
      </section>
    </div>
  );
}
