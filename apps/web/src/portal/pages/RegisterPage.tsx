import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/context";
import { navigate } from "../../lib/navigate";
import { Alert } from "../components/Alert";
import { AuthShell } from "../components/AuthShell";
import { Button } from "../components/Button";
import { Link } from "../components/Link";
import { TextField } from "../components/TextField";
import { PROFILE_FIELD_LIMITS, validateEmail, validatePassword } from "../validation";

const MAX_NAME_LENGTH = PROFILE_FIELD_LIMITS.full_name;

function SessionStatus({
  title,
  description,
  message,
}: {
  title: string;
  description: string;
  message: string;
}) {
  return (
    <AuthShell
      title={title}
      subtitle={description}
      footer={
        <p>
          Need to sign in instead?{" "}
          <Link href="/portal/login" className="font-semibold text-teal-800">
            Go to sign in
          </Link>
        </p>
      }
    >
      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-3 rounded-xl border border-blue-100 bg-blue-50/60 p-4 text-sm text-blue-900"
      >
        <span
          aria-hidden="true"
          className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-blue-700 border-t-transparent"
        />
        <span>{message}</span>
      </div>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { configured, loading, session, signUp } = useAuth();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [awaitingSession, setAwaitingSession] = useState(false);
  const [confirmationNeeded, setConfirmationNeeded] = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (session !== null) {
      navigate("/portal");
    }
  }, [session]);

  if (loading) {
    return (
      <SessionStatus
        title="Checking your session"
        description="Please wait while we confirm whether you already have an active customer session."
        message="Checking your session…"
      />
    );
  }

  if (session !== null || awaitingSession) {
    return (
      <SessionStatus
        title="Opening your portal"
        description="Your customer session is being prepared."
        message={
          session !== null
            ? "Session confirmed. Redirecting to your portal…"
            : "Registration accepted. Waiting for your session…"
        }
      />
    );
  }

  if (confirmationNeeded) {
    return (
      <AuthShell
        title="Check your inbox"
        subtitle="Confirm your email address to continue with your customer account."
        footer={
          <p>
            Already confirmed?{" "}
            <Link href="/portal/login" className="font-semibold text-teal-800">
              Sign in
            </Link>
          </p>
        }
      >
        <div className="space-y-5">
          <Alert variant="success" title="Confirmation email sent">
            If that email address can be used, we sent a confirmation link. Check your inbox and
            follow the link to activate your customer account.
          </Alert>
          <p className="text-sm leading-6 text-slate-600">
            Once your email is confirmed, return to the sign-in page to access your customer portal.
          </p>
          <Link
            href="/portal/login"
            className="inline-flex min-h-10 w-full items-center justify-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-800 focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
          >
            Back to sign in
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

    if (!configured || submittingRef.current) return;

    const trimmedName = fullName.trim();
    const normalizedEmail = email.trim().toLowerCase();
    const nextErrors: Record<string, string> = {};

    if (trimmedName.length === 0) {
      nextErrors.fullName = "Full name is required.";
    } else if (trimmedName.length > MAX_NAME_LENGTH) {
      nextErrors.fullName = `Keep your name under ${MAX_NAME_LENGTH} characters.`;
    }

    const emailError = validateEmail(normalizedEmail);
    if (emailError !== null) {
      nextErrors.email = emailError;
    }

    const passwordError = validatePassword(password);
    if (passwordError !== null) {
      nextErrors.password = passwordError;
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
      const result = await signUp({
        email: normalizedEmail,
        password,
        fullName: trimmedName,
      });

      if (result.error !== undefined) {
        setFormError(result.error);
        return;
      }

      if (result.needsConfirmation === true) {
        setConfirmationNeeded(true);
        return;
      }

      setAwaitingSession(true);
    } catch {
      setFormError("We couldn't create your account. Please try again.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Create your customer account"
      subtitle="Set up your secure profile so your application details stay ready."
      footer={
        <p>
          Already have an account?{" "}
          <Link href="/portal/login" className="font-semibold text-teal-800">
            Sign in
          </Link>
        </p>
      }
    >
      <form
        className="space-y-5"
        aria-label="Customer registration"
        aria-busy={submitting}
        onSubmit={handleSubmit}
        noValidate
      >
        {configured ? null : (
          <Alert variant="info" title="Preview only">
            Supabase authentication is not configured in this environment. You can review the
            registration form, but registration cannot be submitted here.
          </Alert>
        )}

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
          label="Full name"
          name="fullName"
          autoComplete="name"
          value={fullName}
          onChange={(event) => {
            setFullName(event.target.value);
            clearError("fullName");
          }}
          error={errors.fullName}
          placeholder="Your full name"
          maxLength={MAX_NAME_LENGTH}
          disabled={submitting}
          required
        />
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            clearError("email");
          }}
          error={errors.email}
          placeholder="you@example.com"
          disabled={submitting}
          required
        />
        <TextField
          label="Password"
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
          label="Confirm password"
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
          variant={configured ? "portal" : "secondary"}
          loading={submitting}
          disabled={!configured || submitting}
          className={`w-full ${
            configured ? "" : "disabled:!bg-slate-100 disabled:!text-slate-500"
          }`}
        >
          {submitting ? "Creating account…" : "Create account"}
        </Button>

        {configured ? null : (
          <p className="text-center text-xs leading-5 text-slate-500">
            Registration becomes available when Supabase authentication is configured.
          </p>
        )}
      </form>
    </AuthShell>
  );
}
