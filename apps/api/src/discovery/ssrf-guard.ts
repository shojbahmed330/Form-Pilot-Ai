import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export type DiscoveryErrorCode =
  | "discovery_url_invalid"
  | "discovery_host_not_allowed"
  | "discovery_ssrf_blocked"
  | "discovery_fetch_failed"
  | "discovery_too_many_redirects"
  | "discovery_unsupported_content_type"
  | "discovery_response_too_large"
  | "discovery_timeout"
  | "discovery_invalid_spec"
  | "discovery_invalid_requirements"
  | "discovery_interpreter_failed";

export class DiscoveryError extends Error {
  readonly code: DiscoveryErrorCode;

  constructor(code: DiscoveryErrorCode, message: string) {
    super(message);
    this.name = "DiscoveryError";
    this.code = code;
  }
}

export type DiscoveryDnsAddress = {
  address: string;
  family: number;
};

export type DiscoveryDnsLookup = (hostname: string) => Promise<DiscoveryDnsAddress[]>;

export type DiscoveryUrlOptions = {
  allowedHosts?: readonly string[];
  lookup?: DiscoveryDnsLookup;
};

export type DiscoveryUrlCheck = {
  url: string;
  hostname: string;
  addresses: string[];
};

export type DiscoveryFetcherOptions = {
  fetchImpl?: typeof fetch;
  lookup?: DiscoveryDnsLookup;
  allowedHosts?: readonly string[];
  maxRedirects?: number;
  maxBytes?: number;
  timeoutMs?: number;
  now?: () => Date;
};

export type DiscoveryPageFetch = {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  contentType: string;
  text: string;
  sha256: string;
  fetchedAt: string;
};

export type DiscoveryPageFetcher = {
  fetchPage(url: string): Promise<DiscoveryPageFetch>;
};

const DEFAULT_LOOKUP: DiscoveryDnsLookup = async (hostname) => {
  const addresses = await dnsLookup(hostname, { all: true, verbatim: true });

  return addresses.map((address) => ({
    address: address.address,
    family: address.family,
  }));
};

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".home.arpa"];

function normalizeHostname(hostname: string): string {
  let normalized = hostname.trim().toLowerCase();

  if (normalized.startsWith("[") && normalized.endsWith("]")) {
    normalized = normalized.slice(1, -1);
  }

  return normalized;
}

export function isDiscoveryHostAllowed(
  hostname: string,
  allowedHosts: readonly string[] | undefined,
): boolean {
  if (allowedHosts === undefined || allowedHosts.length === 0) {
    return true;
  }

  const normalizedHost = normalizeHostname(hostname);

  return allowedHosts.some((entry) => {
    const normalizedEntry = entry.trim().toLowerCase();

    if (normalizedEntry.startsWith("*.")) {
      return normalizedHost.endsWith(normalizedEntry.slice(1));
    }

    return normalizedHost === normalizedEntry;
  });
}

function isBlockedIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);

  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return true;
  }

  const [first, second, third] = parts as [number, number, number, number];

  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    first >= 224 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0 && (third === 0 || third === 2)) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    (first === 198 && second === 51 && third === 100) ||
    (first === 203 && second === 0 && third === 113)
  );
}

function parseIpv6Groups(address: string): number[] | null {
  const normalized = normalizeHostname(address);

  if (normalized.includes("%") || normalized.includes(".")) {
    return null;
  }

  const parts = normalized.split("::");

  if (parts.length > 2) {
    return null;
  }

  const left = parts[0] === undefined || parts[0].length === 0 ? [] : parts[0].split(":");
  const right =
    parts.length === 2 && parts[1] !== undefined && parts[1].length > 0 ? parts[1].split(":") : [];
  const missing = 8 - left.length - right.length;

  if (missing < 0) {
    return null;
  }

  const rawGroups = [...left, ...Array.from({ length: missing }, () => "0"), ...right];

  if (rawGroups.length !== 8) {
    return null;
  }

  const groups = rawGroups.map((group) =>
    /^[0-9a-f]{1,4}$/i.test(group) ? parseInt(group, 16) : NaN,
  );

  if (groups.some((group) => !Number.isFinite(group))) {
    return null;
  }

  return groups;
}

function isBlockedIpv6(address: string): boolean {
  // Any embedded IPv4 form (including IPv4-mapped) is treated as unsafe here.
  if (address.includes(".")) {
    return true;
  }

  const groups = parseIpv6Groups(address);

  if (groups === null) {
    return true;
  }

  const [first, second] = groups as [number, number, ...number[]];

  // Allow only global unicast 2000::/3, excluding documentation/benchmark ranges.
  if (first < 0x2000 || first > 0x3fff) {
    return true;
  }

  if (first === 0x2001 && second === 0x0db8) {
    return true;
  }

  if (first === 0x2001 && second === 0x0000) {
    return true;
  }

  return false;
}

export function isBlockedDiscoveryAddress(address: string): boolean {
  const family = isIP(normalizeHostname(address));

  if (family === 4) {
    return isBlockedIpv4(address);
  }

  if (family === 6) {
    return isBlockedIpv6(address);
  }

  return true;
}

function isBlockedHostname(hostname: string): boolean {
  if (
    hostname === "localhost" ||
    hostname.length === 0 ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    return true;
  }

  return isIP(hostname) !== 0;
}

