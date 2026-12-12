import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const workspace = readFileSync(resolve(root, "pnpm-workspace.yaml"), "utf8");
const rootPackage = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));

const requiredPackages = [
  { path: "apps/web/package.json", name: "@formpilot/web" },
  { path: "apps/api/package.json", name: "@formpilot/api" },
  { path: "packages/shared/package.json", name: "@formpilot/shared" },
  { path: "packages/config/package.json", name: "@formpilot/config" },
  { path: "packages/testing/package.json", name: "@formpilot/testing" },
];

const errors = [];

if (!workspace.includes("apps/*") || !workspace.includes("packages/*")) {
  errors.push("pnpm-workspace.yaml must include apps/* and packages/*");
}

if (rootPackage.packageManager !== "pnpm@12.27.0") {
  errors.push("root packageManager must be pnpm@12.27.0");
}

if (rootPackage.engines?.node !== "26.x") {
  errors.push("root engines.node must be 26.x");
}

for (const expected of requiredPackages) {
  const packageJson = JSON.parse(readFileSync(resolve(root, expected.path), "utf8"));
  if (packageJson.name !== expected.name) {
    errors.push(`${expected.path} name must be ${expected.name}`);
  }
}

for (const forbidden of ["apps/worker"]) {
  try {
    readFileSync(resolve(root, forbidden, "package.json"), "utf8");
    errors.push(`${forbidden} must not exist during Gate 2`);
  } catch {
    // Expected: unauthorized worker package does not exist.
  }
}

if (errors.length > 0) {
  console.error("Workspace verification failed:");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(
  "Workspace verification passed: @formpilot/web, @formpilot/api, @formpilot/shared, @formpilot/config, @formpilot/testing",
);
