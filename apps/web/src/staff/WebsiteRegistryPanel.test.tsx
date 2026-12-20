import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebsiteRegistryPanel } from "./WebsiteRegistryPanel";
import type { StaffWebsiteRegistrySnapshot } from "./website-registry-api";

const loadStaffWebsiteRegistry = vi.fn();
const loadPlatformSuperAdminContext = vi.fn();
const loadBusinessWebsiteAccess = vi.fn();
const reviewStaffWebsiteRegistryRequest = vi.fn();
const setStaffWebsiteRegistryEntryStatus = vi.fn();
const setStaffWebsiteRegistryHostnameStatus = vi.fn();
const upsertStaffWebsiteRegistryEntry = vi.fn();
const upsertStaffWebsiteRegistryHostname = vi.fn();
const approveBusinessWebsite = vi.fn();
const revokeBusinessWebsite = vi.fn();
const grantOrganizationWebsitePermission = vi.fn();
const revokeOrganizationWebsitePermission = vi.fn();
const requestStaffWebsiteSupport = vi.fn();

vi.mock("./website-registry-api", () => ({
  WEBSITE_PERMISSION_KEYS: ["website.request", "website.business_approve"],
  loadStaffWebsiteRegistry: () => loadStaffWebsiteRegistry(),
  loadPlatformSuperAdminContext: () => loadPlatformSuperAdminContext(),
  loadBusinessWebsiteAccess: () => loadBusinessWebsiteAccess(),
  reviewStaffWebsiteRegistryRequest: (...args: unknown[]) =>
    reviewStaffWebsiteRegistryRequest(...args),
  setStaffWebsiteRegistryEntryStatus: (...args: unknown[]) =>
    setStaffWebsiteRegistryEntryStatus(...args),
  setStaffWebsiteRegistryHostnameStatus: (...args: unknown[]) =>
    setStaffWebsiteRegistryHostnameStatus(...args),
  upsertStaffWebsiteRegistryEntry: (...args: unknown[]) => upsertStaffWebsiteRegistryEntry(...args),
  upsertStaffWebsiteRegistryHostname: (...args: unknown[]) =>
    upsertStaffWebsiteRegistryHostname(...args),
  approveBusinessWebsite: (...args: unknown[]) => approveBusinessWebsite(...args),
  revokeBusinessWebsite: (...args: unknown[]) => revokeBusinessWebsite(...args),
  grantOrganizationWebsitePermission: (...args: unknown[]) =>
    grantOrganizationWebsitePermission(...args),
  revokeOrganizationWebsitePermission: (...args: unknown[]) =>
    revokeOrganizationWebsitePermission(...args),
  requestStaffWebsiteSupport: (...args: unknown[]) => requestStaffWebsiteSupport(...args),
}));

const snapshot: StaffWebsiteRegistrySnapshot = {
  categories: [
    {
      key: "government",
      name: "Government Websites",
      description: null,
      sortOrder: 10,
      active: true,
    },
  ],
  countries: [{ code: "BD", name: "Bangladesh", region: "South Asia", active: true }],
  entries: [
    {
      id: "entry-1",
      canonicalDomain: "example.gov.bd",
      categoryKey: "government",
      countryCode: "BD",
      region: "South Asia",
      displayName: "Example Government Portal",
      officialUrl: "https://example.gov.bd/",
      description: null,
      status: "in_review",
      ownershipVerified: true,
      ownershipVerificationMethod: "official_source_review",
      ownershipEvidenceUrl: "https://example.gov.bd/",
      httpsVerified: true,
      tosStatus: "approved",
      tosUrl: "https://example.gov.bd/terms",
      riskTier: "standard",
      notes: null,
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z",
      hostnames: [
        {
          id: "host-1",
          entryId: "entry-1",
          hostname: "example.gov.bd",
          isPrimary: true,
          httpsVerified: true,
          status: "approved",
          approvedAt: "2026-12-20T10:00:00.000Z",
          createdAt: "2026-12-20T10:00:00.000Z",
        },
      ],
    },
  ],
  requests: [
    {
      id: "request-1",
      requestedDomain: "requested.example.edu",
      requestedUrl: null,
      categoryKey: "government",
      countryCode: "BD",
      reason: "Please support this website.",
      status: "pending",
      reviewNote: null,
      createdAt: "2026-12-20T10:00:00.000Z",
    },
  ],
};

beforeEach(() => {
  loadStaffWebsiteRegistry.mockReset();
  loadPlatformSuperAdminContext.mockReset();
  loadBusinessWebsiteAccess.mockReset();
  reviewStaffWebsiteRegistryRequest.mockReset();
  setStaffWebsiteRegistryEntryStatus.mockReset();
  setStaffWebsiteRegistryHostnameStatus.mockReset();
  upsertStaffWebsiteRegistryEntry.mockReset();
  upsertStaffWebsiteRegistryHostname.mockReset();
  loadStaffWebsiteRegistry.mockResolvedValue(snapshot);
  loadPlatformSuperAdminContext.mockResolvedValue({
    isSuperAdmin: true,
    authUserId: "super-1",
    displayName: "Platform Creator",
  });
  loadBusinessWebsiteAccess.mockResolvedValue({ approvals: [], permissions: [] });
  setStaffWebsiteRegistryEntryStatus.mockResolvedValue(undefined);
  reviewStaffWebsiteRegistryRequest.mockResolvedValue(undefined);
});

const members = [
  { id: "m-1", displayName: "Owner", role: "owner", status: "active" },
  { id: "m-2", displayName: "Operator", role: "operator", status: "active" },
];

describe("WebsiteRegistryPanel", () => {
  it("shows registry entries, default-deny notice and hostname rules for Super Admin", async () => {
    render(<WebsiteRegistryPanel role="owner" organizationId="org-1" members={members} />);

    expect(await screen.findByText("Example Government Portal")).toBeInTheDocument();
    expect(screen.getAllByText(/Super Admin.*Global Website Registry/i).length).toBeGreaterThan(0);
    expect(screen.getByText("example.gov.bd")).toBeInTheDocument();
    expect(screen.getByText("Create entry")).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Approve entry" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Decision reason"), {
      target: { value: "Ownership, HTTPS and ToS reviewed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Approve entry" }));

    await waitFor(() => {
      expect(setStaffWebsiteRegistryEntryStatus).toHaveBeenCalledWith(
        "entry-1",
        "approved",
        "Ownership, HTTPS and ToS reviewed",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Mark approved" }));

    await waitFor(() => {
      expect(reviewStaffWebsiteRegistryRequest).toHaveBeenCalledWith("request-1", "approved", "");
    });
  });

  it("routes non-Super-Admin staff to Business-level website access only", async () => {
    loadPlatformSuperAdminContext.mockResolvedValue({
      isSuperAdmin: false,
      authUserId: null,
      displayName: null,
    });
    render(<WebsiteRegistryPanel role="owner" organizationId="org-1" members={members} />);

    expect(await screen.findByText(/Two-layer website approval/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create entry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve entry" })).not.toBeInTheDocument();
    expect(
      screen.getByText(/Only websites already approved by the platform Super Admin/i),
    ).toBeInTheDocument();
  });
});
