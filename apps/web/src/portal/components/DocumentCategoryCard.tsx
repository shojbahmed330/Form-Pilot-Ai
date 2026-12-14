import type { DocumentCategory } from "../documents";
import { PortalIcon } from "./PortalIcon";

type DocumentCategoryCardProps = {
  category: DocumentCategory;
};

export function DocumentCategoryCard({ category }: DocumentCategoryCardProps) {
  return (
    <article className="flex h-full flex-col rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-22px_rgba(15,23,42,0.3)]">
      <div className="flex items-start justify-between gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-100">
          <PortalIcon name={category.icon} className="h-5 w-5" />
        </span>
        <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
          Guidance
        </span>
      </div>

      <h3 className="mt-4 text-sm font-semibold text-slate-900">{category.title}</h3>
      <p className="mt-1 text-xs leading-5 text-slate-500">{category.description}</p>

      <ul className="mt-4 space-y-1.5">
        {category.examples.map((example) => (
          <li key={example} className="flex items-start gap-2 text-xs text-slate-500">
            <span
              aria-hidden="true"
              className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-300"
            />
            {example}
          </li>
        ))}
      </ul>

      <p className="mt-auto pt-4 text-[11px] leading-5 text-slate-600">
        Category metadata is not stored in the current document index.
      </p>
    </article>
  );
}
