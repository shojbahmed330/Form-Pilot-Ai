import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { appEnv } from "../config/env";

const canCreateClient = Boolean(appEnv.supabaseUrl && appEnv.supabaseAnonKey);

export const supabase: SupabaseClient | null = canCreateClient
  ? createClient(appEnv.supabaseUrl as string, appEnv.supabaseAnonKey as string, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export const isSupabaseConfigured = supabase !== null;
