import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL(".", import.meta.url));

/**
 * Tests always resolve the shared workspace package to source. Production Node
 * exports still resolve to packages/shared/dist after the build.
 */
export const sharedSourceAliases = [
  {
    find: /^@formpilot\/shared$/,
    replacement: `${repoRoot}packages/shared/src/index.ts`,
  },
  {
    find: /^@formpilot\/shared\/(.*)$/,
    replacement: `${repoRoot}packages/shared/src/$1.ts`,
  },
];
