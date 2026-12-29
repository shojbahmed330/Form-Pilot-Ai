import { useState } from "react";
import { encode as encodeQr } from "uqr";
import { navigate } from "../../lib/navigate";
import {
  AlertTriangleIcon,
  CheckIcon,
  ClockIcon,
  FileEditIcon,
  RefreshIcon,
  ShieldLockIcon,
  WifiOffIcon,
} from "./chat-icons";
import {
  JOB_STEPS,
  formatTime,
  initials,
  jobStepIndex,
  statusMeta,
  useCountdown,
  type StaffChatChallenge,
  type StaffChatJob,
  type StaffChatSession,
  type StatusTone,
} from "./chat-utils";

const TONE_PILL: Record<StatusTone, string> = {
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
  blue: "border-blue-200 bg-blue-50 text-blue-800",
  amber: "border-amber-200 bg-amber-50 text-amber-900",
  rose: "border-rose-200 bg-rose-50 text-rose-800",
  slate: "border-slate-200 bg-slate-100 text-slate-700",
};

const TONE_DOT: Record<StatusTone, string> = {
  emerald: "bg-emerald-500",
  blue: "bg-blue-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  slate: "bg-slate-400",
};

const SECONDARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-sm transition hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-50";

const PRIMARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 disabled:cursor-not-allowed disabled:opacity-50";

const DARK_BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white shadow-sm transition hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-50";

export function ChatUploadQr({ value, expired = false }: { value: string; expired?: boolean }) {
  let qr: ReturnType<typeof encodeQr>;
  try {
    qr = encodeQr(value, { ecc: "M", border: 2 });
  } catch {
    return null;
  }
  const segments: string[] = [];
  for (let y = 0; y < qr.data.length; y += 1) {
    const row = qr.data[y]!;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x]) segments.push(`M${x} ${y}h1v1h-1z`);
    }
  }
  return (
    <div className="relative shrink-0">
      <svg
        role="img"
        aria-label="Document upload QR code"
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        className={`h-32 w-32 rounded-2xl border border-amber-200/80 bg-white p-2 shadow-sm transition ${
          expired ? "opacity-40 grayscale" : ""
        }`}
        shapeRendering="crispEdges"
      >
        <rect width={qr.size} height={qr.size} fill="#ffffff" />
        <path d={segments.join("")} fill="#0f172a" />
      </svg>
      {expired ? (
        <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold uppercase tracking-wider text-rose-700">
          Expired
        </span>
      ) : null}
    </div>
  );
}

export function CountdownLabel({
  expiresAt,
  expiredLabel = "expired",
}: {
  expiresAt: string;
  expiredLabel?: string;
}) {
  const countdown = useCountdown(expiresAt);
  return (
    <span
      className={
        countdown.expired
          ? "font-semibold text-rose-700"
          : "font-semibold tabular-nums text-slate-800"
      }
    >
      {countdown.expired ? expiredLabel : `${countdown.label} left`}
    </span>
  );
}

export function SessionBanner({
  session,
  busy,
  onSend,
}: {
  session: StaffChatSession;
  busy: boolean;
  onSend: (text: string) => void;
}) {
  const countdown = useCountdown(session.expiresAt);
  const contact = [session.email, session.phone].filter(Boolean).join(" · ") || session.customerId;
  const minutes = Math.max(1, Math.round(session.expiresInSeconds / 60));
  return (
    <div className="chat-card-in mb-3 rounded-2xl border border-emerald-200/80 bg-gradient-to-r from-emerald-50 via-teal-50 to-white px-4 py-3 shadow-[0_16px_36px_-30px_rgba(5,150,105,0.9)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-sm font-bold text-white shadow-sm">
            {initials(session.displayName)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-emerald-950">
              Connected: {session.displayName}
            </p>
            <p className="mt-0.5 truncate text-xs text-emerald-800/80">{contact}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white/80 px-3 py-1 text-[11px] font-medium text-emerald-800">
            <ClockIcon className="h-3.5 w-3.5" />
            {minutes} min access · expires {formatTime(session.expiresAt)}
          </span>
          <span
            className={`rounded-full border px-3 py-1 text-[11px] font-semibold tabular-nums ${
              countdown.expired
                ? "border-rose-300 bg-rose-50 text-rose-700"
                : "border-emerald-300 bg-white text-emerald-800"
            }`}
          >
            {countdown.expired ? "Session expired" : `${countdown.label} left`}
          </span>
          {countdown.expired && (session.email !== null || session.phone !== null) ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onSend(`connect customer ${session.email ?? session.phone ?? ""}`.trim())
              }
              className={SECONDARY_BUTTON}
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              Reconnect
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => onSend("disconnect")}
            className={SECONDARY_BUTTON}
          >
            <WifiOffIcon className="h-3.5 w-3.5" />
            Disconnect
          </button>
        </div>
      </div>
    </div>
  );
}

