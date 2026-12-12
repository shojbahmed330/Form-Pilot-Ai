import type { FastifyServerOptions } from "fastify";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app";
import { createLoggerOptions } from "./logger";

describe("API logger options", () => {
  it("configures Pino redaction", () => {
    const options = createLoggerOptions("debug") as {
      level: string;
      redact: { censor: string; paths: string[] };
    };

    expect(options.level).toBe("debug");
    expect(options.redact.censor).toBe("[REDACTED]");
    expect(options.redact.paths).toContain("req.headers.authorization");
    expect(options.redact.paths).toContain("req.headers.cookie");
  });

  it("redacts sensitive values from log output", async () => {
    const chunks: string[] = [];
    const logger = {
      ...(createLoggerOptions("info") as object),
      stream: {
        write: (line: string) => {
          chunks.push(line);
        },
      },
    } as NonNullable<FastifyServerOptions["logger"]>;

    const app = buildApp({ logger });
    app.log.info(
      {
        authorization: "Bearer super-secret",
        token: "secret-token",
        serviceRoleKey: "service-role-secret",
      },
      "redaction test",
    );
    await app.close();

    const output = chunks.join("");
    expect(output).not.toContain("super-secret");
    expect(output).not.toContain("secret-token");
    expect(output).not.toContain("service-role-secret");
    expect(output).toContain("[REDACTED]");
  });

  it("redacts arrays, deep nesting, and error objects", async () => {
    const chunks: string[] = [];
    const logger = {
      ...(createLoggerOptions("info") as object),
      stream: {
        write: (line: string) => {
          chunks.push(line);
        },
      },
    } as NonNullable<FastifyServerOptions["logger"]>;

    const app = buildApp({ logger });
    app.log.info(
      {
        items: [{ token: "array-secret" }],
        deep: { a: { token: "deep-secret" } },
        err: new Error("err-secret"),
      },
      "redaction depth test",
    );
    await app.close();

    const output = chunks.join("");
    expect(output).not.toContain("array-secret");
    expect(output).not.toContain("deep-secret");
    expect(output).not.toContain("err-secret");
    expect(output).toContain("[REDACTED]");
  });

  it("preserves request metadata while redacting headers", async () => {
    const chunks: string[] = [];
    const logger = {
      ...(createLoggerOptions("info") as object),
      stream: {
        write: (line: string) => {
          chunks.push(line);
        },
      },
    } as NonNullable<FastifyServerOptions["logger"]>;

    const app = buildApp({ logger });
    await app.inject({
      method: "GET",
      url: "/health",
      headers: { authorization: "Bearer header-secret" },
    });
    await app.close();

    const output = chunks.join("");
    expect(output).toContain('"method":"GET"');
    expect(output).toContain('"url":"/health"');
    expect(output).not.toContain("header-secret");
  });
});
