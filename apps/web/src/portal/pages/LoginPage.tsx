import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/context";
import { navigate } from "../../lib/navigate";
import { Alert } from "../components/Alert";
import { AuthShell } from "../components/AuthShell";
import { Button } from "../components/Button";
import { ConfigNotice } from "../components/ConfigNotice";
import { Link } from "../components/Link";
import { TextField } from "../components/TextField";
import { validateEmail } from "../validation";

export function LoginPage() {
  const { configured, session, signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (session !== null) {
      navigate("/portal");
    }
  }, [session]);

  if (!configured) {
    return <ConfigNotice />;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    const emailError = validateEmail(email);

    if (emailError !== null) nextErrors.email = emailError;
    if (password.length === 0) nextErrors.password = "Password is required.";

    setErrors(nextErrors);
    setFormError(null);

    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    const result = await signIn(email.trim(), password);
    setSubmitting(false);

    if (result.error !== undefined) {
      setFormError(result.error);
      return;
    }

    navigate("/portal");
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
      <form className="space-y-5" onSubmit={handleSubmit} noValidate>
        {formError === null ? null : <Alert variant="error">{formError}</Alert>}
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          {...(errors.email === undefined ? {} : { error: errors.email })}
          placeholder="you@example.com"
          required
        />
        <TextField
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          {...(errors.password === undefined ? {} : { error: errors.password })}
          placeholder="Your password"
          required
        />
        <Button type="submit" loading={submitting} className="w-full">
          Sign in
        </Button>
      </form>
    </AuthShell>
  );
}