export function OtpBanner({
  challenge,
  busy,
  onSend,
}: {
  challenge: StaffChatChallenge | null;
  busy: boolean;
  onSend: (text: string) => void;
}) {
  const countdown = useCountdown(challenge?.expiresAt);
  return (
    <div className="chat-card-in mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200/80 bg-gradient-to-r from-blue-50 via-sky-50 to-white px-4 py-3 shadow-[0_16px_36px_-30px_rgba(37,99,235,0.9)]">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-600/20">
          <ShieldLockIcon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-blue-950">
            OTP pending — ask the customer for the 6-digit code and send it here.
          </p>
          {challenge === null ? null : (
            <p className="mt-0.5 text-xs text-blue-800/80">
              {challenge.channel === "email" ? "Email" : "SMS"} · {challenge.maskedDestination} ·{" "}
              {countdown.expired ? (
                <span className="font-semibold text-rose-700">OTP expired</span>
              ) : (
                <span className="font-semibold tabular-nums">{countdown.label} left</span>
              )}
            </p>
          )}
        </div>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={() => onSend("cancel otp")}
        className={SECONDARY_BUTTON}
      >
        Cancel OTP
      </button>
    </div>
  );
}

export function OtpCard({ challenge }: { challenge: StaffChatChallenge }) {
  const slots = [0, 1, 2, 3, 4, 5];
  return (
    <div className="chat-card-in mt-3 rounded-2xl border border-blue-200/80 bg-gradient-to-br from-blue-50 via-sky-50 to-white p-3.5">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600/10 text-blue-700">
          <ShieldLockIcon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-blue-950">Verification code sent</p>
          <p className="mt-0.5 text-xs leading-5 text-blue-900/80">
            OTP sent via {challenge.channel} to{" "}
            <strong className="font-semibold">{challenge.maskedDestination}</strong>. Expires{" "}
            {formatTime(challenge.expiresAt)}.
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div className="flex gap-1.5" aria-hidden="true">
          {slots.map((slot) => (
            <span
              key={slot}
              className="flex h-8 w-7 items-center justify-center rounded-lg border border-blue-200 bg-white text-sm font-semibold text-blue-300 shadow-sm"
            >
              •
            </span>
          ))}
        </div>
        <span className="text-[11px] leading-5 text-blue-800/80">
          Ask the customer for the 6-digit code and send it here.
        </span>
      </div>
    </div>
  );
}

export function SessionCard({ session }: { session: StaffChatSession }) {
  const minutes = Math.max(1, Math.round(session.expiresInSeconds / 60));
  const contact = [session.email, session.phone].filter(Boolean).join(" · ");
  return (
    <div className="chat-card-in mt-3 flex items-start gap-3 rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-emerald-50 via-teal-50 to-white p-3.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-xs font-bold text-white shadow-sm">
        {initials(session.displayName)}
      </span>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-emerald-950">
          Customer connected · {minutes} min access
        </p>
        <p className="mt-0.5 text-xs leading-5 text-emerald-900/80">
          Customer connected for {minutes} minutes. You can now ask me to apply for them.
        </p>
        {contact.length === 0 ? null : (
          <p className="mt-1 truncate text-[11px] text-emerald-800/80">{contact}</p>
        )}
      </div>
    </div>
  );
}

