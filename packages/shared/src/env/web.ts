import { z } from "zod";

const FORBIDDEN_CLIENT_KEY_PATTERNS = [/SERVICE_ROLE/i, /SECRET/i, /PRIVATE_KEY/i, /API_KEY/i];

export function assertBrowserSafeEnv(env: Record<string, unknown>): void {
  const unsafeKeys = Object.keys(env).filter(
    (key) =>
      key.startsWith("VITE_") && FORBIDDEN_CLIENT_KEY_PATTERNS.some((pattern) => pattern.test(key)),
  );

  if (unsafeKeys.length > 0) {
    throw new Error(
      `Refusing to expose server-only variables to the browser bundle: ${unsafeKeys.join(", ")}`,
    );
  }
}

const optionalNonEmpty = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim().length === 0 ? undefined : value),
    schema.optional(),
  );

export const webEnvSchema = z
  .object({
    VITE_APP_NAME: z.string().trim().min(1).default("FormPilot AI"),
    VITE_APP_ENV: z.enum(["development", "test", "production"]).default("development"),
    VITE_SUPABASE_URL: optionalNonEmpty(z.string().trim().url()),
    VITE_SUPABASE_ANON_KEY: optionalNonEmpty(z.string().trim().min(20)),
    VITE_API_BASE_URL: optionalNonEmpty(z.string().trim().url()),
  })
  .strict()
  .superRefine((value, context) => {
    const hasUrl = value.VITE_SUPABASE_URL !== undefined;
    const hasKey = value.VITE_SUPABASE_ANON_KEY !== undefined;

    if (hasUrl !== hasKey) {
      context.addIssue({
        code: "custom",
        message: "VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be configured together.",
      });
    }
  });

export type WebEnvironment = {
  appName: string;
  appEnv: z.infer<typeof webEnvSchema>["VITE_APP_ENV"];
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  apiBaseUrl?: string;
};

export function parseWebEnv(env: Record<string, unknown>): WebEnvironment {
  assertBrowserSafeEnv(env);
  const browserEnv = Object.fromEntries(
    Object.entries(env).filter(([key]) => key.startsWith("VITE_")),
  );
  const parsed = webEnvSchema.parse(browserEnv);

  return {
    appName: parsed.VITE_APP_NAME,
    appEnv: parsed.VITE_APP_ENV,
    ...(parsed.VITE_SUPABASE_URL === undefined ? {} : { supabaseUrl: parsed.VITE_SUPABASE_URL }),
    ...(parsed.VITE_SUPABASE_ANON_KEY === undefined
      ? {}
      : { supabaseAnonKey: parsed.VITE_SUPABASE_ANON_KEY }),
    ...(parsed.VITE_API_BASE_URL === undefined ? {} : { apiBaseUrl: parsed.VITE_API_BASE_URL }),
  };
}
