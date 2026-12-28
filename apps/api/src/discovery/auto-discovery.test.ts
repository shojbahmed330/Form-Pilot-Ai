import { describe, expect, it, vi } from "vitest";
import type { OpenRouterProvider } from "../ai/openrouter-provider.js";
import { autoDiscoverAndRegisterIntegration } from "./auto-discovery.js";

const integrationId = "11111111-1111-4111-8111-111111111111";
const revisionId = "22222222-2222-4222-8222-222222222222";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const provider: OpenRouterProvider = {
  config: {
    enabled: true,
    provider: "openrouter",
    model: "test-model",
    baseUrl: "https://openrouter.test/v1",
    apiKey: "test-key",
    timeoutMs: 10_000,
    maxResponseBytes: 1_000_000,
    promptVersion: "v1",
  },
  invoke: vi.fn(async () => ({
    provider: "openrouter" as const,
    model: "test-model",
    output: {
      displayName: "Test Application Form",
      authMethod: "public",
      riskTier: "standard",
      fields: [
        {
          externalKey: "custname",
          label: "Customer name",
          semanticKey: "full_name",
          source: "profile",
          required: true,
          selector: '[name="custname"]',
          inputType: "text",
        },
        {
          externalKey: "custemail",
          label: "E-mail",
          semanticKey: "email",
          source: "profile",
          required: true,
          selector: '[name="custemail"]',
          inputType: "email",
        },
      ],
      documents: [],
      blockers: [],
      successSignal: { selector: "#confirmation", receiptFormat: "reference" },
      urlPatterns: ["/apply"],
    },
    durationMs: 5,
    tokenCount: 120,
    responseHash: "c".repeat(64),
  })),
};

function setup() {
  const rpcCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const supabaseFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.includes("/rest/v1/rpc/website_registry_record_usage")) {
      return json(true);
    }
    if (url.includes("/rest/v1/site_integrations?")) {
      return json([]);
    }
    if (
      url.includes("/rest/v1/rpc/site_integration_create_draft") ||
      url.includes("/rest/v1/rpc/site_integration_review") ||
      url.includes("/rest/v1/rpc/site_integration_record_canary") ||
      url.includes("/rest/v1/rpc/site_integration_create_revision")
    ) {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
      rpcCalls.push({ url, body });
      if (url.includes("site_integration_create_draft")) {
        return json({ ok: true, integration_id: integrationId, revision_id: revisionId });
      }
      if (url.includes("site_integration_review")) {
        return json({ ok: true, revision_status: "approved", integration_status: "approved" });
      }
      if (url.includes("site_integration_record_canary")) {
        return json({ ok: true, health_status: "passing" });
      }
      return json({ ok: true, revision_id: revisionId });
    }
    throw new Error(`Unexpected supabase request: ${url}`);
  });

  const siteFetch = vi.fn(
    async () =>
      new Response(
        `<html><head><title>Test Application Form</title></head><body>
        <form method="post" action="/apply">
          <label>Customer name <input name="custname"></label>
          <label>E-mail <input type="email" name="custemail"></label>
          <button type="submit">Submit</button>
        </form>
        <div id="confirmation">Application submitted</div>
      </body></html>`,
        { status: 200, headers: { "content-type": "text/html" } },
      ),
  );

  return { supabaseFetch, siteFetch, rpcCalls };
}

describe("AI auto-discovery registration", () => {
  it("reads an approved public form and auto-registers, reviews and canaries the spec", async () => {
    const { supabaseFetch, siteFetch, rpcCalls } = setup();

    const result = await autoDiscoverAndRegisterIntegration({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: "s".repeat(40),
        fetchImpl: supabaseFetch as unknown as typeof fetch,
      },
      aiProvider: provider,
      tenantId: "33333333-3333-4333-8333-333333333333",
      siteUrl: "https://forms.example.test/apply",
      fetchImpl: siteFetch as unknown as typeof fetch,
      lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      now: () => new Date("2026-12-29T10:00:00.000Z"),
    });

    expect(result.integrationId).toBe(integrationId);
    expect(result.integrationRevisionId).toBe(revisionId);
    expect(result.spec.canonicalDomain).toBe("forms.example.test");
    expect(result.spec.requirementRefs).toEqual(expect.arrayContaining(["full_name", "email"]));
    expect(result.spec.fieldMap.every((field) => field.required)).toBe(true);
    expect(result.spec.selectors.some((selector) => selector.kind === "submit")).toBe(true);
    expect(rpcCalls.map((call) => call.url.split("/rpc/")[1])).toEqual([
      "site_integration_create_draft",
      "site_integration_review",
      "site_integration_record_canary",
    ]);
    expect(rpcCalls[1]!.body).toMatchObject({
      p_decision: "approved",
      p_tos_status: "approved",
    });
    expect(rpcCalls[2]!.body).toMatchObject({
      p_result: "passed",
      p_drift_detected: false,
      p_source: "system",
    });
  });

  it("fails closed when the website is not allowlisted for the organization", async () => {
    const { supabaseFetch, siteFetch } = setup();
    const deniedFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (String(input).includes("website_registry_record_usage")) return json(false);
      return supabaseFetch(input, init);
    });

    await expect(
      autoDiscoverAndRegisterIntegration({
        supabase: {
          url: "https://project.supabase.test",
          serviceRoleKey: "s".repeat(40),
          fetchImpl: deniedFetch as unknown as typeof fetch,
        },
        aiProvider: provider,
        tenantId: "33333333-3333-4333-8333-333333333333",
        siteUrl: "https://forms.example.test/apply",
        fetchImpl: siteFetch as unknown as typeof fetch,
        lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      }),
    ).rejects.toMatchObject({ code: "website_not_allowlisted" });
    expect(siteFetch).not.toHaveBeenCalled();
  });
});
