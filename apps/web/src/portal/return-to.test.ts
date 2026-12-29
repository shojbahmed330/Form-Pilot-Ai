import { describe, expect, it } from "vitest";
import { DEFAULT_PORTAL_PATH, getSafeReturnTo, isSafePortalPath } from "./return-to";

describe("return-to validation", () => {
  it("accepts safe customer portal destinations", () => {
    expect(getSafeReturnTo("?returnTo=%2Fportal%2Fprofile")).toBe("/portal/profile");
    expect(getSafeReturnTo("?returnTo=%2Fportal%2Fdocuments")).toBe("/portal/documents");
    expect(getSafeReturnTo("?returnTo=%2Fportal")).toBe("/portal");
    expect(getSafeReturnTo("?returnTo=%2Fportal%2Fdocuments%3Ftab%3D1")).toBe(
      "/portal/documents?tab=1",
    );
  });

  it("defaults when the parameter is missing or empty", () => {
    expect(getSafeReturnTo("")).toBe(DEFAULT_PORTAL_PATH);
    expect(getSafeReturnTo("?returnTo=")).toBe(DEFAULT_PORTAL_PATH);
  });

  it("rejects external, protocol-relative, malformed, and non-portal values", () => {
    for (const value of [
      "https://evil.example/portal",
      "http://evil.example",
      "//evil.example/portal",
      "javascript:alert(1)",
      "data:text/html,hello",
      "\\evil.example",
      "/evil",
      "/portal/login",
      "/portal/login?returnTo=%2Fportal",
      "/portal/../evil",
      "/portal/%2e%2e/evil",
      "/portal/profile#fragment",
    ]) {
      expect(getSafeReturnTo(`?returnTo=${encodeURIComponent(value)}`)).toBe(DEFAULT_PORTAL_PATH);
    }
  });

  it("accepts staff workspace destinations so sign-in returns staff to /app", () => {
    expect(getSafeReturnTo("?returnTo=%2Fapp")).toBe("/app");
    expect(getSafeReturnTo("?returnTo=%2Fapp%2Fchat")).toBe("/app/chat");
    expect(getSafeReturnTo("?returnTo=%2Fapp%2Fstaff%3Ftab%3D1")).toBe("/app/staff?tab=1");
    expect(isSafePortalPath("/app")).toBe(true);
    expect(isSafePortalPath("/app/website-registry")).toBe(true);
  });

  it("rejects malformed or non-workspace staff-like values", () => {
    for (const value of [
      "/app/../evil",
      "/app/%2e%2e/evil",
      "/app/profile#fragment",
      "//evil.example/app",
      "https://evil.example/app",
      "/application",
      "/app-login",
    ]) {
      expect(isSafePortalPath(value)).toBe(false);
    }
  });

  it("validates paths directly", () => {
    expect(isSafePortalPath("/portal/profile")).toBe(true);
    expect(isSafePortalPath("/portal/documents?tab=1")).toBe(true);
    expect(isSafePortalPath("/portal/login")).toBe(false);
    expect(isSafePortalPath("https://evil.example")).toBe(false);
    expect(isSafePortalPath("//evil.example")).toBe(false);
    expect(isSafePortalPath("/other")).toBe(false);
  });
});