export function JobTimeline({ status }: { status: string }) {
  const active = jobStepIndex(status);
  return (
    <ol className="flex items-start gap-1" aria-label="Job progress">
      {JOB_STEPS.map((step, index) => {
        const state = index < active ? "done" : index === active ? "active" : "todo";
        return (
          <li
            key={step}
            className="flex min-w-0 flex-1 items-start gap-1"
            aria-current={state === "active" ? "step" : undefined}
          >
            <div className="flex min-w-0 flex-col items-center gap-1">
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold ring-2 ${
                  state === "done"
                    ? "bg-emerald-500 text-white ring-emerald-100"
                    : state === "active"
                      ? "bg-blue-600 text-white ring-blue-100"
                      : "bg-white text-slate-400 ring-slate-200"
                }`}
              >
                {state === "done" ? <CheckIcon className="h-3.5 w-3.5" /> : index + 1}
              </span>
              <span
                className={`max-w-full truncate text-[9px] font-medium sm:text-[10px] ${
                  state === "active"
                    ? "text-blue-900"
                    : state === "done"
                      ? "text-emerald-700"
                      : "text-slate-400"
                }`}
              >
                {step}
              </span>
            </div>
            {index < JOB_STEPS.length - 1 ? (
              <span
                aria-hidden="true"
                className={`mt-3 h-px flex-1 rounded ${
                  index < active ? "bg-emerald-400" : "bg-slate-200"
                }`}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function DocumentRequestCard({
  request,
}: {
  request: NonNullable<StaffChatJob["documentRequest"]>;
}) {
  const countdown = useCountdown(request.expiresAt);
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50 via-amber-50/60 to-orange-50/40 p-3 sm:flex-row sm:items-start">
      <ChatUploadQr value={request.url} expired={countdown.expired} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-950">
          <AlertTriangleIcon className="h-3.5 w-3.5 text-amber-600" />
          Missing document — customer upload
        </p>
        <p className="text-[11px] leading-5 text-amber-900/90">
          {countdown.expired ? (
            <span className="font-semibold text-rose-700">
              This upload link expired. Type status to generate a new one.
            </span>
          ) : (
            <>
              Ask the customer to scan this QR or open the link.{" "}
              <CountdownLabel expiresAt={request.expiresAt} /> · expires{" "}
              {formatTime(request.expiresAt)}. Type <span className="font-semibold">status</span>{" "}
              after they upload.
            </>
          )}
        </p>
        <a
          href={request.url}
          target="_blank"
          rel="noreferrer"
          className="block break-all text-[11px] font-medium text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-800"
        >
          {request.url}
        </a>
      </div>
    </div>
  );
}

export function JobCard({
  job,
  busy,
  onSend,
}: {
  job: StaffChatJob;
  busy: boolean;
  onSend: (text: string) => void;
}) {
  const [confirmApprove, setConfirmApprove] = useState(false);
  const meta = statusMeta(job.status);
  return (
    <div className="chat-card-in mt-3 space-y-3 rounded-2xl border border-slate-200/80 bg-gradient-to-br from-slate-50 via-white to-blue-50/40 p-4 text-xs leading-5 text-slate-700 shadow-[0_14px_34px_-28px_rgba(15,23,42,0.7)]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-sm">
            <FileEditIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">{job.title}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">{meta.label}</p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${TONE_PILL[meta.tone]}`}
        >
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${TONE_DOT[meta.tone]}`} />
          {job.status}
        </span>
      </div>

      <JobTimeline status={job.status} />

      <p className="break-words rounded-xl bg-white/70 px-3 py-2 text-[11.5px] leading-5 text-slate-600 ring-1 ring-slate-200/70">
        {job.instruction}
      </p>

      {job.documentRequest === undefined ? null : (
        <DocumentRequestCard request={job.documentRequest} />
      )}

      {confirmApprove ? (
        <div className="rounded-2xl border border-emerald-300/80 bg-emerald-50/80 p-3 text-[11px] leading-5 text-emerald-950">
          <p className="flex items-center gap-1.5 font-semibold">
            <AlertTriangleIcon className="h-3.5 w-3.5 text-emerald-700" />
            Confirm submission?
          </p>
          <p className="mt-1">
            This records customer approval (operator-attested) and submits the application. This
            action cannot be undone from chat.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmApprove(false);
                onSend("approve");
              }}
              className={PRIMARY_BUTTON}
            >
              Confirm Approve &amp; Submit
            </button>
            <button
              type="button"
              onClick={() => setConfirmApprove(false)}
              className={SECONDARY_BUTTON}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {job.canAdvance === true ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSend("advance")}
              className={SECONDARY_BUTTON}
            >
              Advance job
            </button>
          ) : null}
          {job.canApprove === true ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmApprove(true)}
              className={PRIMARY_BUTTON}
            >
              Approve &amp; Submit
            </button>
          ) : null}
          <button type="button" onClick={() => navigate("/app/autopilot")} className={DARK_BUTTON}>
            Open Autopilot
          </button>
        </div>
      )}
    </div>
  );
}
