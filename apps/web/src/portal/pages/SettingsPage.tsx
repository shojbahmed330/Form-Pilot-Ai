import { useState, type FormEvent } from "react";
import { useAuth } from "../../auth/context";
import { requestAccountDeletion } from "../api";
import { Alert } from "../components/Alert";
import { Button } from "../components/Button";
import { PortalCard } from "../components/PortalCard";
import { PortalPageContainer } from "../components/PortalPageContainer";
import { TextField } from "../components/TextField";
import { validateEmail, validatePassword } from "../validation";

type Notice = {
  variant: "success" | "error" | "info";
  title: string;
  message: string;
};

export function SettingsPage() {
  const { configured, session, updateEmail, updatePassword } = useAuth();
  const currentEmail = session?.user.email ?? "";
  const [newEmail, setNewEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordErrors, setPasswordErrors] = useState<Record<string, string>>({});
  const [emailBusy, setEmailBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmDeletion, setConfirmDeletion] = useState(false);
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [deletionDone, setDeletionDone] = useState(false);

  const handleEmailSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!configured || emailBusy) return;

    const normalized = newEmail.trim().toLowerCase();
    const error = validateEmail(normalized);

    setEmailError(error);
    setNotice(null);

    if (error !== null) return;

    setEmailBusy(true);

    try {
      const result = await updateEmail(normalized);

      if (result.error !== undefined) {
        setNotice({ variant: "error", title: "Email not updated", message: result.error });
      } else {
        setNewEmail("");
        setNotice({
          variant: "success",
          title: "Confirmation required",
          message: result.message ?? "Check your inbox to confirm the new email address.",
        });
      }
    } catch {
      setNotice({
        variant: "error",
        title: "Email not updated",
        message: "We couldn't update your email address. Please try again.",
      });
    } finally {
      setEmailBusy(false);
    }
  };

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!configured || passwordBusy) return;

    const nextErrors: Record<string, string> = {};
    const passwordError = validatePassword(password);

    if (passwordError !== null) nextErrors.password = passwordError;

    if (confirmPassword.length === 0) {
      nextErrors.confirmPassword = "Confirm your new password.";
    } else if (password !== confirmPassword) {
      nextErrors.confirmPassword = "Passwords do not match.";
    }

    setPasswordErrors(nextErrors);
    setNotice(null);

    if (Object.keys(nextErrors).length > 0) return;

    setPasswordBusy(true);

    try {
      const result = await updatePassword(password);

      if (result.error !== undefined) {
        setNotice({ variant: "error", title: "Password not updated", message: result.error });
      } else {
        setPassword("");
        setConfirmPassword("");
        setNotice({
          variant: "success",
          title: "Password updated",
          message: result.message ?? "Your password has been updated.",
        });
      }
    } catch {
      setNotice({
        variant: "error",
        title: "Password not updated",
        message: "We couldn't update your password. Please try again.",
      });
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleRequestDeletion = async () => {
    if (deletionBusy) return;
    setDeletionBusy(true);
    setNotice(null);

    try {
      await requestAccountDeletion();
      setDeletionDone(true);
      setConfirmDeletion(false);
      setNotice({
        variant: "success",
        title: "Deletion request started",
        message:
          "Access is blocked immediately. Required active database and storage deletion is processed within a maximum of 7 days; backups expire per provider policy.",
      });
    } catch (deletionError) {
      setNotice({
        variant: "error",
        title: "Deletion request failed",
        message:
          deletionError instanceof Error
            ? deletionError.message
            : "We couldn't start account deletion. Please try again.",
      });
    } finally {
      setDeletionBusy(false);
    }
  };

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title="Settings"
      description="Manage your customer account access and security."
    >
      {!configured ? (
        <Alert variant="info" title="Preview only">
          Supabase authentication is not configured in this environment. Account security changes
          are disabled until authentication is connected.
        </Alert>
      ) : null}

      {notice === null ? null : (
        <Alert variant={notice.variant} title={notice.title}>
          {notice.message}
        </Alert>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <PortalCard
          title="Email address"
          description="Changing your email requires confirmation from the new address."
        >
          <p className="text-xs leading-5 text-slate-600">
            Current email:{" "}
            <span className="font-semibold text-slate-800">{currentEmail || "Not available"}</span>
          </p>
          <form
            className="mt-4 space-y-4"
            aria-label="Change email"
            onSubmit={handleEmailSubmit}
            noValidate
          >
            <TextField
              label="New email"
              type="email"
              name="newEmail"
              autoComplete="email"
              value={newEmail}
              onChange={(event) => {
                setNewEmail(event.target.value);
                setEmailError(null);
              }}
              error={emailError ?? undefined}
              placeholder="you@example.com"
              disabled={!configured || emailBusy}
              required
            />
            <Button
              type="submit"
              variant="portal"
              loading={emailBusy}
              disabled={!configured}
              className="w-full sm:w-auto"
            >
              {emailBusy ? "Sending confirmation…" : "Update email"}
            </Button>
          </form>
        </PortalCard>

        <PortalCard
          title="Password"
          description="Use a unique password with at least 8 characters."
        >
          <form
            className="space-y-4"
            aria-label="Change password"
            onSubmit={handlePasswordSubmit}
            noValidate
          >
            <TextField
              label="New password"
              type="password"
              name="newPassword"
              autoComplete="new-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setPasswordErrors((current) => ({ ...current, password: "" }));
              }}
              error={passwordErrors.password || undefined}
              hint="Use 8–72 characters."
              disabled={!configured || passwordBusy}
              required
            />
            <TextField
              label="Confirm new password"
              type="password"
              name="confirmPassword"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                setPasswordErrors((current) => ({ ...current, confirmPassword: "" }));
              }}
              error={passwordErrors.confirmPassword || undefined}
              disabled={!configured || passwordBusy}
              required
            />
            <Button
              type="submit"
              variant="portal"
              loading={passwordBusy}
              disabled={!configured}
              className="w-full sm:w-auto"
            >
              {passwordBusy ? "Updating password…" : "Update password"}
            </Button>
          </form>
        </PortalCard>
      </div>

      <PortalCard
        title="Account deletion"
        description="Deletion requests are handled under the approved seven-day maximum deletion policy."
      >
        {deletionDone ? (
          <Alert variant="success" title="Deletion request submitted">
            Access is blocked immediately. Required active database and storage deletion is
            processed within a maximum of 7 days; backup copies expire according to the provider's
            policy and immediate backup erasure is not guaranteed.
          </Alert>
        ) : (
          <>
            <p className="text-sm leading-6 text-slate-600">
              Requesting deletion immediately blocks access to your account. All account data,
              profile information, document metadata, versions, and stored objects are deleted
              within a maximum of 7 days (earlier when possible). Failed steps are retried and
              monitored.
            </p>
            <p className="mt-2 text-xs leading-5 text-slate-600">
              Backups remain subject to provider-controlled expiry; deleting active records does not
              guarantee immediate backup erasure.
            </p>
            {confirmDeletion ? (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="danger"
                  loading={deletionBusy}
                  onClick={() => void handleRequestDeletion()}
                >
                  Confirm deletion request
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={deletionBusy}
                  onClick={() => setConfirmDeletion(false)}
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="secondary"
                disabled={!configured}
                onClick={() => setConfirmDeletion(true)}
                className="mt-4"
              >
                Request account deletion
              </Button>
            )}
          </>
        )}
      </PortalCard>
    </PortalPageContainer>
  );
}
