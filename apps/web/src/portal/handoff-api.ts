import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { PortalDataError } from "./api";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CustomerHandoffView = {
  handoffId: string;
  handoffType: string;
  mode: string;
  status: string;
  reason: string;
  instructions: string | null;
  expiresAt: string;
  completedAt: string | null;
};

function requireClient(): SupabaseClient {
  if (supabase === null) {
    throw new PortalDataError("Supabase is not configured for this environment.");
  }

  return supabase;
}

export function isValidHandoffId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export async function loadCustomerHandoff(handoffId: string): Promise<CustomerHandoffView> {
  if (!isValidHandoffId(handoffId)) {
    throw new PortalDataError("This handoff link is not valid.");
  }

  const client = requireClient();
  const { data, error } = await client.rpc("customer_human_handoff_view", {
    p_handoff_id: handoffId,
  });

  if (error !== null) {
    throw new PortalDataError("We could not load this handoff request. Please try again.");
  }

  const record = data as Record<string, unknown> | null;

  if (record === null || record.ok !== true) {
    const reason = typeof record?.reason === "string" ? record.reason : "invalid";

    if (reason === "unauthenticated") {
      throw new PortalDataError("Please sign in with your customer account to continue.");
    }
    if (reason === "deletion_pending") {
      throw new PortalDataError("Your account is being deleted, so handoff requests are blocked.");
    }

    throw new PortalDataError("This handoff request is not available for your account.");
  }

  return {
    handoffId: String(record.handoff_id),
    handoffType: String(record.handoff_type),
    mode: String(record.mode),
    status: String(record.status),
    reason: String(record.reason),
    instructions: typeof record.instructions === "string" ? record.instructions : null,
    expiresAt: String(record.expires_at),
    completedAt: record.completed_at === null ? null : String(record.completed_at),
  };
}
