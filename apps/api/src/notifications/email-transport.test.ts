import { describe, expect, it, vi } from "vitest";
import {
  createEmailTransport,
  EmailTransportError,
  loadEmailTransport,
  parseEmailTransportEnv,
} from "./email-transport.js";

const enabledEnv = {
  EMAIL_PROVIDER: "resend",
  EMAIL_API_KEY: "synthetic-resend-key-not-real",
  EMAIL_FROM: "FormPilot <no-reply@example.test>",
  EMAIL_BASE_URL: "https://api.resend.test",
  EMAIL_TIMEOUT_MS: "2000",
};

describe("provider-neutral email transport (Resend-compatible)", () => {
  it("stays disabled by default and fails closed on incomplete enabled config", () => {
    expect(parseEmailTransportEnv({})).toBeUndefined();
    expect(loadEmailTransport({})).toBeUndefined();
    expect(() =>
      parseEmailTransportEnv({ EMAIL_PROVIDER: "resend", EMAIL_ENABLED: "true" }),
    ).toThrow(/EMAIL_API_KEY/);
    expect(() => parseEmailTransportEnv({ EMAIL_PROVIDER: "smtp" })).toThrow(/EMAIL_PROVIDER/);
    expect(() =>
      parseEmailTransportEnv({ ...enabledEnv, EMAIL_BASE_URL: "http://api.resend.test" }),
    ).toThrow(/HTTPS/i);
  });

  it("sends through the configured provider endpoint without leaking credentials", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.resend.test/emails");
      expect(init?.method).toBe("POST");
      const headers = init?.headers as Record<string, string>;
      expect(headers.authorization).toBe("Bearer synthetic-resend-key-not-real");
      const body = JSON.parse(String(init?.body)) as {
        from: string;
        to: string[];
        subject: string;
        text: string;
      };
      expect(body).toEqual({
        from: "FormPilot <no-reply@example.test>",
        to: ["customer@example.test"],
        subject: "Application update",
        text: "Your application status changed.",
      });
      return new Response(JSON.stringify({ id: "email-123" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const transport = createEmailTransport(parseEmailTransportEnv(enabledEnv)!, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(
      transport.send({
        to: "customer@example.test",
        subject: "Application update",
        text: "Your application status changed.",
      }),
    ).resolves.toEqual({ provider: "resend", providerMessageId: "email-123" });
    expect(JSON.stringify(transport.config)).toContain("synthetic-resend-key-not-real");
  });

  it("sends the optional HTML body to Resend and rejects malformed HTML", async () => {
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        text: string;
        html?: string;
      };
      expect(body.html).toBe("<!doctype html><html><body><p>Hello</p></body></html>");
      expect(body.text).toBe("Hello");
      return new Response(JSON.stringify({ id: "email-html-1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const transport = createEmailTransport(parseEmailTransportEnv(enabledEnv)!, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(
      transport.send({
        to: "customer@example.test",
        subject: "Welcome",
        text: "Hello",
        html: "<!doctype html><html><body><p>Hello</p></body></html>",
      }),
    ).resolves.toEqual({ provider: "resend", providerMessageId: "email-html-1" });

    await expect(
      transport.send({
        to: "customer@example.test",
        subject: "Welcome",
        text: "Hello",
        html: "   ",
      }),
    ).rejects.toMatchObject({ code: "invalid_email_message" });
    await expect(
      transport.send({
        to: "customer@example.test",
        subject: "Welcome",
        text: "Hello",
        html: `<p>${"a".repeat(100_001)}</p>`,
      }),
    ).rejects.toMatchObject({ code: "invalid_email_message" });
  });

  it("rejects invalid messages and classifies provider failures safely", async () => {
    const transport = createEmailTransport(parseEmailTransportEnv(enabledEnv)!, {
      fetchImpl: (async () => new Response("rate limited", { status: 429 })) as typeof fetch,
    });

    await expect(
      transport.send({ to: "not-an-email", subject: "Hi", text: "Body" }),
    ).rejects.toMatchObject({ code: "invalid_email_message" });

    await expect(
      transport.send({ to: "a@example.test", subject: "Hi", text: "Body" }),
    ).rejects.toMatchObject({ code: "email_provider_failed", retryable: true });

    const disabled = createEmailTransport({
      ...parseEmailTransportEnv(enabledEnv)!,
      enabled: false,
    });
    await expect(
      disabled.send({ to: "a@example.test", subject: "Hi", text: "Body" }),
    ).rejects.toMatchObject({ code: "email_provider_disabled" });
  });

  it("never includes credentials or recipient content in error messages", async () => {
    const transport = createEmailTransport(parseEmailTransportEnv(enabledEnv)!, {
      fetchImpl: (async () => {
        throw new Error("network failed synthetic-resend-key-not-real");
      }) as unknown as typeof fetch,
    });

    try {
      await transport.send({
        to: "customer@example.test",
        subject: "Private subject",
        text: "Private body",
      });
      throw new Error("expected error");
    } catch (error) {
      expect(error).toBeInstanceOf(EmailTransportError);
      const text = JSON.stringify(error);
      expect(text).not.toContain("synthetic-resend-key-not-real");
      expect(text).not.toContain("Private body");
    }
  });
});
