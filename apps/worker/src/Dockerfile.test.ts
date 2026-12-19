import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type WorkerDockerfile = "Dockerfile.ai" | "Dockerfile.browser" | "Dockerfile.vault";

const ALL_DOCKERFILES: readonly WorkerDockerfile[] = [
  "Dockerfile.ai",
  "Dockerfile.browser",
  "Dockerfile.vault",
];

function readDockerfile(name: WorkerDockerfile): string {
  return readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
}

describe("worker Dockerfiles", () => {
  it("runs every runtime as a non-root user", () => {
    for (const name of ALL_DOCKERFILES) {
      expect(readDockerfile(name)).toContain("USER node");
    }
  });

  it("uses readiness for container health checks", () => {
    for (const name of ALL_DOCKERFILES) {
      const dockerfile = readDockerfile(name);
      expect(dockerfile).toContain("HEALTHCHECK");
      expect(dockerfile).toContain("/ready");
      expect(dockerfile).not.toContain("/health");
    }
  });

  it("does not bake a shared worker identity into the image", () => {
    for (const name of ALL_DOCKERFILES) {
      const dockerfile = readDockerfile(name);
      expect(dockerfile).not.toContain("ENV WORKER_ID=");
      expect(dockerfile).not.toContain("ENV VAULT_WORKER_ID=");
    }
  });

  it("uses the isolated entrypoints", () => {
    expect(readDockerfile("Dockerfile.ai")).toContain('CMD ["node", "dist/ai/main.js"]');
    expect(readDockerfile("Dockerfile.browser")).toContain('CMD ["node", "dist/browser/main.js"]');
    expect(readDockerfile("Dockerfile.vault")).toContain('CMD ["node", "dist/vault/main.js"]');
  });

  it("installs ClamAV only in the vault runtime", () => {
    expect(readDockerfile("Dockerfile.vault").toLowerCase()).toContain("clamav");
    expect(readDockerfile("Dockerfile.ai").toLowerCase()).not.toContain("clamav");
    expect(readDockerfile("Dockerfile.browser").toLowerCase()).not.toContain("clamav");
  });

  it("keeps vault temp files outside the application directory", () => {
    const dockerfile = readDockerfile("Dockerfile.vault");

    expect(dockerfile).toContain("VAULT_SCAN_TEMP_DIR=/tmp/vault-scan");
    expect(dockerfile).toContain("VAULT_HEALTH_PORT=3004");
  });

  it("installs approved Playwright only in the browser image and keeps queue/client packages out", () => {
    for (const name of ALL_DOCKERFILES) {
      const dockerfile = readDockerfile(name).toLowerCase();
      expect(dockerfile).not.toContain("pg-boss");
      expect(dockerfile).not.toContain("supabase");

      if (name === "Dockerfile.browser") {
        expect(dockerfile).toContain("playwright install --with-deps chromium");
        expect(dockerfile).toContain("playwright_browsers_path=/ms-playwright");
        expect(dockerfile).toContain("chmod -r a+rx /ms-playwright");
      } else {
        expect(dockerfile).not.toContain("playwright");
      }
    }
  });
});
