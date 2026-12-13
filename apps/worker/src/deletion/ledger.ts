import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { CustomerId, DeletionRequestId } from "@formpilot/shared/domain-ids";
import type { DeletionLedger, DeletionLedgerEntry } from "./types.js";

type RecordedLine = {
  type: "recorded";
  customerId: CustomerId;
  requestId: DeletionRequestId;
  requestedAt: string;
  deadlineAt: string;
  recordedAt: string;
};

type PurgedLine = {
  type: "purged";
  customerId: CustomerId;
  requestId: DeletionRequestId;
  purgedAt: string;
};

type LedgerLine = RecordedLine | PurgedLine;

/**
 * Append-only deletion ledger stored outside the database being restored.
 * Replaying this file after a restore lets the application re-block and purge
 * deleted customers before serving traffic.
 */
export class JsonlDeletionLedger implements DeletionLedger {
  constructor(
    private readonly path: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async record(input: {
    customerId: CustomerId;
    requestId: DeletionRequestId;
    requestedAt: string;
    deadlineAt: string;
  }): Promise<DeletionLedgerEntry> {
    const existing = await this.get(input.customerId);

    if (existing !== undefined) {
      return existing;
    }

    const line: RecordedLine = {
      type: "recorded",
      customerId: input.customerId,
      requestId: input.requestId,
      requestedAt: input.requestedAt,
      deadlineAt: input.deadlineAt,
      recordedAt: this.now().toISOString(),
    };
    await this.append(line);

    return lineToEntry(line);
  }

  async markPurged(input: {
    customerId: CustomerId;
    requestId: DeletionRequestId;
    purgedAt: string;
  }): Promise<void> {
    const existing = await this.get(input.customerId);

    if (existing === undefined || existing.requestId !== input.requestId) {
      throw new Error("Deletion ledger entry was not found for purge.");
    }

    if (existing.state === "purged") {
      return;
    }

    await this.append({
      type: "purged",
      customerId: input.customerId,
      requestId: input.requestId,
      purgedAt: input.purgedAt,
    });
  }

  async get(customerId: CustomerId): Promise<DeletionLedgerEntry | undefined> {
    const entries = await this.readAll();
    return entries.find((entry) => entry.customerId === customerId);
  }

  async list(): Promise<DeletionLedgerEntry[]> {
    return this.readAll();
  }

  private async append(line: LedgerLine): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, `${JSON.stringify(line)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  private async readAll(): Promise<DeletionLedgerEntry[]> {
    let content: string;

    try {
      content = await readFile(this.path, "utf8");
    } catch (error) {
      if (isMissingFile(error)) {
        return [];
      }

      throw error;
    }

    const entries = new Map<string, DeletionLedgerEntry>();
    const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);

    for (const [index, line] of lines.entries()) {
      let parsed: unknown;

      try {
        parsed = JSON.parse(line);
      } catch {
        throw new Error(`Deletion ledger line ${index + 1} is not valid JSON.`);
      }

      if (!isLedgerLine(parsed)) {
        throw new Error(`Deletion ledger line ${index + 1} is not a valid ledger record.`);
      }

      if (parsed.type === "recorded") {
        entries.set(parsed.customerId, lineToEntry(parsed));
        continue;
      }

      const existing = entries.get(parsed.customerId);

      if (existing !== undefined && existing.requestId === parsed.requestId) {
        entries.set(parsed.customerId, {
          ...existing,
          state: "purged",
          purgedAt: parsed.purgedAt,
        });
      }
    }

    return [...entries.values()];
  }
}

function lineToEntry(line: RecordedLine): DeletionLedgerEntry {
  return {
    customerId: line.customerId,
    requestId: line.requestId,
    requestedAt: line.requestedAt,
    deadlineAt: line.deadlineAt,
    state: "recorded",
    recordedAt: line.recordedAt,
  };
}

function isLedgerLine(value: unknown): value is LedgerLine {
  if (value === null || typeof value !== "object") {
    return false;
  }

  const record = value as Record<string, unknown>;

  if (record.type === "recorded") {
    return (
      typeof record.customerId === "string" &&
      typeof record.requestId === "string" &&
      typeof record.requestedAt === "string" &&
      typeof record.deadlineAt === "string" &&
      typeof record.recordedAt === "string"
    );
  }

  if (record.type === "purged") {
    return (
      typeof record.customerId === "string" &&
      typeof record.requestId === "string" &&
      typeof record.purgedAt === "string"
    );
  }

  return false;
}

function isMissingFile(error: unknown): boolean {
  return (
    error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}
