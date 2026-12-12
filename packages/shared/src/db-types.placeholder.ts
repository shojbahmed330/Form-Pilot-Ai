/**
 * Placeholder for Supabase-generated database types.
 *
 * No schema exists in Gate 1. Do not treat this as a database contract.
 */
export type Database = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
  };
};

export const DATABASE_TYPES_STATUS = "placeholder" as const;
