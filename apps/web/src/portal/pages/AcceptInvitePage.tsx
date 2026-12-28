import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert } from "../components/Alert";
import { AuthSessionStatus } from "../components/AuthSessionStatus";
import { AuthShell } from "../components/AuthShell";
import { Button } from "../components/Button";
import { Link } from "../components/Link";
import { TextField } from "../components/TextField";
import { validatePassword } from "../validation";
import {
  acceptStaffInvitationWithNewAccount,
  InviteOnboardingError,
  inspectStaffInvitation,
  type AcceptedInvitation,
  type InvitationInspection,
} from "../accept-invite-api";

type AcceptInvitePageProps = {
  token?: string;
};

function readTokenFromLocation(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get("token") ?? params.get("invitationToken") ?? "";
}

export function AcceptInvitePage({ token: providedToken }: AcceptInvitePageProps = {}) {
  const [token] = useState(() => providedToken ?? readTokenFromLocation());
  const [stage, setStage] = useState<"loading" | "ready" | "error" | "done">("loading");
  const [inspection, setInspection] = useState<InvitationInspection | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [accountExists, setAccountExists] = useState(false);
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [accepted, setAccepted] = useState<AcceptedInvitation | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    let active = true;
    if (token.trim().length === 0) {
      setStage("error");
      setErrorMessage(
        "This invitation link is missing its token. Ask the business owner for a new link.",
      );
      return () => {
        active = false;
      };
    }
    setStage("loading");
    setErrorMessage(null);
    inspectStaffInvitation(token)
      .then((result) => {
        if (!active) return;
        setInspection(result);
        setStage("ready");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setStage("error");
        setErrorMessage(
          error instanceof InviteOnboardingError
            ? error.message
            : "This invitation link could not be verified. Please ask for a new invitation.",
        );
      });
    return () => {
      active = false;
    };
  }, [token]);

  const clearError = (field: string) => {
    setErrors((current) => {
      if (current[field] === undefined) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setFormError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || inspection === null) return;

    const trimmedName = fullName.trim();
    const nextErrors: Record<string, string> = {};
    if (trimmedName.length === 0) {
      nextErrors.fullName = "Full name is required.";
    } else if (trimmedName.length > 200) {
      nextErrors.fullName = "Keep your name under 200 characters.";
    }
    const passwordError = validatePassword(password);
    if (passwordError !== null) nextErrors.password = passwordError;
    if (confirmPassword.length === 0) {
      nextErrors.confirmPassword = "Confirm your password.";
    } else if (password !== confirmPassword) {
      nextErrors.confirmPassword = "Passwords do not match.";
    }
    setErrors(nextErrors);
    setFormError(null);
    if (Object.keys(nextErrors).length > 0) return;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await acceptStaffInvitationWithNewAccount({
        token,
        fullName: trimmedName,
        password,
      });
      setAccepted(result);
      setStage("done");
    } catch (error) {
      if (error instanceof InviteOnboardingError) {
        setFormError(error.message);
        if (error.status === 409 && /already exists/i.test(error.message)) {
          setAccountExists(true);
        }
      } else {
        setFormError("We couldn't create your staff account. Please try again.");
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (stage === "loading") {
    return (
      <AuthSessionStatus
        title="Checking your invitation"
        description="Please wait while we verify this staff invitation link."
        message="Checking your invitation..."
      />
    );
  }

  if (stage === "error") {
    return (
      <AuthShell
        title="Invitation link could not be used"
        subtitle="This invitation link is invalid, expired, or already used."
        footer={
          <p>
            Already have an account?{" "}
            <Link href="/portal/login?returnTo=/app" className="font-semibold text-teal-800">
              Sign in
            </Link>
          </p>
        }
      >
        <div className="space-y-4">
          <Alert variant="error" title="Invitation unavailable">
            {errorMessage ?? "This invitation link could not be verified."}
          </Alert>
          <p className="text-sm leading-6 text-slate-600">
            Ask the organization Owner or Admin to create and send a new invitation.
          </p>
        </div>
      </AuthShell>
    );
  }

  if (stage === "done" && accepted !== null) {
    return (
      <AuthShell
        title="Your staff account is ready"
        subtitle="Your account has been created and added to the organization workspace."
        footer={
          <p>
            <Link href="/portal/login?returnTo=/app" className="font-semibold text-teal-800">
              Sign in
            </Link>
          </p>
        }
      >
        <div className="space-y-5">
          <Alert variant="success" title="Invitation accepted">
            Sign in with <strong>{accepted.email}</strong> and the password you just created to open{" "}
            {accepted.organizationName}.
          </Alert>
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            <p>
              <span className="font-semibold">Organization:</span> {accepted.organizationName}
            </p>
            <p className="mt-1">
              <span className="font-semibold">Role:</span> {accepted.role}
            </p>
            <p className="mt-1">
              <span className="font-semibold">Email:</span> {accepted.email}
            </p>
          </div>
          <Link
            href="/portal/login?returnTo=/app"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-800 focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
          >
            Sign in to staff workspace
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (inspection === null) return null;

  return (
    <AuthShell
      title="Accept staff invitation"
      subtitle={`${inspection.organizationName} invited you to join as ${inspection.role}.`}
      footer={
        <p>
          Already have an account?{" "}
          <Link href="/portal/login?returnTo=/app" className="font-semibold text-teal-800">
            Sign in
          </Link>
        </p>
      }
    >
      <form
        className="space-y-5"
        aria-label="Accept staff invitation"
        aria-busy={submitting}
        onSubmit={handleSubmit}
        noValidate
      >
        <Alert variant="info" title="Invited email">
          <span className="break-all font-semibold">{inspection.email}</span>
          <span className="mt-1 block text-xs leading-5">
            This invitation works only for this email address. Create a password to open your staff
            account and join the workspace.
          </span>
        </Alert>

        {formError === null ? null : <Alert variant="error">{formError}</Alert>}
        {accountExists ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">
            <p className="font-semibold text-slate-900">This email already has an account</p>
            <p className="mt-1">
              Sign in with that account. If it is already a staff account with no workspace yet,
              open the staff workspace and paste your invitation token into the Invitation token
              field.
            </p>
            <Link
              href="/portal/login?returnTo=/app"
              className="mt-3 inline-flex font-semibold text-teal-800"
            >
              Go to sign in
            </Link>
          </div>
        ) : null}

        <TextField
          label="Full name"
          value={fullName}
          onChange={(event) => {
            setFullName(event.target.value);
            clearError("fullName");
          }}
          error={errors.fullName}
          disabled={submitting}
          autoComplete="name"
          required
        />
        <TextField
          label="Password"
          type="password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            clearError("password");
          }}
          error={errors.password}
          hint="Use at least 8 characters."
          disabled={submitting}
          autoComplete="new-password"
          required
        />
        <TextField
          label="Confirm password"
          type="password"
          value={confirmPassword}
          onChange={(event) => {
            setConfirmPassword(event.target.value);
            clearError("confirmPassword");
          }}
          error={errors.confirmPassword}
          disabled={submitting}
          autoComplete="new-password"
          required
        />
        <Button type="submit" variant="portal" loading={submitting} className="w-full">
          Create account &amp; join
        </Button>
      </form>
    </AuthShell>
  );
}
