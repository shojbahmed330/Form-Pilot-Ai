import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { once } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import type { IntegrationSpec } from "@formpilot/shared/integrations";
import { createPlaywrightBrowserSiteDriver } from "./playwright-driver.js";

type TestServer = {
  baseUrl: string;
  close(): Promise<void>;
  cookies: string[];
};

async function startMockSite(): Promise<TestServer> {
  const cookies: string[] = [];
  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    cookies.push(String(request.headers.cookie ?? ""));
    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    if (request.method === "GET" && url.pathname === "/steal") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<!doctype html><html><body>off-allowlist target</body></html>");
      return;
    }

    if (request.method === "GET" && url.pathname === "/apply") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><html><body>
        <form id="apply-form" method="post" action="/submit">
          <label for="full_name">Full name</label>
          <input id="full_name" name="full_name" />
          <input id="document" name="document" type="file" />
          <button id="submit" type="submit">Submit</button>
        </form>
      </body></html>`);
      return;
    }

    if (request.method === "POST" && url.pathname === "/submit") {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        response.end(`<!doctype html><html><body>
          <div id="confirmation">Application submitted successfully. Receipt number: RECEIPT-2026-ABC123</div>
        </body></html>`);
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/captcha") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><html><body>
        <form method="post" action="/submit">
          <input id="full_name" name="full_name" />
          <div id="captcha">Human verification required</div>
          <button id="submit" type="submit">Submit</button>
        </form>
      </body></html>`);
      return;
    }

    if (request.method === "GET" && url.pathname === "/login") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><html><body>
        <form method="post" action="/submit">
          <input id="full_name" name="full_name" />
          <input id="password" name="password" type="password" />
          <button id="submit" type="submit">Sign in</button>
        </form>
      </body></html>`);
      return;
    }

    if (request.method === "GET" && url.pathname === "/unexpected") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><html><body>
        <form method="post" action="/submit">
          <input id="full_name" name="full_name" />
          <input id="extra_field" name="extra_field" />
          <button id="submit" type="submit">Submit</button>
        </form>
      </body></html>`);
      return;
    }

    if (request.method === "GET" && url.pathname === "/redirect") {
      const target = url.searchParams.get("to") ?? "https://evil.example/steal";
      response.writeHead(302, { location: target });
      response.end();
      return;
    }

    if (request.method === "GET" && url.pathname === "/set-cookie") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "formpilot_session=job-secret; Path=/; HttpOnly",
      });
      response.end("<!doctype html><html><body>Cookie set</body></html>");
      return;
    }

    if (request.method === "GET" && url.pathname === "/echo-cookie") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<!doctype html><html><body>Cookie echo</body></html>");
      return;
    }

    if (request.method === "GET" && url.pathname === "/slow-confirmation") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><html><body>
        <form method="post" action="/slow-submit">
          <input id="full_name" name="full_name" />
          <button id="submit" type="submit">Submit</button>
        </form>
      </body></html>`);
      return;
    }

    if (request.method === "POST" && url.pathname === "/slow-submit") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<!doctype html><html><body>No confirmation marker here</body></html>");
      return;
    }

    response.writeHead(404, { "content-type": "text/html" });
    response.end("not found");
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("Mock site did not expose a port.");
  }

  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    cookies,
    async close() {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}

function specFor(baseUrl: string, overrides: Partial<IntegrationSpec> = {}): IntegrationSpec {
  const canonicalDomain = new URL(baseUrl).hostname;
  return {
    canonicalDomain,
    canonicalUrl: `${baseUrl}/apply`,
    displayName: "Local synthetic site",
    urlPatterns: [
      "/apply",
      "/submit",
      "/captcha",
      "/login",
      "/unexpected",
      "/redirect",
      "/set-cookie",
      "/echo-cookie",
      "/slow-confirmation",
      "/slow-submit",
    ],
    fieldMap: [
      {
        externalKey: "full_name",
        label: "Full name",
        semanticKey: "full_name",
        source: "profile",
        required: true,
        selector: "#full_name",
      },
      {
        externalKey: "document",
        label: "Document",
        semanticKey: "document",
        source: "vault",
        required: true,
        selector: "#document",
        inputType: "file",
      },
    ],
    requirementRefs: ["full_name"],
    authMethod: "public",
    blockers: [],
    successSignal: { selector: "#confirmation", receiptFormat: "reference" },
    selectors: [
      { name: "full_name", selector: "#full_name", required: true, kind: "field" },
      { name: "submit", selector: "#submit", required: true, kind: "submit" },
    ],
    testTargetUrl: `${baseUrl}/apply`,
    riskTier: "standard",
    ...overrides,
  };
}

function allowedLocal(baseUrl: string) {
  return (url: string) => {
    try {
      const parsed = new URL(url);
      const base = new URL(baseUrl);
      return parsed.protocol === "http:" && parsed.origin === base.origin;
    } catch {
      return false;
    }
  };
}

function sessionInput(spec: IntegrationSpec) {
  return {
    jobId: "11111111-1111-4111-8111-111111111111",
    tenantId: "22222222-2222-4222-8222-222222222222",
    customerId: "33333333-3333-4333-8333-333333333333",
    applicationId: "44444444-4444-4444-8444-444444444444",
    integrationId: "55555555-5555-4555-8555-555555555555",
    integrationRevisionId: "66666666-6666-4666-8666-666666666666",
    idempotencyKey: "playwright-test-idem-0001",
    integrationSpec: spec,
  };
}

const servers: TestServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function createSite(): Promise<TestServer> {
  const server = await startMockSite();
  servers.push(server);
  return server;
}

describe("approved Playwright browser driver", () => {
  it("fills mapped fields, uploads a snapshot document, submits, and returns hash-only evidence", async () => {
    // Real Chromium launch + navigation can exceed the default 5s test timeout on Windows.
    const site = await createSite();
    const spec = specFor(site.baseUrl);
    const driver = createPlaywrightBrowserSiteDriver({
      headless: true,
      allowedUrl: allowedLocal(site.baseUrl),
      documentLoader: async (document) => {
        expect(document.storageRef).toBe("vault-ref-synthetic");
        return {
          buffer: Buffer.from("%PDF-1.4 synthetic uploaded document"),
          filename: "synthetic.pdf",
          mimeType: "application/pdf",
        };
      },
    });
    const session = await driver.openSession(sessionInput(spec));

    try {
      await expect(session.navigate(`${site.baseUrl}/apply`)).resolves.toMatchObject({
        finalUrl: `${site.baseUrl}/apply`,
      });
      await session.fillFields([
        { fieldKey: "full_name", selector: "#full_name", value: "Synthetic Student" },
      ]);
      await session.uploadDocument({
        documentVersionId: "77777777-7777-4777-8777-777777777777",
        storageRef: "vault-ref-synthetic",
      });
      await expect(session.detectBlockers()).resolves.toEqual([]);
      await expect(session.submit()).resolves.toMatchObject({
        status: "submitted",
        receiptReference: "RECEIPT-2026-ABC123",
      });
      const evidence = await session.captureEvidence();
      expect(evidence.pageUrlHash).toMatch(/^[0-9a-f]{64}$/);
      expect(evidence.receiptHash).toMatch(/^[0-9a-f]{64}$/);
      expect(evidence.confirmationTextHash).toMatch(/^[0-9a-f]{64}$/);
      expect(evidence.screenshotHashes?.length).toBeGreaterThan(0);
      expect(evidence.screenshotHashes?.[0]).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(evidence)).not.toContain("Synthetic Student");
      expect(JSON.stringify(evidence)).not.toContain("RECEIPT-2026-ABC123");
    } finally {
      await session.close();
      await session.close();
    }
  }, 30_000);

  it("pauses on declared CAPTCHA, login, selector drift, and unexpected fields without submitting", async () => {
    const site = await createSite();
    const captchaSpec = specFor(site.baseUrl, {
      blockers: [{ type: "captcha", selector: "#captcha" }],
    });
    const driver = createPlaywrightBrowserSiteDriver({
      headless: true,
      allowedUrl: allowedLocal(site.baseUrl),
    });

    const captchaSession = await driver.openSession(sessionInput(captchaSpec));
    try {
      await captchaSession.navigate(`${site.baseUrl}/captcha`);
      await expect(captchaSession.detectBlockers()).resolves.toEqual([
        { type: "captcha", selector: "#captcha" },
      ]);
    } finally {
      await captchaSession.close();
    }

    const loginSession = await driver.openSession(sessionInput(specFor(site.baseUrl)));
    try {
      await loginSession.navigate(`${site.baseUrl}/login`);
      const blockers = await loginSession.detectBlockers();
      expect(blockers).toEqual(expect.arrayContaining([{ type: "login_required" }]));
    } finally {
      await loginSession.close();
    }

    const unexpectedSession = await driver.openSession(sessionInput(specFor(site.baseUrl)));
    try {
      await unexpectedSession.navigate(`${site.baseUrl}/unexpected`);
      const blockers = await unexpectedSession.detectBlockers();
      expect(blockers).toEqual(
        expect.arrayContaining([{ type: "unexpected_field", fieldKey: "extra_field" }]),
      );
    } finally {
      await unexpectedSession.close();
    }

    const driftSpec = specFor(site.baseUrl, {
      selectors: [
        { name: "full_name", selector: "#missing_field", required: true, kind: "field" },
        { name: "submit", selector: "#submit", required: true, kind: "submit" },
      ],
    });
    const driftSession = await driver.openSession(sessionInput(driftSpec));
    try {
      await driftSession.navigate(`${site.baseUrl}/apply`);
      await expect(driftSession.detectBlockers()).resolves.toEqual([
        { type: "selector_drift", detail: "full_name" },
      ]);
    } finally {
      await driftSession.close();
    }
  }, 30_000);

  it("blocks off-allowlist redirects/requests and isolates cookies per ephemeral session", async () => {
    const site = await createSite();
    const evil = await createSite();
    const spec = specFor(site.baseUrl);
    const driver = createPlaywrightBrowserSiteDriver({
      headless: true,
      allowedUrl: allowedLocal(site.baseUrl),
    });

    const first = await driver.openSession(sessionInput(spec));
    try {
      await expect(
        first.navigate(
          `${site.baseUrl}/redirect?to=${encodeURIComponent(`${evil.baseUrl}/steal`)}`,
        ),
      ).rejects.toMatchObject({
        code: "navigation_blocked",
      });
      await first.navigate(`${site.baseUrl}/set-cookie`);
      await first.navigate(`${site.baseUrl}/echo-cookie`);
      expect(site.cookies.some((cookie) => cookie.includes("formpilot_session=job-secret"))).toBe(
        true,
      );
    } finally {
      await first.close();
    }

    site.cookies.length = 0;
    const second = await driver.openSession(sessionInput(spec));
    try {
      await second.navigate(`${site.baseUrl}/echo-cookie`);
      expect(site.cookies.some((cookie) => cookie.includes("formpilot_session"))).toBe(false);
    } finally {
      await second.close();
    }
  }, 30_000);

  it("returns timeout/uncertain outcome when the success confirmation never appears", async () => {
    const site = await createSite();
    const spec = specFor(site.baseUrl, {
      canonicalUrl: `${site.baseUrl}/slow-confirmation`,
      successSignal: { selector: "#never-appears", receiptFormat: "reference" },
    });
    const driver = createPlaywrightBrowserSiteDriver({
      headless: true,
      allowedUrl: allowedLocal(site.baseUrl),
      submitTimeoutMs: 500,
    });
    const session = await driver.openSession(sessionInput(spec));

    try {
      await session.navigate(`${site.baseUrl}/slow-confirmation`);
      await session.fillFields([
        { fieldKey: "full_name", selector: "#full_name", value: "Synthetic Student" },
      ]);
      await expect(session.submit()).resolves.toEqual({ status: "timeout" });
    } finally {
      await session.close();
    }
  }, 20_000);
});
