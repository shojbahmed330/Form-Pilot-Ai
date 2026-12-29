import { SparkleIcon, StarterIcon } from "./chat-icons";
import { WELCOME_CARDS, greetingFor } from "./chat-utils";

export function ChatWelcome({
  userName,
  onChoosePrompt,
}: {
  userName: string;
  onChoosePrompt: (value: string) => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center py-6 sm:py-10">
      <div className="mb-6 flex flex-col items-center text-center sm:mb-8">
        <div className="relative mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-lg shadow-blue-900/20">
          <SparkleIcon className="h-7 w-7" />
          <span
            aria-hidden="true"
            className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#f8fafc] bg-emerald-500"
          />
        </div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-blue-700">
          FormPilot AI
        </p>
        <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-950 sm:text-[28px]">
          {greetingFor(userName)}
        </h2>
        <p className="mt-2 max-w-md text-sm leading-6 text-slate-500">
          Connect a customer by email or phone, verify their OTP, and run an application — just type
          below or pick a shortcut.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {WELCOME_CARDS.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => onChoosePrompt(card.value)}
            className="group flex items-start gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_30px_-22px_rgba(15,23,42,0.35)] transition duration-150 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-[0_1px_2px_rgba(15,23,42,0.04),0_16px_36px_-20px_rgba(37,99,235,0.35)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 motion-reduce:transform-none motion-reduce:transition-none"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-50 to-teal-50 text-blue-700 ring-1 ring-blue-100 transition group-hover:from-blue-600 group-hover:to-teal-600 group-hover:text-white group-hover:ring-blue-500">
              <StarterIcon name={card.icon} className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-900">{card.title}</span>
              <span className="mt-0.5 block text-xs leading-5 text-slate-500">{card.hint}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
