import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const envPath = resolve(process.cwd(), ".env.example");
const content = readFileSync(envPath, "utf8");
const forbiddenPatterns = [/SERVICE_ROLE/i, /SECRET/i, /PRIVATE_KEY/i, /API_KEY/i];
const violations = [];

for (const line of content.split(/\r?\n/)) {
  const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/);
  if (!match) continue;
  const key = match[1];
  if (!key.startsWith("VITE_")) continue;
  if (forbiddenPatterns.some((pattern) => pattern.test(key))) {
    violations.push(key);
  }
}

if (violations.length > 0) {
  console.error("Unsafe VITE_ variables found in .env.example:");
  for (const key of violations) console.error(`- ${key}`);
  process.exit(1);
}

console.log("Environment example check passed: no server-secret-like VITE_ variables.");
