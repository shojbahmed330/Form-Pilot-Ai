import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const bundleRoot = resolve(root, "apps/web/dist");

const patterns = [
  /sk-[A-Za-z0-9]{10,}/,
  /gh[pousr]_[A-Za-z0-9]{10,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY-----/,
  /postgres:\/\/[^\s]+:[^\s]+@/,
  /SUPABASE_SERVICE_ROLE_KEY\s*=\s*[^\s#]+/,
  /SUPABASE_SERVICE_ROLE_KEY/,
  /QUEUE_DATABASE_URL/,
  /JOB_TOKEN_PUBLIC_KEY/,
  /AI_PROVIDER_API_KEY/,
];

const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

export function findBundleSecretHits(content) {
  const hits = [];

  for (const pattern of patterns) {
    if (pattern.test(content)) {
      hits.push(pattern.toString());
    }
  }

  for (const match of content.matchAll(JWT_PATTERN)) {
    const token = match[0];
    const parts = token.split(".");

    if (parts.length !== 3 || parts[1] === undefined) {
      hits.push("unparseable JWT");
      continue;
    }

    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));

      if (payload.role !== "anon") {
        hits.push(`JWT with role ${String(payload.role ?? "unknown")}`);
      }
    } catch {
      hits.push("unparseable JWT payload");
    }
  }

  return [...new Set(hits)];
}

function filesUnder(directory) {
  const files = [];
  for (const entry of readdirSync(directory)) {
    const fullPath = join(directory, entry);
    if (statSync(fullPath).isDirectory()) files.push(...filesUnder(fullPath));
    else files.push(fullPath);
  }
  return files;
}

function main() {
  if (!statSync(bundleRoot, { throwIfNoEntry: false })) {
    console.error("Bundle check failed: apps/web/dist does not exist. Run pnpm build first.");
    process.exit(1);
  }

  const hits = [];
  for (const file of filesUnder(bundleRoot)) {
    const content = readFileSync(file, "utf8");
    for (const hit of findBundleSecretHits(content)) {
      hits.push(`${file}: ${hit}`);
    }
  }

  if (hits.length > 0) {
    console.error("Bundle secret check failed:");
    for (const hit of hits) console.error(`- ${hit}`);
    process.exit(1);
  }

  console.log("Bundle secret check passed: no secret values found in apps/web/dist.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
