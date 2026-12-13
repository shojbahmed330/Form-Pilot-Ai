import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/context";
import { navigate } from "../../lib/navigate";
import { Alert } from "../components/Alert";
import { AuthShell } from "../components/AuthShell";
import { Button } from "../components/Button";
import { ConfigNotice } from "../components/ConfigNotice";
import { Link } from "../components/Link";
import { TextField } from "../components/TextField";
import { validateEmail, validatePassword } from "../validation";

export function RegisterPage() {
  const { configured, session, signUp } = useAuth();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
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
    const passwordError = validatePassword(password);

    if (fullName.trim().length === 0) nextErrors.fullName = "Full name is required.";
    if (emailError !== null) nextErrors.email = emailError;
    if (passwordError !== null) nextErrors.password = passwordError;
    if (password !== confirmPassword) nextErrors.confirmPassword = "Passwords do not match.";

    setErrors(nextErrors);
    setFormError(null);
    setMessage(null);

    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    const result = await signUp({
      email: email.trim(),
      password,
      fullName: fullName.trim(),
    });
    setSubmitting(false);

    if (result.error !== undefined) {
      setFormError(result.error);
      return;
    }

    if (result.needsConfirmation === true) {
      setMessage(result.message ?? "Check your inbox to confirm your email address.");
      return;
    }

    navigate("/portal");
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
      <form className="space-y-5" onSubmit={handleSubmit} noValidate>
        {formError === null ? null : <Alert variant="error">{formError}</Alert>}
        {message === null ? null : <Alert variant="success">{message}</Alert>}
        <TextField
          label="Full name"
          name="fullName"
          autoComplete="name"
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          {...(errors.fullName === undefined ? {} : { error: errors.fullName })}
          placeholder="Your full name"
          required
        />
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
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          {...(errors.password === undefined ? {} : { error: errors.password })}
          hint="Use at least 8 characters."
          required
        />
        <TextField
          label="Confirm password"
          type="password"
          name="confirmPassword"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          {...(errors.confirmPassword === undefined ? {} : { error: errors.confirmPassword })}
          required
        />
        <Button type="submit" loading={submitting} className="w-full">
          Create account
        </Button>
      </form>
    </AuthShell>
  );
}
