export type RelayListenConfig = {
  host: string;
  port: number;
  pathPrefix?: string;
};

/**
 * Parses the optional local/staging relay WSS listener configuration. Missing
 * host+port keeps the relay disabled (assisted kiosk remains available).
 */
export function parseRelayListenConfig(
  env: Record<string, string | undefined>,
): RelayListenConfig | undefined {
  const hostRaw = env.BROWSER_RELAY_LISTEN_HOST?.trim() ?? "";
  const portRaw = env.BROWSER_RELAY_LISTEN_PORT?.trim() ?? "";
  if (hostRaw.length === 0 && portRaw.length === 0) return undefined;
  if (hostRaw.length === 0 || portRaw.length === 0) {
    throw new Error(
      "BROWSER_RELAY_LISTEN_HOST and BROWSER_RELAY_LISTEN_PORT must be configured together.",
    );
  }
  if (hostRaw.length > 255 || /\s/.test(hostRaw) || /[\r\n]/.test(hostRaw)) {
    throw new Error("BROWSER_RELAY_LISTEN_HOST is invalid.");
  }
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("BROWSER_RELAY_LISTEN_PORT must be an integer between 1 and 65535.");
  }
  const pathPrefix = env.BROWSER_RELAY_PATH_PREFIX?.trim();
  if (
    pathPrefix !== undefined &&
    pathPrefix.length > 0 &&
    (!pathPrefix.startsWith("/") || pathPrefix.length > 100 || pathPrefix.includes(".."))
  ) {
    throw new Error("BROWSER_RELAY_PATH_PREFIX is invalid.");
  }
  return {
    host: hostRaw,
    port,
    ...(pathPrefix === undefined || pathPrefix.length === 0 ? {} : { pathPrefix }),
  };
}
