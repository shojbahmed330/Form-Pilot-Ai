import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as jobToken from "./runtime/job-token";
import * as jobTokenCore from "./runtime/job-token-core";

function read(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

function listFiles(directory: URL, prefix = ""): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relative = `${prefix}${entry.name}`;

    if (entry.isDirectory()) {
      return listFiles(new URL(`${entry.name}/`, directory), `${relative}/`);
    }

    return [relative];
  });
}

describe("production boundary", () => {
  it("excludes test-only context helpers from the production build", () => {
    const tsconfig = read("../tsconfig.build.json");

    expect(tsconfig).toContain('"src/testing/**"');
  });

  it("wires the AI and browser worker runtimes with fail-closed defaults", () => {
    const aiMain = read("./ai/main.ts");
    const browserMain = read("./browser/main.ts");
    const browserBootstrap = read("./browser/bootstrap.ts");

    expect(aiMain).toContain("createAiWorkerConfig");
    expect(aiMain).toContain("createAiWorkerRuntime");
    expect(aiMain).not.toContain('mode: "health-only"');
    expect(aiMain).not.toContain("../testing/");
    expect(browserMain).toContain("createBrowserWorkerConfig");
    expect(browserMain).toContain("createBrowserWorkerRuntime");
    expect(browserMain).toContain("parseBrowserRuntimeConfig");
    expect(browserMain).not.toContain('mode: "health-only"');
    expect(browserMain).not.toContain("../testing/");
    expect(browserBootstrap).toContain("unavailableQueue");
    expect(browserBootstrap).toContain("api_mediated_queue_not_configured");
    expect(browserBootstrap).not.toContain("../testing/");
  });

  it("keeps AI production defaults fail-closed and provider-disabled", () => {
    const bootstrap = read("./ai/bootstrap.ts");
    const provider = read("./ai/provider.ts");

    expect(bootstrap).toContain("createDisabledAiProviderAdapter");
    expect(bootstrap).toContain("createUnavailableJobQueue");
    expect(bootstrap).not.toContain("../testing/");
    expect(provider).toContain("enabled: false");
    expect(provider).not.toContain("fetch(");
  });

  it("keeps the browser submission port separate from the approved Playwright driver", () => {
    const submissionWorker = read("./browser/submission-worker.ts");
    const playwrightDriver = read("./browser/playwright-driver.ts");

    expect(submissionWorker).toContain("createDisabledBrowserSiteDriver");
    expect(submissionWorker).toContain("browser_runtime_unavailable");
    expect(submissionWorker).not.toContain("../testing/");
    expect(submissionWorker).not.toContain('from "playwright"');
    expect(submissionWorker).not.toContain("chromium.launch");
    expect(playwrightDriver).toContain('from "playwright"');
    expect(playwrightDriver).toContain("chromium.launch");
    expect(playwrightDriver).toContain("browser.newContext");
    expect(playwrightDriver).toContain('context.route("**/*"');
    expect(playwrightDriver).toContain("isBrowserNavigationAllowed");
    expect(playwrightDriver).toContain("domcontentloaded");
    expect(playwrightDriver).not.toContain("launchPersistentContext");
    expect(playwrightDriver).not.toContain("--no-sandbox");
    expect(playwrightDriver).not.toContain("../testing/");
  });

  it("runs the vault scanner through the parsed environment and runtime", () => {
    const main = read("./vault/main.ts");

    expect(main).toContain("parseVaultWorkerEnv");
    expect(main).toContain("createVaultScanRuntime");
    expect(main).not.toContain("../testing/");
  });

  it("does not import test-only context helpers from runtime source", () => {
    expect(read("./runtime/start-worker.ts")).not.toContain("../testing/");
    expect(read("./runtime/job-token.ts")).not.toContain("../testing/");
    expect(read("./runtime/job-token-core.ts")).not.toContain("../testing/");
    expect(read("./runtime/job-token-core.ts")).not.toContain("InMemoryJtiReplayStore");
    expect(read("./runtime/authenticated-context.ts")).not.toContain(
      "createAuthenticatedContextBoundary",
    );
    expect(read("./runtime/authenticated-context.ts")).not.toContain(
      "AuthenticatedContextProvider",
    );
  });

  it("keeps test-only context and replay fixtures in testing modules", () => {
    expect(existsSync(new URL("./testing/authenticated-context.ts", import.meta.url))).toBe(true);
    expect(existsSync(new URL("./testing/in-memory-jti-replay-store.ts", import.meta.url))).toBe(
      true,
    );
    expect(existsSync(new URL("./testing/test-job-token.ts", import.meta.url))).toBe(false);
  });

  it("does not expose a verifier core with caller-controlled authentication policy", () => {
    expect("createJobTokenVerifierCore" in jobTokenCore).toBe(false);
    expect("createJobTokenVerifier" in jobTokenCore).toBe(true);
    expect("createJobTokenVerifierCore" in jobToken).toBe(false);
    expect(jobToken.createJobTokenVerifier.length).toBe(1);
  });

  it("keeps the in-memory queue under src/testing", () => {
    expect(existsSync(new URL("./testing/in-memory-queue.ts", import.meta.url))).toBe(true);
    expect(existsSync(new URL("./queue/in-memory-queue.ts", import.meta.url))).toBe(false);
  });

  const distUrl = new URL("../dist/", import.meta.url);
  const hasDist = existsSync(distUrl);

  it.skipIf(!hasDist)(
    "production dist contains no test-only modules or authentication-policy bypass",
    async () => {
      const files = listFiles(distUrl);

      expect(files.some((file) => file.includes("testing"))).toBe(false);
      expect(files.some((file) => file.includes("in-memory-queue"))).toBe(false);

      const core = await import(new URL("runtime/job-token-core.js", distUrl).href);

      expect("createJobTokenVerifierCore" in core).toBe(false);
      expect("createJobTokenVerifier" in core).toBe(true);

      for (const file of files.filter((entry) => entry.endsWith(".js"))) {
        const content = readFileSync(new URL(file, distUrl), "utf8");

        expect(content).not.toMatch(/from\s+["'][^"']*testing\//);
        expect(content).not.toContain("in-memory-queue");
        expect(content).not.toContain("createJobTokenVerifierCore");
        expect(content).not.toContain("allowTestProviders");
      }
    },
  );
});
