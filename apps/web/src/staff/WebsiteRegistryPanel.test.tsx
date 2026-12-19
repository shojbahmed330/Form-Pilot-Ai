import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebsiteRegistryPanel } from "./WebsiteRegistryPanel";
import type { StaffWebsiteRegistrySnapshot } from "./website-registry-api";

const loadStaffWebsiteRegistry = vi.fn();
const reviewStaffWebsiteRegistryRequest = vi.fn();
const setStaffWebsiteRegistryEntryStatus = vi.fn();
const setStaffWebsiteRegistryHostnameStatus = vi.fn();
const upsertStaffWebsiteRegistryEntry = vi.fn();
const upsertStaffWebsiteRegistryHostname = vi.fn();

vi.mock("./website-registry-api", () => ({
  loadStaffWebsiteRegistry: () => loadStaffWebsiteRegistry(),
  reviewStaffWebsiteRegistryRequest: (...args: unknown[]) =>
    reviewStaffWebsiteRegistryRequest(...args),
  setStaffWebsiteRegistryEntryStatus: (...args: unknown[]) =>
    setStaffWebsiteRegistryEntryStatus(...args),
  setStaffWebsiteRegistryHostnameStatus: (...args: unknown[]) =>
    setStaffWebsiteRegistryHostnameStatus(...args),
  upsertStaffWebsiteRegistryEntry: (...args: unknown[]) => upsertStaffWebsiteRegistryEntry(...args),
  upsertStaffWebsiteRegistryHostname: (...args: unknown[]) =>
    upsertStaffWebsiteRegistryHostname(...args),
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
  reviewStaffWebsiteRegistryRequest.mockReset();
  setStaffWebsiteRegistryEntryStatus.mockReset();
  setStaffWebsiteRegistryHostnameStatus.mockReset();
  upsertStaffWebsiteRegistryEntry.mockReset();
  upsertStaffWebsiteRegistryHostname.mockReset();
  loadStaffWebsiteRegistry.mockResolvedValue(snapshot);
  setStaffWebsiteRegistryEntryStatus.mockResolvedValue(undefined);
  reviewStaffWebsiteRegistryRequest.mockResolvedValue(undefined);
});

describe("WebsiteRegistryPanel", () => {
  it("shows registry entries, default-deny notice and hostname rules for admins", async () => {
    render(<WebsiteRegistryPanel role="owner" />);

    expect(await screen.findByText("Example Government Portal")).toBeInTheDocument();
    expect(screen.getByText(/default deny/i)).toBeInTheDocument();
    expect(screen.getByText("example.gov.bd")).toBeInTheDocument();
    expect(screen.getByText("Create entry")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Approve entry" }));

    await waitFor(() => {
      expect(setStaffWebsiteRegistryEntryStatus).toHaveBeenCalledWith("entry-1", "approved");
    });

    fireEvent.click(screen.getByRole("button", { name: "Mark approved" }));

    await waitFor(() => {
      expect(reviewStaffWebsiteRegistryRequest).toHaveBeenCalledWith("request-1", "approved", "");
    });
  });

  it("keeps non-admin staff read-only", async () => {
    render(<WebsiteRegistryPanel role="operator" />);

    expect(await screen.findByText("Example Government Portal")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve entry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create entry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark approved" })).not.toBeInTheDocument();
    expect(screen.getByText(/Only Owners and Admins can add/i)).toBeInTheDocument();
  });
});
