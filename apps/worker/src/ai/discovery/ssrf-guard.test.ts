import { describe, expect, it, vi } from "vitest";
import {
  DiscoveryError,
  assertAllowedDiscoveryUrl,
  createGuardedDiscoveryFetcher,
  type DiscoveryDnsLookup,
} from "./ssrf-guard.js";

const publicIp = { address: "93.184.216.34", family: 4 };

function lookupFor(
  map: Record<string, Array<{ address: string; family: number }> | Error>,
): DiscoveryDnsLookup {
  return vi.fn(async (hostname: string) => {
    const result = map[hostname];

    if (result === undefined) {
      throw new Error("NXDOMAIN");
    }

    if (result instanceof Error) {
      throw result;
    }

    return result;
  });
}

function expectCode(error: unknown, code: string): void {
  expect(error).toBeInstanceOf(DiscoveryError);
  expect((error as DiscoveryError).code).toBe(code);
}

describe("discovery URL and SSRF guard", () => {
  it("accepts public HTTPS URLs on allowlisted hosts and resolves public addresses", async () => {
    const lookup = lookupFor({ "example.edu": [publicIp] });

    await expect(
      assertAllowedDiscoveryUrl("https://example.edu/admissions/apply", {
        allowedHosts: ["example.edu"],
        lookup,
      }),
    ).resolves.toMatchObject({
      hostname: "example.edu",
      addresses: ["93.184.216.34"],
    });

    await expect(
      assertAllowedDiscoveryUrl("https://apply.example.edu/form", {
        allowedHosts: ["*.example.edu"],
        lookup: lookupFor({ "apply.example.edu": [publicIp] }),
      }),
    ).resolves.toMatchObject({ hostname: "apply.example.edu" });

    await expect(
      assertAllowedDiscoveryUrl("https://apply.example.edu/form", {
        allowedHosts: ["example.edu"],
        lookup: lookupFor({ "apply.example.edu": [publicIp] }),
      }),
    ).rejects.toMatchObject({ code: "discovery_host_not_allowed" });
  });

  it("rejects non-HTTPS, credentialed, malformed, and IP-literal URLs", async () => {
    const lookup = lookupFor({});

    for (const url of [
      "http://example.edu/apply",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "https://user:pass@example.edu/apply",
      "not a url",
    ]) {
      await expect(
        assertAllowedDiscoveryUrl(url, { allowedHosts: ["example.edu"], lookup }),
      ).rejects.toMatchObject({ code: "discovery_url_invalid" });
    }

    await expect(
      assertAllowedDiscoveryUrl("https://127.0.0.1/apply", { lookup }),
    ).rejects.toMatchObject({ code: "discovery_ssrf_blocked" });

    await expect(
      assertAllowedDiscoveryUrl("https://[::1]/apply", { lookup }),
    ).rejects.toMatchObject({ code: "discovery_ssrf_blocked" });
  });

  it("rejects private, loopback, link-local, reserved, and mixed DNS answers", async () => {
    const cases: Array<[string, Array<{ address: string; family: number }>]> = [
      ["private.example.edu", [{ address: "10.0.0.5", family: 4 }]],
      ["loopback.example.edu", [{ address: "127.0.0.1", family: 4 }]],
      ["metadata.example.edu", [{ address: "169.254.169.254", family: 4 }]],
      ["lan.example.edu", [{ address: "192.168.1.10", family: 4 }]],
      ["cgnat.example.edu", [{ address: "100.64.0.1", family: 4 }]],
      ["reserved.example.edu", [{ address: "224.0.0.1", family: 4 }]],
      ["v6local.example.edu", [{ address: "fc00::1", family: 6 }]],
      ["v6link.example.edu", [{ address: "fe80::1", family: 6 }]],
      ["v6mapped.example.edu", [{ address: "::ffff:127.0.0.1", family: 6 }]],
      ["mixed.example.edu", [publicIp, { address: "10.0.0.5", family: 4 }]],
    ];

    for (const [hostname, addresses] of cases) {
      try {
        await assertAllowedDiscoveryUrl(`https://${hostname}/apply`, {
          lookup: lookupFor({ [hostname]: addresses }),
        });
        throw new Error(`Expected ${hostname} to be blocked.`);
      } catch (error) {
        expectCode(error, "discovery_ssrf_blocked");
      }
    }

    await expect(
      assertAllowedDiscoveryUrl("https://v6public.example.edu/apply", {
        lookup: lookupFor({
          "v6public.example.edu": [{ address: "2606:4700:4700::1111", family: 6 }],
        }),
      }),
    ).resolves.toMatchObject({ addresses: ["2606:4700:4700::1111"] });
  });

  it("blocks localhost hostnames and failed DNS lookups", async () => {
    await expect(
      assertAllowedDiscoveryUrl("https://localhost/apply", {
        lookup: lookupFor({ localhost: [publicIp] }),
      }),
    ).rejects.toMatchObject({ code: "discovery_ssrf_blocked" });

    await expect(
      assertAllowedDiscoveryUrl("https://missing.example.edu/apply", {
        lookup: lookupFor({ "missing.example.edu": new Error("DNS down") }),
      }),
    ).rejects.toMatchObject({ code: "discovery_url_invalid" });
  });
});

