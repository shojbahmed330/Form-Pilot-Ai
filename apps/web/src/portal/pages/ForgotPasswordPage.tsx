import { useState, type FormEvent } from "react";
import { useAuth } from "../../auth/context";
import { Alert } from "../components/Alert";
import { AuthShell } from "../components/AuthShell";
import { Button } from "../components/Button";
import { ConfigNotice } from "../components/ConfigNotice";
import { Link } from "../components/Link";
import { TextField } from "../components/TextField";
import { validateEmail } from "../validation";

export function ForgotPasswordPage() {
  const { configured, resetPassword } = useAuth();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!configured) {
    return <ConfigNotice />;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const emailError = validateEmail(email);

    setError(emailError);
    setMessage(null);

    if (emailError !== null) return;

    setSubmitting(true);
    const result = await resetPassword(email.trim());
    setSubmitting(false);

    if (result.error !== undefined) {
      setError(result.error);
      return;
    }

    setMessage(result.message ?? "If that email exists, a reset link has been sent.");
  };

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
      <form className="space-y-5" onSubmit={handleSubmit} noValidate>
        {error === null ? null : <Alert variant="error">{error}</Alert>}
        {message === null ? null : <Alert variant="success">{message}</Alert>}
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          {...(error === null ? {} : { error })}
          placeholder="you@example.com"
          required
        />
        <Button type="submit" loading={submitting} className="w-full">
          Send reset link
        </Button>
      </form>
    </AuthShell>
  );
}
