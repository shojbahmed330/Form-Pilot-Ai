import { parseWebEnv } from "@formpilot/shared/env/web";

export const appEnv = parseWebEnv(import.meta.env as unknown as Record<string, unknown>);

export { assertBrowserSafeEnv, parseWebEnv as parseAppEnv } from "@formpilot/shared/env/web";