describe("guarded discovery fetcher", () => {
  const baseOptions = {
    allowedHosts: ["example.edu", "forms.example.edu"],
    maxRedirects: 2,
    maxBytes: 1024,
    timeoutMs: 1_000,
    now: () => new Date("2026-12-16T10:00:00.000Z"),
  };

  it("fetches allowed pages with a SHA-256 hash and follows validated redirects", async () => {
    const lookup = lookupFor({
      "example.edu": [publicIp],
      "forms.example.edu": [publicIp],
    });
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);

      if (url === "https://example.edu/apply") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://forms.example.edu/apply-form" },
        });
      }

      return new Response("<html><body>Form</body></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    });
    const fetcher = createGuardedDiscoveryFetcher({
      ...baseOptions,
      fetchImpl,
      lookup,
    });

    const page = await fetcher.fetchPage("https://example.edu/apply");

    expect(page).toMatchObject({
      requestedUrl: "https://example.edu/apply",
      finalUrl: "https://forms.example.edu/apply-form",
      status: 200,
      contentType: "text/html",
      fetchedAt: "2026-12-16T10:00:00.000Z",
    });
    expect(page.text).toContain("<body>Form</body>");
    expect(page.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenCalledWith("example.edu");
    expect(lookup).toHaveBeenCalledWith("forms.example.edu");
  });

  it("blocks redirects to private addresses or disallowed hosts before fetching them", async () => {
    for (const location of [
      "https://private.example.edu/secret",
      "https://evil.example.net/apply",
      "http://example.edu/apply",
    ]) {
      const fetchImpl = vi.fn<typeof fetch>(async () => {
        return new Response(null, { status: 302, headers: { location } });
      });
      const lookup = lookupFor({
        "example.edu": [publicIp],
        "private.example.edu": [{ address: "10.0.0.8", family: 4 }],
        "evil.example.net": [publicIp],
      });
      const fetcher = createGuardedDiscoveryFetcher({
        ...baseOptions,
        fetchImpl,
        lookup,
      });

      try {
        await fetcher.fetchPage("https://example.edu/apply");
        throw new Error("Expected blocked redirect to fail.");
      } catch (error) {
        expect(error).toBeInstanceOf(DiscoveryError);
        expect([
          "discovery_ssrf_blocked",
          "discovery_host_not_allowed",
          "discovery_url_invalid",
        ]).toContain((error as DiscoveryError).code);
      }
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("rejects excessive redirects, unsupported content types, oversized bodies, and timeouts", async () => {
    const lookup = lookupFor({ "example.edu": [publicIp] });

    const redirectLoop = createGuardedDiscoveryFetcher({
      ...baseOptions,
      lookup,
      fetchImpl: vi.fn<typeof fetch>(async () => {
        return new Response(null, {
          status: 302,
          headers: { location: "https://example.edu/apply" },
        });
      }),
    });
    await expect(redirectLoop.fetchPage("https://example.edu/apply")).rejects.toMatchObject({
      code: "discovery_too_many_redirects",
    });

    const jsonFetcher = createGuardedDiscoveryFetcher({
      ...baseOptions,
      lookup,
      fetchImpl: vi.fn<typeof fetch>(async () => {
        return new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    });
    await expect(jsonFetcher.fetchPage("https://example.edu/apply")).rejects.toMatchObject({
      code: "discovery_unsupported_content_type",
    });

    const largeFetcher = createGuardedDiscoveryFetcher({
      ...baseOptions,
      maxBytes: 5,
      lookup,
      fetchImpl: vi.fn<typeof fetch>(async () => {
        return new Response("<html>too large</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }),
    });
    await expect(largeFetcher.fetchPage("https://example.edu/apply")).rejects.toMatchObject({
      code: "discovery_response_too_large",
    });

    const timeoutFetcher = createGuardedDiscoveryFetcher({
      ...baseOptions,
      timeoutMs: 20,
      lookup,
      fetchImpl: vi.fn<typeof fetch>((_input, init) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        });
      }),
    });
    await expect(timeoutFetcher.fetchPage("https://example.edu/apply")).rejects.toMatchObject({
      code: "discovery_timeout",
    });
  });
});
