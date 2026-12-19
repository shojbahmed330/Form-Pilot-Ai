import { describe, expect, it } from "vitest";
import {
  evaluateWebsiteHostnameAllowlist,
  hostnameBelongsToDomain,
  normalizeWebsiteHostname,
  validateOfficialHttpsUrl,
  type WebsiteRegistryEntryLike,
} from "./website-registry";

const baseEntry: WebsiteRegistryEntryLike = {
  canonicalDomain: "example.gov.bd",
  status: "approved",
  ownershipVerified: true,
  httpsVerified: true,
  tosStatus: "approved",
  hostnames: [
    { hostname: "example.gov.bd", status: "approved", httpsVerified: true },
    { hostname: "apply.example.gov.bd", status: "pending", httpsVerified: true },
  ],
};

describe("website registry contracts", () => {
  it("normalizes hostnames and validates domain/URL relationships", () => {
    expect(normalizeWebsiteHostname(" WWW.Example.GOV.BD. ")).toBe("www.example.gov.bd");
    expect(hostnameBelongsToDomain("apply.example.gov.bd", "example.gov.bd")).toBe(true);
    expect(hostnameBelongsToDomain("notexample.gov.bd", "example.gov.bd")).toBe(false);
    expect(validateOfficialHttpsUrl("https://apply.example.gov.bd/form", "example.gov.bd")).toEqual(
      {
        ok: true,
        hostname: "apply.example.gov.bd",
      },
    );
    expect(validateOfficialHttpsUrl("http://example.gov.bd/", "example.gov.bd").ok).toBe(false);
    expect(validateOfficialHttpsUrl("https://evil.example.com/", "example.gov.bd").ok).toBe(false);
  });

  it("denies unverified domains and does not trust unapproved subdomains", () => {
    expect(evaluateWebsiteHostnameAllowlist("example.gov.bd", [baseEntry])).toMatchObject({
      allowed: true,
      reason: "allowed",
    });
    expect(evaluateWebsiteHostnameAllowlist("apply.example.gov.bd", [baseEntry])).toMatchObject({
      allowed: false,
      reason: "not_allowlisted",
    });
    expect(evaluateWebsiteHostnameAllowlist("other.example.gov.bd", [baseEntry])).toMatchObject({
      allowed: false,
      reason: "not_allowlisted",
    });
    expect(
      evaluateWebsiteHostnameAllowlist("example.gov.bd", [
        { ...baseEntry, tosStatus: "unreviewed" },
      ]),
    ).toMatchObject({ allowed: false, reason: "not_allowlisted" });
    expect(
      evaluateWebsiteHostnameAllowlist("example.gov.bd", [{ ...baseEntry, status: "in_review" }]),
    ).toMatchObject({ allowed: false, reason: "not_allowlisted" });
  });
});
