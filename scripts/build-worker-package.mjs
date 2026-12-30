// Builds the distributable FormPilot Browser Worker package (zip) for shop PCs.
// No secrets are included: .env, .run and logs are never staged.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const versionArg = process.argv.indexOf("--version");
const VERSION =
  versionArg > 0 && process.argv[versionArg + 1] ? process.argv[versionArg + 1] : "1.0.0";
// Keep the extracted folder name constant so a newer zip can be extracted over
// the previous installation without losing .env, token, .run or logs.
const packageFolderName = "FormPilot-Browser-Worker";
const packageName = `${packageFolderName}-${VERSION}`;
const releaseDir = path.join(repoRoot, "release");
const stagingDir = path.join(releaseDir, packageFolderName);
const zipPath = path.join(releaseDir, `${packageName}.zip`);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: "inherit",
    shell: process.platform === "win32" && args === undefined,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}`);
  }
}

function runPnpm(args) {
  const result = spawnSync("pnpm", args, {
    cwd: repoRoot,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`pnpm ${args.join(" ")} failed (${result.status})`);
}

function resolvePackageDir(fromDir, name) {
  try {
    const req = createRequire(path.join(fromDir, "package.json"));
    const pkgJson = req.resolve(`${name}/package.json`);
    return path.dirname(realpathSync(pkgJson));
  } catch {
    // Fall back to pnpm virtual store scanning.
  }
  const pnpmStore = path.join(repoRoot, "node_modules", ".pnpm");
  if (existsSync(pnpmStore)) {
    const prefix = `${name.replace("/", "+")}@`;
    const match = readdirSync(pnpmStore).find((entry) => entry.startsWith(prefix));
    if (match) {
      const candidate = path.join(pnpmStore, match, "node_modules", ...name.split("/"));
      if (existsSync(path.join(candidate, "package.json"))) return realpathSync(candidate);
    }
  }
  throw new Error(`Cannot locate production package: ${name}`);
}

function copyNodePackage(packageDir, nodeName) {
  const destination = path.join(stagingDir, "app", "node_modules", ...nodeName.split("/"));
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(packageDir, destination, { recursive: true, dereference: true });
  return destination;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function main() {
  console.log(`Building ${packageName} ...`);
  runPnpm(["--filter", "@formpilot/shared", "build"]);
  runPnpm(["--filter", "@formpilot/worker", "build"]);

  mkdirSync(releaseDir, { recursive: true });
  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(stagingDir, { recursive: true });

  const templateDir = path.join(scriptDir, "windows-worker", "package");
  cpSync(templateDir, stagingDir, { recursive: true });

  // Windows PowerShell 5.1 needs a UTF-8 BOM to read Bengali text in .ps1 files.
  const toolsStaging = path.join(stagingDir, "tools");
  for (const entry of readdirSync(toolsStaging)) {
    if (!entry.toLowerCase().endsWith(".ps1")) continue;
    const filePath = path.join(toolsStaging, entry);
    const content = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    writeFileSync(filePath, `\uFEFF${content}`, "utf8");
  }

  const supervisorSource = path.join(scriptDir, "windows-worker", "browser-worker-supervisor.cjs");
  cpSync(supervisorSource, path.join(stagingDir, "browser-worker-supervisor.cjs"));

  const workerDist = path.join(repoRoot, "apps", "worker", "dist");
  for (const folder of ["browser", "runtime", "observability", "config"]) {
    const source = path.join(workerDist, folder);
    if (!existsSync(source)) throw new Error(`Missing worker build output: ${source}`);
    cpSync(source, path.join(stagingDir, "app", "dist", folder), { recursive: true });
  }

  writeFileSync(
    path.join(stagingDir, "app", "package.json"),
    `${JSON.stringify(
      {
        name: "formpilot-browser-worker-runtime",
        private: true,
        version: VERSION,
        type: "module",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  // @formpilot/shared: local workspace package (package.json + built dist only).
  const sharedSource = path.join(repoRoot, "packages", "shared");
  const sharedDest = path.join(stagingDir, "app", "node_modules", "@formpilot", "shared");
  mkdirSync(sharedDest, { recursive: true });
  cpSync(path.join(sharedSource, "package.json"), path.join(sharedDest, "package.json"));
  cpSync(path.join(sharedSource, "dist"), path.join(sharedDest, "dist"), { recursive: true });

  // Runtime dependencies of the browser worker (small, no docs/dev deps).
  const workerDir = path.join(repoRoot, "apps", "worker");
  const playwrightDir = resolvePackageDir(workerDir, "playwright");
  copyNodePackage(resolvePackageDir(workerDir, "jose"), "jose");
  copyNodePackage(resolvePackageDir(workerDir, "ws"), "ws");
  copyNodePackage(playwrightDir, "playwright");
  copyNodePackage(resolvePackageDir(playwrightDir, "playwright-core"), "playwright-core");
  copyNodePackage(resolvePackageDir(sharedSource, "zod"), "zod");
  copyNodePackage(resolvePackageDir(sharedSource, "fflate"), "fflate");

  // Local playwright bin shim so `npx playwright install chromium` never hits the
  // network for the npm package itself.
  const binDir = path.join(stagingDir, "app", "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  writeFileSync(
    path.join(binDir, "playwright.cmd"),
    '@echo off\r\nnode "%~dp0\\..\\playwright\\cli.js" %*\r\n',
    "utf8",
  );

  // Remove any accidental non-package/runtime artifacts and prove no secrets.
  for (const forbidden of [".env", ".run", "logs"]) {
    rmSync(path.join(stagingDir, forbidden), { recursive: true, force: true });
  }
  writeFileSync(
    path.join(stagingDir, "version.txt"),
    `FormPilot Browser Worker ${VERSION}\n`,
    "utf8",
  );

  // Ensure the guide has the release version noted.
  const guidePath = path.join(stagingDir, "guide-bn.txt");
  const guide = readFileSync(guidePath, "utf8");
  if (!guide.includes(`সংস্করণ:`)) {
    writeFileSync(guidePath, `${guide.trimEnd()}\n\nসংস্করণ: ${VERSION}\n`, "utf8");
  }

  // Build zip with built-in bsdtar on Windows (falls back to PowerShell).
  rmSync(zipPath, { force: true });
  if (process.platform === "win32") {
    const tar = spawnSync(
      "tar.exe",
      ["-a", "-c", "-f", zipPath, "-C", releaseDir, packageFolderName],
      { stdio: "inherit" },
    );
    if (tar.error || tar.status !== 0) {
      throw new Error("tar.exe failed to create the zip archive");
    }
  } else {
    run("zip", ["-qr", zipPath, packageFolderName], { cwd: releaseDir, shell: false });
  }

  const zipSize = statSync(zipPath).size;
  const zipSha = await sha256File(zipPath);
  const sums = `${zipSha}  ${packageName}.zip\n`;
  writeFileSync(path.join(releaseDir, `${packageName}.zip.sha256`), sums, "utf8");
  console.log("\nPackage ready:");
  console.log(`  Folder : ${stagingDir}`);
  console.log(`  Zip    : ${zipPath}`);
  console.log(`  Size   : ${(zipSize / (1024 * 1024)).toFixed(2)} MB (${zipSize} bytes)`);
  console.log(`  SHA256 : ${zipSha}`);
}

main().catch((error) => {
  console.error(`Package build failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
