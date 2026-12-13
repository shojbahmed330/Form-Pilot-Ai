import { describe, expect, it } from "vitest";
import { MAX_DEPTH_VALUE, MAX_OUTPUT_VALUE, createSafeLogger } from "./logger";

function createSink(): { lines: string[]; sink: { write: (line: string) => void } } {
  const lines: string[] = [];
  return {
    lines,
    sink: {
      write: (line: string) => {
        lines.push(line);
      },
    },
  };
}

describe("safe worker logger", () => {
  it("writes structured JSON and filters by level", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink });

    logger.debug("worker.debug", { value: 1 });
    logger.info("worker.started", { workerId: "worker-1" });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      level: "info",
      service: "worker-ai",
      event: "worker.started",
      workerId: "worker-1",
    });
  });

  it("redacts nested, array, and error values", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "debug", sink });

    logger.info("worker.probe", {
      authorization: "Bearer top-secret",
      nested: { token: "nested-secret" },
      items: [{ password: "array-secret" }],
      err: new Error("error-secret"),
      nestedError: { value: new Error("nested-error-secret") },
      safe: "visible",
    });

    const output = lines.join("");
    expect(output).not.toContain("top-secret");
    expect(output).not.toContain("nested-secret");
    expect(output).not.toContain("array-secret");
    expect(output).not.toContain("error-secret");
    expect(output).not.toContain("nested-error-secret");
    expect(output).toContain("[REDACTED]");
    expect(output).toContain("visible");
  });

  it("handles circular values without throwing", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink });
    const circular: Record<string, unknown> = { name: "circular" };
    circular.self = circular;
    const array: unknown[] = [];
    array.push(array);

    expect(() => logger.info("worker.circular", { circular, array })).not.toThrow();
    expect(lines.join("")).toContain("[Circular]");
  });

  it("keeps log metadata authoritative and preserves job correlation fields", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink });

    logger.info("worker.job", {
      level: "debug",
      service: "spoofed",
      event: "spoofed",
      jobId: "job-1",
      attempt: 2,
    });

    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      level: "info",
      service: "worker-ai",
      event: "worker.job",
      jobId: "job-1",
      attempt: 2,
    });
  });

  it("redacts sensitive keys case-insensitively and with separators", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink });

    logger.info("worker.secrets", {
      Authorization: "Bearer capital-secret",
      API_KEY: "api-key-secret",
      "Refresh-Token": "refresh-secret",
      client_secret: "client-secret",
      id_token: "id-token-secret",
      session: "session-secret",
      sessionId: "session-id-secret",
      name: "Jane Doe",
      customerName: "John Doe",
    });

    const output = lines.join("");
    expect(output).not.toContain("capital-secret");
    expect(output).not.toContain("api-key-secret");
    expect(output).not.toContain("refresh-secret");
    expect(output).not.toContain("client-secret");
    expect(output).not.toContain("id-token-secret");
    expect(output).not.toContain("session-secret");
    expect(output).not.toContain("session-id-secret");
    expect(output).not.toContain("Jane Doe");
    expect(output).not.toContain("John Doe");
    expect(output).toContain("[REDACTED]");
  });

  it("redacts PEM, OpenSSH, and credential-bearing connection strings", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink });
    const pem =
      "-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\\n-----END PRIVATE KEY-----";
    const openssh =
      "-----BEGIN OPENSSH PRIVATE KEY-----\\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU\\n-----END OPENSSH PRIVATE KEY-----";
    const connection = "postgres://user:password@example.test:5432/database";

    logger.info("worker.private-material", {
      note: pem,
      ssh: openssh,
      database: connection,
    });

    const output = lines.join("");
    expect(output).not.toContain("MIIEvQIBADANBgkqhkiG9w0BAQEFAASC");
    expect(output).not.toContain("b3BlbnNzaC1rZXktdjEAAAAABG5vbmU");
    expect(output).not.toContain("user:password");
    expect(output).toContain("[REDACTED_PRIVATE_KEY]");
    expect(output).toContain("[REDACTED_CONNECTION_STRING]");
  });

  it("redacts bearer tokens, JWTs, API keys, and sensitive query parameters in arbitrary strings", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink });
    const jwt = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl";
    const apiKey = "sk-abcdefghijklmnopqrstuvwxyz";
    const awsKey = "AKIAABCDEFGHIJKLMNOP";
    const githubKey = "ghp_abcdefghijklmnopqrstuvwxyz";

    logger.info("worker.strings", {
      note: "Authorization: Bearer abc.def.ghi",
      callback: "https://example.test/cb?token=secret-token&safe=1",
      tokenText: jwt,
      apiKeyText: apiKey,
      awsText: awsKey,
      githubText: githubKey,
    });

    const output = lines.join("");
    expect(output).not.toContain("abc.def.ghi");
    expect(output).not.toContain("secret-token");
    expect(output).not.toContain(jwt);
    expect(output).not.toContain(apiKey);
    expect(output).not.toContain(awsKey);
    expect(output).not.toContain(githubKey);
    expect(output).toContain("safe=1");
    expect(output).toContain("[REDACTED]");
  });

  it("redacts common PII fields", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink });

    logger.info("worker.pii", {
      email: "person@example.test",
      phone: "+15551234567",
      address: "1 Example Street",
      full_name: "Example Person",
      date_of_birth: "1990-01-01",
      safe: "visible",
    });

    const output = lines.join("");
    expect(output).not.toContain("person@example.test");
    expect(output).not.toContain("+15551234567");
    expect(output).not.toContain("1 Example Street");
    expect(output).not.toContain("Example Person");
    expect(output).not.toContain("1990-01-01");
    expect(output).toContain("visible");
  });

  it("serializes BigInt values without throwing", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink });

    expect(() => logger.info("worker.bigint", { count: 10n })).not.toThrow();
    expect(lines.join("")).toContain('"count":"10"');
  });

  it("bounds recursion depth", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink, maxDepth: 2 });

    logger.info("worker.deep", { a: { b: { c: { d: "too-deep" } } } });

    const output = lines.join("");
    expect(output).toContain(MAX_DEPTH_VALUE);
    expect(output).not.toContain("too-deep");
  });

  it("bounds serialized output size", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({
      service: "worker-ai",
      level: "info",
      sink,
      maxOutputBytes: 120,
    });

    logger.info("worker.large", { payload: "x".repeat(1000) });

    const record = JSON.parse(lines[0] ?? "");
    expect(record.truncated).toBe(true);
    expect(record.marker).toBe(MAX_OUTPUT_VALUE);
    expect((lines[0] ?? "").length).toBeLessThan(500);
  });

  it("does not allow prototype keys to pollute object prototypes", () => {
    const { lines, sink } = createSink();
    const logger = createSafeLogger({ service: "worker-ai", level: "info", sink });
    const input = JSON.parse('{"__proto__":{"polluted":true},"safe":"visible"}') as Record<
      string,
      unknown
    >;

    logger.info("worker.proto", input);

    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(lines.join("")).toContain("[REDACTED]");
    expect(lines.join("")).toContain("visible");
  });
});
