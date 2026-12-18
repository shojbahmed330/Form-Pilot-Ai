import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { PortalDataError } from "../api";
import { ProfilePage } from "./ProfilePage";

const apiMocks = vi.hoisted(() => ({
  loadCustomerProfile: vi.fn(),
  savePortalProfile: vi.fn(),
  uploadAvatar: vi.fn(),
  removeAvatar: vi.fn(),
  getAvatarUrl: vi.fn(),
}));

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    loadCustomerProfile: apiMocks.loadCustomerProfile,
    savePortalProfile: apiMocks.savePortalProfile,
    uploadAvatar: apiMocks.uploadAvatar,
    removeAvatar: apiMocks.removeAvatar,
    getAvatarUrl: apiMocks.getAvatarUrl,
  };
});

const baseAuth: AuthContextValue = {
  configured: true,
  loading: false,
  status: "authenticated",
  error: null,
  session: null,
  user: null,
  signIn: async () => ({}),
  signUp: async () => ({}),
  signOut: async () => ({}),
  resetPassword: async () => ({}),
  updateEmail: async () => ({}),
  updatePassword: async () => ({}),
  refreshSession: async () => ({}),
  retryInitialization: async () => {},
};

function sessionFor(email: string): Session {
  return {
    access_token: "test-access-token",
    refresh_token: "test-refresh-token",
    expires_in: 3600,
    token_type: "bearer",
    user: { id: "customer-1", email },
  } as unknown as Session;
}

function profileRecord(fields: Record<string, string> = {}) {
  return {
    customerId: "11111111-1111-4111-8111-111111111111",
    status: "active",
    createdAt: "2026-01-01T00:00:00.000Z",
    email: "ada@example.test",
    fields,
    profileVersion: 2,
    profileVersionId: "33333333-3333-4333-8333-333333333333",
    profileStatus: "draft",
  };
}

function renderProfile(overrides: Partial<AuthContextValue> = {}) {
  const session = sessionFor("ada@example.test");

  return render(
    <AuthContext.Provider
      value={{
        ...baseAuth,
        session,
        user: session.user,
        ...overrides,
      }}
    >
      <ProfilePage />
    </AuthContext.Provider>,
  );
}

async function openEditor() {
  fireEvent.click(await screen.findByRole("button", { name: /edit profile/i }));
  return screen.getByRole("form", { name: "Profile details" });
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.loadCustomerProfile.mockResolvedValue(
    profileRecord({
      full_name: "Ada Lovelace",
      phone: "+1 555 0100",
      country: "United Kingdom",
    }),
  );
  apiMocks.savePortalProfile.mockResolvedValue({ version: 3, fieldCount: 3 });
  apiMocks.uploadAvatar.mockResolvedValue("11111111-1111-4111-8111-111111111111/avatar-1.jpg");
  apiMocks.removeAvatar.mockResolvedValue(undefined);
  apiMocks.getAvatarUrl.mockResolvedValue("https://storage.example.test/signed-avatar");
});

