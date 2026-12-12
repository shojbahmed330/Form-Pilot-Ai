import { z } from "zod";

export const apiEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    SUPABASE_URL: z.string().url(),
    SUPABASE_ANON_KEY: z.string().min(1),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
    AI_PROVIDER_API_KEY: z.string().min(1).optional(),
  })
  .strict();

export type ApiEnvironment = z.infer<typeof apiEnvSchema>;

export const workerEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    WORKER_ID: z.string().min(1),
    QUEUE_DATABASE_URL: z.string().url(),
    JOB_TOKEN_PUBLIC_KEY: z.string().min(1),
    JOB_TOKEN_ISSUER: z.string().min(1).default("formpilot-api"),
    JOB_TOKEN_AUDIENCE: z.string().min(1).default("formpilot-worker"),
  })
  .strict();

export type WorkerEnvironment = z.infer<typeof workerEnvSchema>;