export async function assertAllowedDiscoveryUrl(
  input: string,
  options: DiscoveryUrlOptions = {},
): Promise<DiscoveryUrlCheck> {
  let parsed: URL;

  try {
    parsed = new URL(input);
  } catch {
    throw new DiscoveryError("discovery_url_invalid", "Discovery URL is invalid.");
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.hostname.length === 0
  ) {
    throw new DiscoveryError(
      "discovery_url_invalid",
      "Discovery URL must be HTTPS without credentials.",
    );
  }

  const hostname = normalizeHostname(parsed.hostname);

  if (isBlockedHostname(hostname)) {
    throw new DiscoveryError("discovery_ssrf_blocked", "Discovery host is not allowed.");
  }

  if (!isDiscoveryHostAllowed(hostname, options.allowedHosts)) {
    throw new DiscoveryError(
      "discovery_host_not_allowed",
      "Discovery host is not in the allowlist.",
    );
  }

  let resolved: DiscoveryDnsAddress[];

  try {
    resolved = await (options.lookup ?? DEFAULT_LOOKUP)(hostname);
  } catch {
    throw new DiscoveryError("discovery_url_invalid", "Discovery host could not be resolved.");
  }

  if (resolved.length === 0) {
    throw new DiscoveryError("discovery_url_invalid", "Discovery host could not be resolved.");
  }

  if (resolved.some((entry) => isBlockedDiscoveryAddress(entry.address))) {
    throw new DiscoveryError(
      "discovery_ssrf_blocked",
      "Discovery host resolved to a blocked address.",
    );
  }

  return {
    url: parsed.toString(),
    hostname,
    addresses: [...new Set(resolved.map((entry) => entry.address))],
  };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ALLOWED_CONTENT_TYPES = new Set(["text/html", "text/plain"]);

export function createGuardedDiscoveryFetcher(
  options: DiscoveryFetcherOptions = {},
): DiscoveryPageFetcher {
  const fetchImpl = options.fetchImpl ?? fetch;
  const lookup = options.lookup ?? DEFAULT_LOOKUP;
  const allowedHosts = options.allowedHosts;
  const maxRedirects = options.maxRedirects ?? 3;
  const maxBytes = options.maxBytes ?? 1_048_576;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const now = options.now ?? (() => new Date());

  return {
    async fetchPage(url) {
      let currentUrl = url;

      for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
        const checked = await assertAllowedDiscoveryUrl(currentUrl, {
          lookup,
          ...(allowedHosts === undefined ? {} : { allowedHosts }),
        });
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new DiscoveryError("discovery_timeout", "Discovery request timed out."));
          }, timeoutMs);
        });

        try {
          const response = await Promise.race([
            fetchImpl(checked.url, {
              method: "GET",
              redirect: "manual",
              signal: controller.signal,
              headers: { accept: "text/html,text/plain;q=0.9" },
            }),
            timeoutPromise,
          ]);

          if (REDIRECT_STATUSES.has(response.status)) {
            const location = response.headers.get("location");

            if (location === null || location.trim().length === 0) {
              throw new DiscoveryError("discovery_fetch_failed", "Discovery redirect is invalid.");
            }

            if (redirects >= maxRedirects) {
              throw new DiscoveryError(
                "discovery_too_many_redirects",
                "Discovery redirect limit was exceeded.",
              );
            }

            try {
              currentUrl = new URL(location, checked.url).toString();
            } catch {
              throw new DiscoveryError(
                "discovery_url_invalid",
                "Discovery redirect URL is invalid.",
              );
            }

            continue;
          }

          if (!response.ok) {
            throw new DiscoveryError(
              "discovery_fetch_failed",
              "Discovery page could not be fetched.",
            );
          }

          const contentTypeHeader = response.headers.get("content-type") ?? "";
          const contentType = (contentTypeHeader.split(";")[0] ?? "").trim().toLowerCase();

          if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
            throw new DiscoveryError(
              "discovery_unsupported_content_type",
              "Discovery page content type is unsupported.",
            );
          }

          const contentLength = response.headers.get("content-length");

          if (contentLength !== null && Number(contentLength) > maxBytes) {
            throw new DiscoveryError(
              "discovery_response_too_large",
              "Discovery page exceeds the size limit.",
            );
          }

          const buffer = await Promise.race([response.arrayBuffer(), timeoutPromise]);

          if (buffer.byteLength > maxBytes) {
            throw new DiscoveryError(
              "discovery_response_too_large",
              "Discovery page exceeds the size limit.",
            );
          }

          const text = new TextDecoder("utf-8").decode(buffer);

          return {
            requestedUrl: url,
            finalUrl: checked.url,
            status: response.status,
            contentType,
            text,
            sha256: sha256Hex(text),
            fetchedAt: now().toISOString(),
          };
        } catch (error) {
          if (error instanceof DiscoveryError) {
            throw error;
          }

          if (controller.signal.aborted) {
            throw new DiscoveryError("discovery_timeout", "Discovery request timed out.");
          }

          throw new DiscoveryError(
            "discovery_fetch_failed",
            "Discovery page could not be fetched.",
          );
        } finally {
          if (timer !== undefined) {
            clearTimeout(timer);
          }
        }
      }

      throw new DiscoveryError(
        "discovery_too_many_redirects",
        "Discovery redirect limit was exceeded.",
      );
    },
  };
}
