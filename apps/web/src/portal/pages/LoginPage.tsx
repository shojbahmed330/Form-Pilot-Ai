import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/context";
import { navigate } from "../../lib/navigate";
import { Alert } from "../components/Alert";
import { AuthSessionStatus } from "../components/AuthSessionStatus";
import { AuthShell } from "../components/AuthShell";
import { Button } from "../components/Button";
import { Link } from "../components/Link";
import { TextField } from "../components/TextField";
import { getSafeReturnTo } from "../return-to";
import { validateEmail } from "../validation";

export function LoginPage() {
  const { configured, loading, status, error, session, signIn, retryInitialization } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [awaitingSession, setAwaitingSession] = useState(false);
  const submittingRef = useRef(false);
  const returnTo = getSafeReturnTo(window.location.search);

  useEffect(() => {
    if (session !== null) {
      navigate(returnTo);
    }
  }, [returnTo, session]);

  if (loading) {
    return (
      <AuthSessionStatus
        title="Checking your session"
        description="Please wait while we confirm whether you already have an active customer session."
        message="Checking your session…"
        footer={
          <p>
            Need help?{" "}
            <Link href="/portal/forgot-password" className="font-semibold text-teal-800">
              Reset your password
            </Link>
          </p>
        }
      />
    );
  }

  if (status === "error") {
    return (
      <AuthShell
        title="We couldn't verify your session"
        subtitle="No customer data is shown until your session state is confirmed."
        footer={
          <p>
            Return to{" "}
            <Link href="/" className="font-semibold text-teal-800">
              home
            </Link>
          </p>
        }
      >
        <div className="space-y-4">
          <Alert variant="error">
            {error ?? "Check your connection and try again. Your session could not be verified."}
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

  if (session !== null || awaitingSession) {
    return (
      <AuthSessionStatus
        title="Opening your portal"
        description="Your customer session is being prepared."
        message={
          session !== null
            ? "Session confirmed. Redirecting to your portal…"
            : "Sign-in accepted. Waiting for your session…"
        }
        footer={
          <p>
            Taking too long?{" "}
            <Link href="/portal/login" className="font-semibold text-teal-800">
              Try signing in again
            </Link>
          </p>
        }
      />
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

    const normalizedEmail = email.trim().toLowerCase();
    const nextErrors: Record<string, string> = {};
    const emailError = validateEmail(normalizedEmail);

    if (emailError !== null) nextErrors.email = emailError;
    if (password.length === 0) nextErrors.password = "Password is required.";

    setErrors(nextErrors);
    setFormError(null);

    if (Object.keys(nextErrors).length > 0) return;

    submittingRef.current = true;
    setSubmitting(true);

    try {
      const result = await signIn(normalizedEmail, password);

      if (result.error !== undefined) {
        setFormError(result.error);
        return;
      }

      setAwaitingSession(true);
    } catch {
      setFormError("We couldn't sign you in. Please try again.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to review your profile and account details."
      footer={
        <div className="space-y-2">
          <p>
            New to FormPilot?{" "}
            <Link href="/portal/register" className="font-semibold text-teal-800">
              Create an account
            </Link>
          </p>
          <p>
            <Link href="/portal/forgot-password" className="font-semibold text-teal-800">
              Forgot your password?
            </Link>
          </p>
        </div>
      }
    >
      <form
        className="space-y-5"
        aria-label="Customer login"
        aria-busy={submitting}
        onSubmit={handleSubmit}
        noValidate
      >
        {configured ? null : (
          <Alert variant="info" title="Preview only">
            Supabase authentication is not configured in this environment. You can review the
            sign-in form, but sign-in cannot be submitted here.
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
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            clearError("password");
          }}
          error={errors.password}
          placeholder="Your password"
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
          {submitting ? "Signing in…" : "Sign in"}
        </Button>

        {configured ? null : (
          <p className="text-center text-xs leading-5 text-slate-500">
            Sign-in becomes available when Supabase authentication is configured.
          </p>
        )}
      </form>
    </AuthShell>
  );
}
