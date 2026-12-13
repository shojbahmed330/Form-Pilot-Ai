import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function readDockerfile(name: "Dockerfile.ai" | "Dockerfile.browser"): string {
  return readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
}

describe("worker Dockerfiles", () => {
  it("runs the runtime as a non-root user", () => {
    expect(readDockerfile("Dockerfile.ai")).toContain("USER node");
    expect(readDockerfile("Dockerfile.browser")).toContain("USER node");
  });

  it("uses readiness for container health checks", () => {
    for (const name of ["Dockerfile.ai", "Dockerfile.browser"] as const) {
      const dockerfile = readDockerfile(name);
      expect(dockerfile).toContain("HEALTHCHECK");
      expect(dockerfile).toContain("/ready");
      expect(dockerfile).not.toContain("/health");
    }
  });

  it("does not bake a shared worker identity into the image", () => {
    for (const name of ["Dockerfile.ai", "Dockerfile.browser"] as const) {
      expect(readDockerfile(name)).not.toContain("ENV WORKER_ID=");
    }
  });

  it("uses the isolated entrypoints", () => {
    expect(readDockerfile("Dockerfile.ai")).toContain('CMD ["node", "dist/ai/main.js"]');
    expect(readDockerfile("Dockerfile.browser")).toContain('CMD ["node", "dist/browser/main.js"]');
  });

  it("does not install forbidden automation or queue packages", () => {
    for (const name of ["Dockerfile.ai", "Dockerfile.browser"] as const) {
      const dockerfile = readDockerfile(name).toLowerCase();
      expect(dockerfile).not.toContain("playwright");
      expect(dockerfile).not.toContain("pg-boss");
      expect(dockerfile).not.toContain("supabase");
    }
  });
});