describe("ProfilePage", () => {
  it("loads and displays the authenticated customer profile", async () => {
    renderProfile();

    expect(await screen.findByRole("heading", { name: "Ada Lovelace" })).toBeInTheDocument();
    expect(screen.getByText("ada@example.test")).toBeInTheDocument();
    expect(screen.getByText(/profile version 2/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Personal information" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Contact information" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Additional information" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /edit profile/i })).toBeInTheDocument();
    expect(apiMocks.loadCustomerProfile).toHaveBeenCalledTimes(1);
  });

  it("shows a loading state while the profile is retrieved", () => {
    apiMocks.loadCustomerProfile.mockReturnValue(new Promise(() => {}));

    renderProfile();

    expect(screen.getByText("Loading your profile")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /edit profile/i })).not.toBeInTheDocument();
  });

  it("shows a recoverable load error and retries", async () => {
    apiMocks.loadCustomerProfile
      .mockRejectedValueOnce(new PortalDataError("Your customer profile is not ready yet."))
      .mockResolvedValueOnce(profileRecord({ full_name: "Ada Lovelace" }));

    renderProfile();

    expect(await screen.findByRole("alert")).toHaveTextContent(/not ready yet/i);
    expect(screen.queryByRole("button", { name: /edit profile/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByRole("heading", { name: "Ada Lovelace" })).toBeInTheDocument();
    expect(apiMocks.loadCustomerProfile).toHaveBeenCalledTimes(2);
  });

  it("validates the profile and keeps email read-only", async () => {
    renderProfile();
    await openEditor();

    expect(screen.getByLabelText(/email address/i)).toHaveAttribute("readonly");
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    const summary = screen.getByRole("alert");
    expect(within(summary).getByText("Full name is required.")).toBeInTheDocument();
    expect(within(summary).getByText(/use 6.40 digits/i)).toBeInTheDocument();
    expect(apiMocks.savePortalProfile).not.toHaveBeenCalled();
  });

  it("saves supported fields, refreshes the profile, and shows success", async () => {
    apiMocks.loadCustomerProfile
      .mockResolvedValueOnce(profileRecord({ full_name: "Ada Lovelace", phone: "+1 555 0100" }))
      .mockResolvedValueOnce(
        profileRecord({
          full_name: "Ada Byron",
          preferred_name: "Ada",
          phone: "+1 555 0199",
          country: "United Kingdom",
        }),
      );

    renderProfile();
    await openEditor();

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "  Ada Byron  " },
    });
    fireEvent.change(screen.getByLabelText(/preferred name/i), {
      target: { value: " Ada " },
    });
    fireEvent.change(screen.getByLabelText(/mobile number/i), {
      target: { value: "+1 555 0199" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(apiMocks.savePortalProfile).toHaveBeenCalledTimes(1);
    });

    const payload = apiMocks.savePortalProfile.mock.calls[0]?.[0] as Record<string, string>;
    expect(payload).toBeDefined();
    expect(payload.full_name).toBe("Ada Byron");
    expect(payload.preferred_name).toBe("Ada");
    expect(payload.phone).toBe("+1 555 0199");
    expect(payload).not.toHaveProperty("email");
    expect(payload).not.toHaveProperty("customerId");
    expect(payload).not.toHaveProperty("tenant_id");

    expect(await screen.findByText("Profile saved")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Ada Byron" })).toBeInTheDocument();
    expect(apiMocks.loadCustomerProfile).toHaveBeenCalledTimes(2);
  });

  it("discards edits when Cancel or Escape is used", async () => {
    renderProfile();
    let form = await openEditor();

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Grace Hopper" },
    });
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(screen.getByRole("heading", { name: "Ada Lovelace" })).toBeInTheDocument();

    form = await openEditor();
    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Grace Hopper" },
    });
    fireEvent.keyDown(form, { key: "Escape" });
    expect(screen.getByRole("heading", { name: "Ada Lovelace" })).toBeInTheDocument();
    expect(screen.queryByText("Grace Hopper")).not.toBeInTheDocument();
  });

  it("shows a safe save error and keeps the form", async () => {
    apiMocks.savePortalProfile.mockRejectedValue(
      new PortalDataError("Your account is not active. Contact support for help."),
    );
    renderProfile();
    await openEditor();

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Ada Byron" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/not active/i);
    expect(screen.getByRole("form", { name: "Profile details" })).toBeInTheDocument();
  });

  it("handles unexpected save exceptions", async () => {
    apiMocks.savePortalProfile.mockRejectedValue(new Error("network down"));
    renderProfile();
    await openEditor();

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Ada Byron" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't save your profile/i);
    expect(screen.getByRole("button", { name: /save changes/i })).toBeEnabled();
  });

  it("prevents duplicate saves while a request is pending", async () => {
    let resolveSave: ((value: { version: number; fieldCount: number }) => void) | undefined;
    apiMocks.savePortalProfile.mockReturnValue(
      new Promise((resolve) => {
        resolveSave = resolve;
      }),
    );
    renderProfile();
    await openEditor();

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Ada Byron" },
    });
    const form = screen.getByRole("form", { name: "Profile details" });
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(apiMocks.savePortalProfile).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /saving/i })).toBeDisabled();

    resolveSave?.({ version: 3, fieldCount: 1 });
    await screen.findByText("Profile saved");
  });

  it("shows no profile data when the authenticated session is rejected", async () => {
    apiMocks.loadCustomerProfile.mockRejectedValue(
      new PortalDataError("Your session has expired. Please sign in again."),
    );

    renderProfile();

    expect(await screen.findByRole("alert")).toHaveTextContent(/session has expired/i);
    expect(screen.queryByText("Ada Lovelace")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /edit profile/i })).not.toBeInTheDocument();
  });

  it("shows an unavailable read-only preview when Supabase is not configured", () => {
    renderProfile({ configured: false, status: "unauthenticated", session: null, user: null });

    expect(screen.getByText(/profile persistence is not configured/i)).toBeInTheDocument();
    expect(screen.getByText("Preview only")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /edit profile/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Profile details" })).not.toBeInTheDocument();
    expect(apiMocks.loadCustomerProfile).not.toHaveBeenCalled();
  });

  it("uploads and persists a profile avatar with existing profile fields", async () => {
    renderProfile();
    await screen.findByRole("heading", { name: "Ada Lovelace" });

    const file = new File(["synthetic-image"], "avatar.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Upload profile photo"), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(apiMocks.uploadAvatar).toHaveBeenCalledTimes(1);
    });
    expect(apiMocks.uploadAvatar).toHaveBeenCalledWith(
      file,
      "11111111-1111-4111-8111-111111111111",
    );
    await waitFor(() => {
      expect(apiMocks.savePortalProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          full_name: "Ada Lovelace",
          avatar_path: "11111111-1111-4111-8111-111111111111/avatar-1.jpg",
        }),
      );
    });
    expect(await screen.findByText("Photo updated")).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: "Profile photo" })).toHaveAttribute(
      "src",
      "https://storage.example.test/signed-avatar",
    );
  });

  it("removes a stored avatar and keeps the profile saved without avatar_path", async () => {
    apiMocks.loadCustomerProfile.mockResolvedValue(
      profileRecord({
        full_name: "Ada Lovelace",
        avatar_path: "11111111-1111-4111-8111-111111111111/avatar-old.png",
      }),
    );

    renderProfile();
    await screen.findByRole("heading", { name: "Ada Lovelace" });
    expect(await screen.findByRole("img", { name: "Profile photo" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));

    await waitFor(() => {
      expect(apiMocks.removeAvatar).toHaveBeenCalledWith(
        "11111111-1111-4111-8111-111111111111/avatar-old.png",
      );
    });
    const payload = apiMocks.savePortalProfile.mock.calls[0]?.[0] as Record<string, string>;
    expect(payload.full_name).toBe("Ada Lovelace");
    expect(payload).not.toHaveProperty("avatar_path");
    expect(await screen.findByText("Photo removed")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Profile photo" })).not.toBeInTheDocument();
  });

  it("does not expose sensitive identifiers or business data", async () => {
    renderProfile();
    await screen.findByRole("heading", { name: "Ada Lovelace" });

    expect(screen.queryByLabelText(/passport|national id/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Revenue")).not.toBeInTheDocument();
    expect(screen.queryByText("Staff management")).not.toBeInTheDocument();
    expect(screen.getByText(/does not display other customers/i)).toBeInTheDocument();
  });
});
