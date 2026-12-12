import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const FORBIDDEN_VITE_KEY_PATTERNS = [
  /SERVICE_ROLE/i,
  /SECRET/i,
  /PRIVATE_KEY/i,
  /API_KEY/i,
  /DATABASE_URL/i,
  /JOB_TOKEN/i,
];

export function findUnsafeViteKeys(keys) {
  return keys.filter(
    (key) =>
      key.startsWith("VITE_") && FORBIDDEN_VITE_KEY_PATTERNS.some((pattern) => pattern.test(key)),
  );
}

export function parseEnvKeys(content) {
  const keys = [];
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/);
    if (match) keys.push(match[1]);
  }
  return keys;
}

function collectKeys(cwd) {
  const keys = Object.keys(process.env);
  for (const file of [".env", ".env.local", ".env.development", ".env.test", ".env.production"]) {
    const path = resolve(cwd, file);
    if (existsSync(path)) keys.push(...parseEnvKeys(readFileSync(path, "utf8")));
  }
  return keys;
}

function main() {
  const unsafe = [...new Set(findUnsafeViteKeys(collectKeys(process.cwd())))];
  if (unsafe.length > 0) {
    console.error("Unsafe VITE_ environment variable names detected before build:");
    for (const key of unsafe) console.error(`- ${key}`);
    process.exit(1);
  }
  console.log("Build-time VITE environment check passed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
