import { EmptyState } from "../components/EmptyState";
import { Link } from "../components/Link";
import { PortalCard } from "../components/PortalCard";
import { PortalIcon, type PortalIconName } from "../components/PortalIcon";
import { PortalPageContainer } from "../components/PortalPageContainer";

type ComingSoonPageProps = {
  title: string;
  description: string;
  icon: PortalIconName;
};

export function ComingSoonPage({ title, description, icon }: ComingSoonPageProps) {
  return (
    <PortalPageContainer
      eyebrow="Portal area"
      title={title}
      description={description}
      actions={
        <span className="inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700">
          <PortalIcon name="sparkles" className="h-3.5 w-3.5" />
          Coming soon
        </span>
      }
    >
      <PortalCard>
        <EmptyState
          icon={icon}
          title={`${title} is part of the portal shell`}
          description="This destination is intentionally a visual placeholder. Business functionality will be added in a later Phase 3 task, without inventing customer data here."
          action={
            <Link
              href="/portal"
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-800"
            >
              Return to overview
              <PortalIcon name="arrowRight" className="h-4 w-4" />
            </Link>
          }
        />
      </PortalCard>

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { label: "UI route", value: "Ready" },
          { label: "Live data", value: "Not connected" },
          { label: "Next step", value: "Phase 3 task" },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm"
          >
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
              {item.label}
            </p>
            <p className="mt-2 text-sm font-semibold text-slate-800">{item.value}</p>
          </div>
        ))}
      </div>
    </PortalPageContainer>
  );
}
