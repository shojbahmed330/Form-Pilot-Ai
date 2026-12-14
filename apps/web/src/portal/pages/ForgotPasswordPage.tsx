import { useRef, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/context";
import { Alert } from "../components/Alert";
import { AuthShell } from "../components/AuthShell";
import { Button } from "../components/Button";
import { Link } from "../components/Link";
import { TextField } from "../components/TextField";
import { validateEmail } from "../validation";

export function ForgotPasswordPage() {
  const { configured, resetPassword } = useAuth();
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmationSent, setConfirmationSent] = useState(false);
  const submittingRef = useRef(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!configured || submittingRef.current) return;

    const normalizedEmail = email.trim().toLowerCase();
    const nextEmailError = validateEmail(normalizedEmail);

    setEmailError(nextEmailError);
    setFormError(null);

    if (nextEmailError !== null) return;

    submittingRef.current = true;
    setSubmitting(true);

    try {
      const result = await resetPassword(normalizedEmail);

      if (result.error !== undefined) {
        setFormError(result.error);
        return;
      }

      setConfirmationSent(true);
    } catch {
      setFormError("We couldn't send the reset email. Please try again.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (confirmationSent) {
    return (
      <AuthShell
        title="Check your inbox"
        subtitle="Password reset instructions are on the way."
        footer={
          <p>
            Remembered it?{" "}
            <Link href="/portal/login" className="font-semibold text-teal-800">
              Back to sign in
            </Link>
          </p>
        }
      >
        <div className="space-y-5">
          <Alert variant="success" title="Reset email requested">
            If an account exists for this email, a password reset link has been sent. Please check
            your inbox.
          </Alert>
          <p className="text-sm leading-6 text-slate-600">
            Follow the link in the email to choose a new password. If you do not see it, check your
            spam or junk folder.
          </p>
          <Link
            href="/portal/login"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-800 focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
          >
            Back to sign in
          </Link>
          <button
            type="button"
            onClick={() => {
              setConfirmationSent(false);
              setEmail("");
              setEmailError(null);
            }}
            className="w-full text-center text-xs font-semibold text-teal-800 underline-offset-4 hover:underline focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-teal-100"
          >
            Use a different email
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your account email and we will send a secure reset link."
      footer={
        <p>
          Remembered it?{" "}
          <Link href="/portal/login" className="font-semibold text-teal-800">
            Back to sign in
          </Link>
        </p>
      }
    >
      <form
        className="space-y-5"
        aria-label="Password reset request"
        aria-busy={submitting}
        onSubmit={handleSubmit}
        noValidate
      >
        {configured ? null : (
          <Alert variant="info" title="Preview only">
            Supabase authentication is not configured in this environment. You can review the reset
            request form, but email delivery cannot be triggered here.
          </Alert>
        )}

        {formError === null ? null : <Alert variant="error">{formError}</Alert>}

        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setEmailError(null);
            setFormError(null);
          }}
          error={emailError ?? undefined}
          placeholder="you@example.com"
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
          {submitting ? "Sending reset link…" : "Send reset link"}
        </Button>

        {configured ? null : (
          <p className="text-center text-xs leading-5 text-slate-500">
            Password recovery becomes available when Supabase authentication is configured.
          </p>
        )}
      </form>
    </AuthShell>
  );
}
