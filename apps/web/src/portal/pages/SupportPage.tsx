import { useState, type FormEvent } from "react";
import { WEBSITE_REGISTRY_DEFAULT_CATEGORIES } from "@formpilot/shared/website-registry";
import { useOptionalAuth } from "../../auth/context";
import { requestCustomerWebsiteSupport } from "../api";
import { Alert } from "../components/Alert";
import { Button } from "../components/Button";
import { Link } from "../components/Link";
import { PortalCard } from "../components/PortalCard";
import { PortalPageContainer } from "../components/PortalPageContainer";
import { SelectField } from "../components/SelectField";
import { TextField } from "../components/TextField";

export function SupportPage() {
  const auth = useOptionalAuth();
  const configured = auth?.configured ?? false;
  const authenticated = auth?.status === "authenticated";
  const canSubmit = configured && authenticated;
  const [domain, setDomain] = useState("");
  const [url, setUrl] = useState("");
  const [categoryKey, setCategoryKey] = useState("other");
  const [countryCode, setCountryCode] = useState("BD");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    variant: "success" | "error";
    message: string;
  } | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await requestCustomerWebsiteSupport({
        domain: domain.trim().toLowerCase(),
        ...(url.trim().length > 0 ? { url: url.trim() } : {}),
        categoryKey,
        countryCode: countryCode.trim().toUpperCase(),
        reason: reason.trim(),
      });
      setDomain("");
      setUrl("");
      setReason("");
      setNotice({
        variant: "success",
        message:
          "Website request submitted for review. A request does not enable automation; ownership, HTTPS, Terms of Service and explicit hostname approval are still required.",
      });
    } catch (error) {
      setNotice({
        variant: "error",
        message:
          error instanceof Error ? error.message : "We could not submit the website request.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <PortalPageContainer
      eyebrow="Customer account"
      title="Support"
      description="Where to get help with your profile, documents, or an application."
    >
      <div className="grid gap-5 md:grid-cols-2">
        <PortalCard
          title="Contact your service provider"
          description="FormPilot AI supports authorized businesses that prepare applications for you."
        >
          <p className="text-sm leading-6 text-slate-600">
            Contact the business or consultant handling your application. They can review your
            profile, request documents, and explain the status of a specific application.
          </p>
          <p className="mt-3 text-xs leading-5 text-slate-600">
            Include the email address on your account and the application you are asking about. Do
            not send passwords, one-time codes, or full document contents in a support message.
          </p>
        </PortalCard>

        <PortalCard title="Account and document help" description="Common self-service areas.">
          <ul className="space-y-3 text-sm text-slate-700">
            <li>
              <Link
                href="/portal/profile"
                className="font-semibold text-blue-700 underline-offset-4 hover:underline"
              >
                Review your profile
              </Link>{" "}
              for missing or outdated contact details.
            </li>
            <li>
              <Link
                href="/portal/documents"
                className="font-semibold text-blue-700 underline-offset-4 hover:underline"
              >
                Review your documents
              </Link>{" "}
              to see the metadata currently associated with your account.
            </li>
            <li>
              <Link
                href="/portal/access"
                className="font-semibold text-blue-700 underline-offset-4 hover:underline"
              >
                Review access and consent
              </Link>{" "}
              to see which businesses have been granted access.
            </li>
            <li>
              <Link
                href="/portal/settings"
                className="font-semibold text-blue-700 underline-offset-4 hover:underline"
              >
                Account settings
              </Link>{" "}
              for email and password changes.
            </li>
          </ul>
        </PortalCard>
      </div>

      <PortalCard
        title="Request support for a website"
        description="Ask us to review a legitimate form-filling website for the Global Website Registry."
      >
        {configured && !authenticated ? (
          <Alert variant="info" title="Sign in required">
            Sign in to your customer account to request support for an additional website.
          </Alert>
        ) : null}
        {!configured ? (
          <Alert variant="info" title="Preview only">
            Supabase authentication is not configured in this environment, so website requests are
            disabled.
          </Alert>
        ) : null}
        {notice === null ? null : (
          <Alert variant={notice.variant} title="Website request">
            {notice.message}
          </Alert>
        )}
        {canSubmit ? (
          <form className="mt-4 space-y-4" onSubmit={(event) => void handleSubmit(event)}>
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                label="Website domain"
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
                placeholder="example.gov.bd"
                required
              />
              <TextField
                label="Application page URL (HTTPS)"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://example.gov.bd/apply"
              />
              <SelectField
                label="Category"
                value={categoryKey}
                onChange={(event) => setCategoryKey(event.target.value)}
                options={WEBSITE_REGISTRY_DEFAULT_CATEGORIES.map((category) => ({
                  value: category.key,
                  label: category.name,
                }))}
              />
              <TextField
                label="Country code"
                value={countryCode}
                onChange={(event) => setCountryCode(event.target.value.toUpperCase())}
                placeholder="BD"
                maxLength={2}
              />
            </div>
            <TextField
              label="Why should this website be supported?"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
            />
            <p className="text-xs leading-5 text-slate-600">
              Requests are reviewed by an administrator. Automation stays denied until ownership,
              HTTPS, applicable Terms of Service, and each exact hostname are verified and approved.
              CAPTCHA, OTP, access controls, payment and legally significant declarations always
              require a human.
            </p>
            <Button type="submit" variant="portal" loading={busy} disabled={busy}>
              Submit website request
            </Button>
          </form>
        ) : null}
      </PortalCard>

      <PortalCard
        title="Current support limitations"
        description="What is not available yet, stated honestly."
      >
        <ul className="grid gap-3 text-sm leading-6 text-slate-600 sm:grid-cols-2">
          <li>No in-app support ticket or live-chat backend is connected.</li>
          <li>No automated identity or document verification is performed.</li>
          <li>No external application is submitted without explicit customer approval.</li>
          <li>Contact details for your service provider are not stored in this portal.</li>
        </ul>
      </PortalCard>
    </PortalPageContainer>
  );
}
