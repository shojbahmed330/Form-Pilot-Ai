import { describe, expect, it } from "vitest";
import { apiEnvSchema, workerEnvSchema } from "./server";

describe("server environment schemas", () => {
  it("validates the API schema", () => {
    expect(
      apiEnvSchema.parse({
        NODE_ENV: "test",
        PORT: "3000",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_ANON_KEY: "anon-placeholder",
        SUPABASE_SERVICE_ROLE_KEY: "service-placeholder",
      }).PORT,
    ).toBe(3000);
  });

  it("validates the worker schema", () => {
    expect(
      workerEnvSchema.parse({
        NODE_ENV: "test",
        WORKER_ID: "worker-test-1",
        QUEUE_DATABASE_URL: "https://example.test/queue",
        JOB_TOKEN_PUBLIC_KEY: "public-key-placeholder",
      }),
    ).toMatchObject({
      JOB_TOKEN_ISSUER: "formpilot-api",
      JOB_TOKEN_AUDIENCE: "formpilot-worker",
    });
  });
});
