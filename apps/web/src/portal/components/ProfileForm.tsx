import type { FormEvent, KeyboardEvent, RefObject } from "react";
import {
  profileFieldsByGroup,
  type ProfileDraft,
  type ProfileErrors,
  type ProfileFieldConfig,
  type ProfileFieldGroup,
  type ProfileFieldKey,
} from "../profile";
import { Alert } from "./Alert";
import { Button } from "./Button";
import { PortalIcon } from "./PortalIcon";
import { SelectField } from "./SelectField";
import { TextField } from "./TextField";

type ProfileFormProps = {
  value: ProfileDraft;
  errors: ProfileErrors;
  onChange: (field: ProfileFieldKey, value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  errorSummaryRef: RefObject<HTMLDivElement | null>;
};

const GROUPS: readonly { id: ProfileFieldGroup; legend: string; description: string }[] = [
  {
    id: "personal",
    legend: "Personal information",
    description: "Core identity details used to prepare your applications.",
  },
  {
    id: "contact",
    legend: "Contact information",
    description: "Keep these details current so authorized staff can reach you.",
  },
  {
    id: "additional",
    legend: "Additional information",
    description: "Optional context that can make applications easier to prepare.",
  },
];

export function ProfileForm({
  value,
  errors,
  onChange,
  onSubmit,
  onCancel,
  errorSummaryRef,
}: ProfileFormProps) {
  const messages = [...new Set(Object.values(errors).filter((message) => message !== undefined))];

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };

  const renderField = (field: ProfileFieldConfig) => {
    const label = field.required ? `${field.label} *` : field.label;

    if (field.options !== undefined) {
      return (
        <SelectField
          key={field.key}
          id={`profile-${field.key}`}
          label={label}
          name={field.key}
          value={value[field.key]}
          options={field.options}
          error={errors[field.key]}
          hint={field.hint}
          onChange={(event) => onChange(field.key, event.target.value)}
        />
      );
    }

    return (
      <TextField
        key={field.key}
        id={`profile-${field.key}`}
        label={label}
        name={field.key}
        type={field.type ?? "text"}
        value={value[field.key]}
        autoComplete={field.autoComplete}
        maxLength={field.maxLength}
        required={field.required}
        error={errors[field.key]}
        hint={field.hint}
        tone="blue"
        onChange={(event) => onChange(field.key, event.target.value)}
      />
    );
  };

  return (
    <form
      className="space-y-6"
      aria-label="Profile details"
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
      noValidate
    >
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-slate-950">Profile details</h2>
        <p className="mt-1 text-sm leading-6 text-slate-500">
          Fields marked with an asterisk are required to save this preview. Everything else can be
          completed later.
        </p>
      </div>

      <Alert variant="info" title="Preview editing">
        Changes are kept only while this preview is open. They are not saved to an account or sent
        to a server.
      </Alert>

      {messages.length > 0 ? (
        <div
          ref={errorSummaryRef}
          tabIndex={-1}
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 outline-none focus-visible:!outline-none focus-visible:ring-4 focus-visible:ring-rose-100"
        >
          <p className="font-semibold">Please review the highlighted fields.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {GROUPS.map((group) => (
        <fieldset key={group.id} className="border-t border-slate-200 pt-5">
          <legend className="text-sm font-semibold text-slate-900">{group.legend}</legend>
          <p className="mt-1 text-xs leading-5 text-slate-500">{group.description}</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {profileFieldsByGroup(group.id).map((field) => renderField(field))}
          </div>
        </fieldset>
      ))}

      <div className="flex flex-col gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-xs text-slate-400">
          <PortalIcon name="lock" className="h-3.5 w-3.5" />
          Cancel or Escape discards unsaved changes.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" variant="secondary" onClick={onCancel} className="w-full sm:w-auto">
            Cancel
          </Button>
          <Button type="submit" variant="portal" className="w-full sm:w-auto">
            Save changes
          </Button>
        </div>
      </div>
    </form>
  );
}
