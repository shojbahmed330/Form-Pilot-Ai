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

export const webEnvSchema = z
  .object({
    VITE_APP_NAME: z.string().trim().min(1).default("FormPilot AI"),
    VITE_APP_ENV: z.enum(["development", "test", "production"]).default("development"),
  })
  .strict();

export type WebEnvironment = {
  appName: string;
  appEnv: z.infer<typeof webEnvSchema>["VITE_APP_ENV"];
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
  };
}
