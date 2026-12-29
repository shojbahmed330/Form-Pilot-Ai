export const DEFAULT_PORTAL_PATH = "/portal";

const RETURN_TO_ORIGIN = "https://formpilot.invalid";

export function getSafeReturnTo(search: string): string {
  const params = new URLSearchParams(search);
  const value = params.get("returnTo");

  if (value === null || !isSafePortalPath(value)) {
    return DEFAULT_PORTAL_PATH;
  }

  const url = new URL(value, RETURN_TO_ORIGIN);
  return `${url.pathname}${url.search}`;
}

export function isSafePortalPath(value: string): boolean {
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  if (value.includes("\\")) return false;
  if (value.includes("..")) return false;
  if (/%2e/i.test(value)) return false;
  if ([...value].some((character) => character.charCodeAt(0) < 32)) return false;

  let url: URL;

  try {
    url = new URL(value, RETURN_TO_ORIGIN);
  } catch {
    return false;
  }

  if (url.origin !== RETURN_TO_ORIGIN) return false;
  if (url.username.length > 0 || url.password.length > 0) return false;
  if (url.hash.length > 0) return false;
  const isPortalPath = url.pathname === "/portal" || url.pathname.startsWith("/portal/");
  const isStaffPath = url.pathname === "/app" || url.pathname.startsWith("/app/");
  if (!isPortalPath && !isStaffPath) return false;
  if (url.pathname === "/portal/login" || url.pathname.startsWith("/portal/login/")) {
    return false;
  }

  return true;
}
