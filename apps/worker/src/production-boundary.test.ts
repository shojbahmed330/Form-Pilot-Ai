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

  it("keeps the browser entrypoint health-only and wires the AI worker runtime", () => {
    const aiMain = read("./ai/main.ts");

    expect(aiMain).toContain("createAiWorkerConfig");
    expect(aiMain).toContain("createAiWorkerRuntime");
    expect(aiMain).not.toContain('mode: "health-only"');
    expect(aiMain).not.toContain("../testing/");
    expect(read("./browser/main.ts")).toContain('mode: "health-only"');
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

  it("keeps the browser submission driver fail-closed without Playwright", () => {
    const submissionWorker = read("./browser/submission-worker.ts");

    expect(submissionWorker).toContain("createDisabledBrowserSiteDriver");
    expect(submissionWorker).toContain("browser_runtime_unavailable");
    expect(submissionWorker).not.toContain("../testing/");
    expect(submissionWorker).not.toContain("playwright");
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
