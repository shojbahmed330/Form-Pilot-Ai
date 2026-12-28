import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { AccessPage } from "./AccessPage";

const loadCustomerAccessGrants = vi.fn();
const revokeCustomerAccessGrant = vi.fn();
const loadConsentPolicies = vi.fn();
const loadCustomerConsents = vi.fn();
const loadCustomerVaultOrganizationId = vi.fn();
const loadCustomerBusinessDirectory = vi.fn();
const grantCustomerConsent = vi.fn();
const revokeCustomerConsent = vi.fn();

vi.mock("../api", () => ({
  loadCustomerAccessGrants: (...args: unknown[]) => loadCustomerAccessGrants(...args),
  revokeCustomerAccessGrant: (...args: unknown[]) => revokeCustomerAccessGrant(...args),
  loadConsentPolicies: (...args: unknown[]) => loadConsentPolicies(...args),
  loadCustomerConsents: (...args: unknown[]) => loadCustomerConsents(...args),
  loadCustomerVaultOrganizationId: (...args: unknown[]) => loadCustomerVaultOrganizationId(...args),
  loadCustomerBusinessDirectory: (...args: unknown[]) => loadCustomerBusinessDirectory(...args),
  grantCustomerConsent: (...args: unknown[]) => grantCustomerConsent(...args),
  revokeCustomerConsent: (...args: unknown[]) => revokeCustomerConsent(...args),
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
      <AccessPage />
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  loadCustomerAccessGrants.mockReset();
  revokeCustomerAccessGrant.mockReset();
  loadConsentPolicies.mockReset();
  loadCustomerConsents.mockReset();
  loadCustomerVaultOrganizationId.mockReset();
  loadCustomerBusinessDirectory.mockReset();
  grantCustomerConsent.mockReset();
  revokeCustomerConsent.mockReset();
  loadConsentPolicies.mockResolvedValue([]);
  loadCustomerConsents.mockResolvedValue([]);
  loadCustomerVaultOrganizationId.mockResolvedValue("00000000-0000-4000-8000-000000000001");
  loadCustomerBusinessDirectory.mockResolvedValue([]);
});

describe("AccessPage", () => {
  it("loads and displays scoped access grants", async () => {
    loadCustomerAccessGrants.mockResolvedValue([
      {
        id: "grant-1",
        purposes: ["profile.read", "documents.read"],
        status: "active",
        grantedAt: "2026-12-14T10:00:00.000Z",
        expiresAt: null,
        revokedAt: null,
      },
    ]);

    renderPage();

    expect(await screen.findByText("Shop access grant")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("View profile")).toBeInTheDocument();
    expect(screen.getByText("View documents")).toBeInTheDocument();
    expect(screen.getByText(/each application needs its own authorization/i)).toBeInTheDocument();
  });

  it("shows an honest empty state", async () => {
    loadCustomerAccessGrants.mockResolvedValueOnce([]);
    renderPage();

    expect(await screen.findByText("No access grants yet")).toBeInTheDocument();
    expect(loadCustomerAccessGrants).toHaveBeenCalledTimes(1);
  });

  it("shows a safe error and retries", async () => {
    loadCustomerAccessGrants.mockRejectedValueOnce(new Error("network"));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load your access grants/i);

    loadCustomerAccessGrants.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => {
      expect(loadCustomerAccessGrants).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText("No access grants yet")).toBeInTheDocument();
  });

  it("confirms and revokes an active grant", async () => {
    loadCustomerAccessGrants
      .mockResolvedValueOnce([
        {
          id: "grant-1",
          purposes: ["documents.read"],
          status: "active",
          grantedAt: "2026-12-14T10:00:00.000Z",
          expiresAt: null,
          revokedAt: null,
        },
      ])
      .mockResolvedValueOnce([]);
    revokeCustomerAccessGrant.mockResolvedValue(undefined);

    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Revoke access" }));
    expect(revokeCustomerAccessGrant).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));

    await waitFor(() => {
      expect(revokeCustomerAccessGrant).toHaveBeenCalledWith("grant-1");
    });
    expect(await screen.findByText(/access grant revoked/i)).toBeInTheDocument();
    expect(loadCustomerAccessGrants).toHaveBeenCalledTimes(2);
  });

  it("does not simulate grants when Supabase is unconfigured", () => {
    renderPage({ configured: false, status: "unauthenticated", role: null });

    expect(screen.getByText("Access grants are not connected")).toBeInTheDocument();
    expect(screen.queryByText("Shop access grant")).not.toBeInTheDocument();
    expect(loadCustomerAccessGrants).not.toHaveBeenCalled();
  });

  it("shows document storage consent without any shop access grant", async () => {
    const vaultOrgId = "00000000-0000-4000-8000-000000000001";
    loadCustomerAccessGrants.mockResolvedValue([]);
    loadConsentPolicies.mockResolvedValue([
      {
        id: "policy-storage-1",
        purpose: "document_storage",
        version: "2026-12-20-document-storage-v1",
        locale: "en",
        title: "Document storage consent",
        textMd: "Documents are stored in your personal vault and malware-scanned.",
        textHash: "b".repeat(64),
        effectiveFrom: "2026-12-19T00:00:00.000Z",
        retiredAt: null,
      },
      {
        id: "policy-ai-1",
        purpose: "ai_extraction",
        version: "2026-12-20-external-ai-v1",
        locale: "en",
        title: "AI document extraction consent",
        textMd: "AI consent requires a business context.",
        textHash: "a".repeat(64),
        effectiveFrom: "2026-12-19T00:00:00.000Z",
        retiredAt: null,
      },
    ]);
    grantCustomerConsent.mockResolvedValue({
      consentId: "consent-storage-1",
      purpose: "document_storage",
    });
    loadCustomerConsents.mockResolvedValueOnce([]).mockResolvedValue([
      {
        id: "consent-storage-1",
        tenantId: vaultOrgId,
        purpose: "document_storage",
        status: "granted",
        policyVersionId: "policy-storage-1",
        grantedAt: "2026-12-20T10:05:00.000Z",
        expiresAt: null,
        revokedAt: null,
      },
    ]);

    renderPage();

    expect(await screen.findByText("Document storage and scanning")).toBeInTheDocument();
    expect(screen.queryByText("AI document extraction")).not.toBeInTheDocument();
    expect(screen.getByText("Not granted")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Grant consent" }));

    await waitFor(() => {
      expect(grantCustomerConsent).toHaveBeenCalledWith(vaultOrgId, "policy-storage-1");
    });
    expect(await screen.findByRole("button", { name: "Revoke consent" })).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("lets a customer choose among multiple business grants before granting AI consent", async () => {
    loadCustomerAccessGrants.mockResolvedValue([
      {
        id: "grant-a",
        tenantId: "tenant-a",
        purposes: ["profile.read", "applications.manage"],
        status: "active",
        grantedAt: "2026-12-20T10:00:00.000Z",
        expiresAt: null,
        revokedAt: null,
      },
      {
        id: "grant-b",
        tenantId: "tenant-b",
        purposes: ["profile.read", "applications.manage"],
        status: "active",
        grantedAt: "2026-12-21T10:00:00.000Z",
        expiresAt: null,
        revokedAt: null,
      },
    ]);
    loadCustomerBusinessDirectory.mockResolvedValue([
      { tenantId: "tenant-a", organizationName: "Alpha Shop" },
      { tenantId: "tenant-b", organizationName: "Beta Shop" },
    ]);
    loadConsentPolicies.mockResolvedValue([
      {
        id: "policy-ai-extract",
        purpose: "ai_extraction",
        version: "2026-12-20-external-ai-v1",
        locale: "en",
        title: "AI document extraction consent",
        textMd: "Documents are sent through OpenRouter.",
        textHash: "a".repeat(64),
        effectiveFrom: "2026-12-19T00:00:00.000Z",
        retiredAt: null,
      },
    ]);
    loadCustomerConsents.mockResolvedValue([]);
    grantCustomerConsent.mockResolvedValue({
      consentId: "consent-b",
      purpose: "ai_extraction",
    });

    renderPage();

    const selector = await screen.findByLabelText("Choose business for consent");
    expect(selector).toHaveValue("tenant-a");
    expect(screen.getByRole("option", { name: "Alpha Shop" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Beta Shop" })).toBeInTheDocument();

    fireEvent.change(selector, { target: { value: "tenant-b" } });
    fireEvent.click(await screen.findByRole("button", { name: "Grant consent" }));

    await waitFor(() => {
      expect(grantCustomerConsent).toHaveBeenCalledWith("tenant-b", "policy-ai-extract");
    });
  });

  it("shows Bengali consent notice by default and switches to English", async () => {
    const vaultOrgId = "00000000-0000-4000-8000-000000000001";
    loadCustomerAccessGrants.mockResolvedValue([]);
    loadConsentPolicies.mockResolvedValue([
      {
        id: "policy-storage-bn",
        purpose: "document_storage",
        version: "2026-12-20-document-storage-v1",
        locale: "bn",
        title: "ডকুমেন্ট সংরক্ষণের অনুমতি",
        textMd: "বাংলা নোটিশের লেখা",
        textHash: "c".repeat(64),
        effectiveFrom: "2026-12-19T00:00:00.000Z",
        retiredAt: null,
      },
      {
        id: "policy-storage-en",
        purpose: "document_storage",
        version: "2026-12-20-document-storage-v1",
        locale: "en",
        title: "Document storage authorization",
        textMd: "English notice text",
        textHash: "b".repeat(64),
        effectiveFrom: "2026-12-19T00:00:00.000Z",
        retiredAt: null,
      },
    ]);
    loadCustomerConsents.mockResolvedValue([]);
    grantCustomerConsent.mockResolvedValue({
      consentId: "consent-storage-en",
      purpose: "document_storage",
    });

    renderPage();

    expect(await screen.findByText(/বাংলা নোটিশের লেখা/)).toBeInTheDocument();
    expect(screen.queryByText(/English notice text/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "বাংলা" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "English" }));

    expect(await screen.findByText(/English notice text/)).toBeInTheDocument();
    expect(screen.queryByText(/বাংলা নোটিশের লেখা/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Grant consent" }));
    await waitFor(() => {
      expect(grantCustomerConsent).toHaveBeenCalledWith(vaultOrgId, "policy-storage-en");
    });
  });

  it("shows external-AI consent notices and lets the customer grant and revoke consent", async () => {
    loadCustomerAccessGrants.mockResolvedValue([
      {
        id: "grant-1",
        tenantId: "tenant-1",
        purposes: ["applications.manage"],
        status: "active",
        grantedAt: "2026-12-20T10:00:00.000Z",
        expiresAt: null,
        revokedAt: null,
      },
    ]);
    loadConsentPolicies.mockResolvedValue([
      {
        id: "policy-ai-1",
        purpose: "ai_extraction",
        version: "2026-12-20-external-ai-v1",
        locale: "en",
        title: "AI document extraction consent",
        textMd: "Documents are sent through OpenRouter and may involve cross-border transfer.",
        textHash: "a".repeat(64),
        effectiveFrom: "2026-12-19T00:00:00.000Z",
        retiredAt: null,
      },
    ]);
    grantCustomerConsent.mockResolvedValue({ consentId: "consent-1", purpose: "ai_extraction" });
    revokeCustomerConsent.mockResolvedValue(undefined);
    loadCustomerConsents
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "consent-1",
          tenantId: "tenant-1",
          purpose: "ai_extraction",
          status: "granted",
          policyVersionId: "policy-ai-1",
          grantedAt: "2026-12-20T10:05:00.000Z",
          expiresAt: null,
          revokedAt: null,
        },
      ])
      .mockResolvedValue([]);

    renderPage();

    expect(await screen.findByText("AI document extraction")).toBeInTheDocument();
    expect(screen.getByText(/Documents are sent through OpenRouter/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Grant consent" }));

    await waitFor(() => {
      expect(grantCustomerConsent).toHaveBeenCalledWith("tenant-1", "policy-ai-1");
    });

    expect(await screen.findByRole("button", { name: "Revoke consent" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Revoke consent" }));

    await waitFor(() => {
      expect(revokeCustomerConsent).toHaveBeenCalledWith("consent-1");
    });
  });
});
