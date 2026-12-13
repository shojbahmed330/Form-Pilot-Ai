import { useRef, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/context";
import { Alert } from "../components/Alert";
import { AuthSessionStatus } from "../components/AuthSessionStatus";
import { AuthShell } from "../components/AuthShell";
import { Button } from "../components/Button";
import { Link } from "../components/Link";
import { TextField } from "../components/TextField";
import { validatePassword } from "../validation";

export function ResetPasswordPage() {
  const { configured, loading, status, error, session, updatePassword, retryInitialization } =
    useAuth();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [updated, setUpdated] = useState(false);
  const submittingRef = useRef(false);

  if (loading) {
    return (
      <AuthSessionStatus
        title="Checking your recovery link"
        description="Please wait while we verify the password reset session."
        message="Checking your recovery link…"
        footer={
          <p>
            Need a new link?{" "}
            <Link href="/portal/forgot-password" className="font-semibold text-teal-800">
              Request another
            </Link>
          </p>
        }
      />
    );
  }

  if (status === "error") {
    return (
      <AuthShell
        title="We couldn't verify your recovery link"
        subtitle="No password can be changed until the reset session is confirmed."
        footer={
          <p>
            <Link href="/portal/forgot-password" className="font-semibold text-teal-800">
              Request a new reset link
            </Link>
          </p>
        }
      >
        <div className="space-y-4">
          <Alert variant="error">
            {error ??
              "Check your connection and try again. The recovery session could not be verified."}
          </Alert>
          <Button
            type="button"
            variant="portal"
            onClick={() => {
              void retryInitialization();
            }}
            className="w-full"
          >
            Try again
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (!configured) {
    return (
      <AuthShell
        title="Password reset unavailable"
        subtitle="Authentication is not configured in this environment."
        footer={
          <p>
            <Link href="/portal/login" className="font-semibold text-teal-800">
              Back to sign in
            </Link>
          </p>
        }
      >
        <div className="space-y-4">
          <Alert variant="info" title="Reset link cannot be used">
            Password recovery requires Supabase authentication. This development preview cannot
            process a recovery link.
          </Alert>
          <Link
            href="/portal/forgot-password"
            className="inline-flex min-h-10 w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
          >
            Request a reset link
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (updated) {
    return (
      <AuthShell
        title="Password updated"
        subtitle="Your customer account password has been changed securely."
        footer={
          <p>
            <Link href="/portal/login" className="font-semibold text-teal-800">
              Return to sign in
            </Link>
          </p>
        }
      >
        <div className="space-y-5">
          <Alert variant="success" title="Password updated">
            Your password has been updated. You can continue to your portal or return to sign in
            with the new password.
          </Alert>
          {session === null ? null : (
            <Link
              href="/portal"
              className="inline-flex min-h-10 w-full items-center justify-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-800 focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
            >
              Continue to portal
            </Link>
          )}
          <Link
            href="/portal/login"
            className="inline-flex min-h-10 w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
          >
            Return to sign in
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (session === null) {
    return (
      <AuthShell
        title="Reset link unavailable"
        subtitle="This password reset link is invalid, expired, or missing."
        footer={
          <p>
            <Link href="/portal/login" className="font-semibold text-teal-800">
              Back to sign in
            </Link>
          </p>
        }
      >
        <div className="space-y-4">
          <Alert variant="info" title="Request a new link">
            Password reset links can expire. Request a new one to continue.
          </Alert>
          <Link
            href="/portal/forgot-password"
            className="inline-flex min-h-10 w-full items-center justify-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-800 focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
          >
            Request a new reset link
          </Link>
        </div>
      </AuthShell>
    );
  }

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

    if (submittingRef.current) return;

    const nextErrors: Record<string, string> = {};

    if (password.length === 0) {
      nextErrors.password = "Password is required.";
    } else {
      const passwordError = validatePassword(password);
      if (passwordError !== null) nextErrors.password = passwordError;
    }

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
      const result = await updatePassword(password);

      if (result.error !== undefined) {
        setFormError(result.error);
        return;
      }

      setUpdated(true);
    } catch {
      setFormError("We couldn't update your password. Please try again.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Choose a new password"
      subtitle="Enter and confirm a new password for your customer account."
      footer={
        <div className="space-y-2">
          <p>
            Need a new link?{" "}
            <Link href="/portal/forgot-password" className="font-semibold text-teal-800">
              Request another
            </Link>
          </p>
          <p>
            <Link href="/portal/login" className="font-semibold text-teal-800">
              Back to sign in
            </Link>
          </p>
        </div>
      }
    >
      <form
        className="space-y-5"
        aria-label="Password reset"
        aria-busy={submitting}
        onSubmit={handleSubmit}
        noValidate
      >
        {formError === null ? null : <Alert variant="error">{formError}</Alert>}

        {Object.keys(errors).length > 0 ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"
          >
            <p className="font-semibold">Please review the highlighted fields.</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {[...new Set(Object.values(errors))].map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <TextField
          label="New password"
          type="password"
          name="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            clearError("password");
          }}
          error={errors.password}
          hint="Use 8–72 characters."
          disabled={submitting}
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
            clearError("confirmPassword");
          }}
          error={errors.confirmPassword}
          disabled={submitting}
          required
        />

        <Button
          type="submit"
          variant="portal"
          loading={submitting}
          disabled={submitting}
          className="w-full"
        >
          {submitting ? "Updating password…" : "Update password"}
        </Button>
      </form>
    </AuthShell>
  );
}
