import { Link } from "../components/Link";
import { PortalCard } from "../components/PortalCard";
import { PortalPageContainer } from "../components/PortalPageContainer";

export function SupportPage() {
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
