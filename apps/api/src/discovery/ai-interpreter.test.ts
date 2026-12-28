import { describe, expect, it, vi } from "vitest";
import type { OpenRouterProvider } from "../ai/openrouter-provider.js";
import { createAiDiscoveryInterpreter } from "./ai-interpreter.js";
import type { DiscoveryPageFetch } from "./ssrf-guard.js";

function fakeProvider(output: unknown): OpenRouterProvider {
  return {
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
      output,
      durationMs: 5,
      tokenCount: 120,
      responseHash: "a".repeat(64),
    })),
  };
}

const page: DiscoveryPageFetch = {
  requestedUrl: "https://forms.example.test/apply",
  finalUrl: "https://forms.example.test/apply",
  status: 200,
  contentType: "text/html",
  text: `<html><head><title>Test Application</title></head><body>
    <form method="post" action="/apply">
      <label>Customer name <input name="custname"></label>
      <label>Telephone <input type="tel" name="custtel"></label>
      <label>E-mail <input type="email" name="custemail"></label>
      <label>Comments <textarea name="comments"></textarea></label>
      <label>Document upload <input type="file" name="license"></label>
      <button type="submit">Submit</button>
    </form>
    <div id="confirmation">Application submitted</div>
  </body></html>`,
  sha256: "b".repeat(64),
  fetchedAt: "2026-12-29T10:00:00.000Z",
};

describe("AI discovery interpreter", () => {
  it("uses AI-decided field mapping and document requirements with verified selectors", async () => {
    const provider = fakeProvider({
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
          externalKey: "custtel",
          label: "Telephone",
          semanticKey: "phone",
          source: "profile",
          required: false,
          selector: '[name="custtel"]',
          inputType: "tel",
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
        {
          externalKey: "comments",
          label: "Comments",
          semanticKey: "comments",
          source: "profile",
          required: false,
          selector: '[name="comments"]',
          inputType: "textarea",
        },
        {
          externalKey: "bogus",
          label: "Bogus",
          semanticKey: "bogus",
          source: "profile",
          required: true,
          selector: "#does-not-exist",
          inputType: "text",
        },
      ],
      documents: [
        {
          key: "trade_license",
          label: "Trade License",
          documentCategory: "trade_license",
          mandatory: true,
        },
      ],
      blockers: [{ type: "captcha", selector: "#not-there" }],
      successSignal: {
        selector: "#confirmation",
        textPattern: "Application submitted",
        receiptFormat: "reference",
      },
      urlPatterns: ["/apply"],
    });

    const interpreter = createAiDiscoveryInterpreter(provider);
    const result = await interpreter({ page, target: { startUrl: page.requestedUrl } });

    expect(result.displayName).toBe("Test Application Form");
    expect(result.fields.map((field) => `${field.externalKey}:${field.semanticKey}`)).toEqual([
      "custname:full_name",
      "custtel:phone",
      "custemail:email",
    ]);
    expect(result.fields.every((field) => field.required)).toBe(true);
    expect(result.fields.some((field) => field.externalKey === "bogus")).toBe(false);
    expect(result.requirementSuggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "document",
          key: "trade_license",
          documentCategory: "trade_license",
        }),
        expect.objectContaining({ kind: "field", key: "full_name" }),
      ]),
    );
    expect(result.successSignal).toMatchObject({
      selector: "#confirmation",
      receiptFormat: "reference",
    });
    expect(result.selectors.some((selector) => selector.selector === '[name="comments"]')).toBe(
      true,
    );
    expect(provider.invoke).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "suggest_requirements" }),
    );
  });
});
