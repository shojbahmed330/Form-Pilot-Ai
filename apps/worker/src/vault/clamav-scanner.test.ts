import { describe, expect, it } from "vitest";
import {
  classifyClamAvResult,
  createClamAvDocumentScanner,
  type ScanCommandRunner,
} from "./clamav-scanner.js";

describe("clamav scan classification", () => {
  it("maps exit 0 to clean", () => {
    expect(classifyClamAvResult({ exitCode: 0, timedOut: false })).toBe("clean");
  });

  it("maps exit 1 to malicious", () => {
    expect(classifyClamAvResult({ exitCode: 1, timedOut: false })).toBe("malicious");
  });

  it("maps other exit codes and timeouts to fail-closed error", () => {
    expect(classifyClamAvResult({ exitCode: 2, timedOut: false })).toBe("error");
    expect(classifyClamAvResult({ exitCode: null, timedOut: false })).toBe("error");
    expect(classifyClamAvResult({ exitCode: 0, timedOut: true })).toBe("error");
  });

  it("returns clean result with engine and timestamp for clean scans", async () => {
    const runner: ScanCommandRunner = async () => ({ exitCode: 0, timedOut: false });
    const scanner = createClamAvDocumentScanner({
      runner,
      now: () => new Date("2026-12-15T10:00:00.000Z"),
    });

    const result = await scanner.scan({ filePath: "/tmp/x.pdf", timeoutMs: 1000 });

    expect(result).toEqual({
      status: "clean",
      engine: "clamav",
      checkedAt: "2026-12-15T10:00:00.000Z",
    });
  });

  it("fails closed when command runner throws", async () => {
    const runner: ScanCommandRunner = async () => {
      throw new Error("secret file path");
    };
    const scanner = createClamAvDocumentScanner({
      runner,
      now: () => new Date("2026-12-15T10:00:00.000Z"),
    });

    const result = await scanner.scan({ filePath: "/tmp/x.pdf", timeoutMs: 1000 });

    expect(result).toEqual({
      status: "error",
      engine: "clamav",
      checkedAt: "2026-12-15T10:00:00.000Z",
    });
    expect(JSON.stringify(result)).not.toContain("secret file path");
  });
});
