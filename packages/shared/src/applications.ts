export const APPLICATION_STATUSES = [
  "draft",
  "in_preparation",
  "awaiting_internal_review",
  "changes_requested",
  "awaiting_customer_approval",
  "approved",
  "submitted",
  "rejected",
  "cancelled",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export function isApplicationStatus(value: unknown): value is ApplicationStatus {
  return typeof value === "string" && (APPLICATION_STATUSES as readonly string[]).includes(value);
}

export const APPLICATION_HISTORY_ACTOR_TYPES = ["customer", "staff", "system", "worker"] as const;
export type ApplicationHistoryActorType = (typeof APPLICATION_HISTORY_ACTOR_TYPES)[number];
