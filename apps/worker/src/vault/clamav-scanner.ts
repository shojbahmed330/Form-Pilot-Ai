import { execFile } from "node:child_process";

export type VaultScanStatus = "clean" | "suspicious" | "malicious" | "error";

export type VaultScanResult = {
  status: VaultScanStatus;
  engine: string;
  checkedAt: string;
};

export type ScanCommandResult = {
  exitCode: number | null;
  timedOut: boolean;
};

export type ScanCommandRunner = (input: {
  filePath: string;
  timeoutMs: number;
}) => Promise<ScanCommandResult>;

export type DocumentScanner = {
  engine: string;
  scan(input: { filePath: string; timeoutMs: number }): Promise<VaultScanResult>;
};

export const CLAMAV_ENGINE = "clamav";

/**
 * ClamAV exit codes: 0 = no virus found, 1 = virus found, 2 = error.
 * Timeouts and unknown codes fail closed as "error"; the file stays unavailable.
 */
export function classifyClamAvResult(result: ScanCommandResult): VaultScanStatus {
  if (result.timedOut) return "error";
  if (result.exitCode === 0) return "clean";
  if (result.exitCode === 1) return "malicious";
  return "error";
}

export function createClamAvRunner(
  binary = "clamscan",
  options: { databaseDir?: string } = {},
): ScanCommandRunner {
  const databaseDir = options.databaseDir ?? process.env.VAULT_CLAMAV_DB_DIR ?? "/var/lib/clamav";

  return ({ filePath, timeoutMs }) =>
    new Promise((resolve) => {
      execFile(
        binary,
        ["--no-summary", "--infected", "--database", databaseDir, filePath],
        {
          timeout: timeoutMs,
          windowsHide: true,
          maxBuffer: 1024 * 1024,
          // ClamAV refuses to scan as root; the container runs as `node`.
          env: { ...process.env, LANG: "C", LC_ALL: "C" },
        },
        (error) => {
          if (error === null) {
            resolve({ exitCode: 0, timedOut: false });
            return;
          }

          const failure = error as NodeJS.ErrnoException & {
            killed?: boolean;
            signal?: string;
          };
          const exitCode = typeof failure.code === "number" ? failure.code : null;
          const timedOut =
            failure.code === "ETIMEDOUT" || failure.killed === true || failure.signal === "SIGTERM";

          resolve({ exitCode, timedOut });
        },
      );
    });
}

export function createClamAvDocumentScanner(
  options: {
    runner?: ScanCommandRunner;
    now?: () => Date;
    engine?: string;
  } = {},
): DocumentScanner {
  const runner = options.runner ?? createClamAvRunner();
  const now = options.now ?? (() => new Date());
  const engine = options.engine ?? CLAMAV_ENGINE;

  return {
    engine,
    async scan({ filePath, timeoutMs }) {
      const checkedAt = now().toISOString();

      try {
        const result = await runner({ filePath, timeoutMs });
        return {
          status: classifyClamAvResult(result),
          engine,
          checkedAt,
        };
      } catch {
        // Never surface file paths or scanner stderr; fail closed.
        return {
          status: "error",
          engine,
          checkedAt,
        };
      }
    },
  };
}
