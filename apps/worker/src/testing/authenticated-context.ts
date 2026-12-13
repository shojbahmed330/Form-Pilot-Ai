import type { AuthenticatedJobContextData } from "@formpilot/shared/jobs";
import type { AuthenticatedJobContext } from "../runtime/authenticated-context.js";

export type TestAuthenticatedContextBoundary = {
  boundary: {
    load(input: {
      jobId: string;
      tenantId: string;
      workerId: string;
      instanceId: string;
      leaseId: string;
    }): Promise<AuthenticatedJobContext>;
  };
  authenticate(data: AuthenticatedJobContextData): Promise<AuthenticatedJobContext>;
};

const testAuthenticatedContexts = new WeakSet<object>();

export function isTestAuthenticatedContext(value: unknown): value is AuthenticatedJobContext {
  return typeof value === "object" && value !== null && testAuthenticatedContexts.has(value);
}

export function createTestAuthenticatedContextBoundary(): TestAuthenticatedContextBoundary {
  let nextData: AuthenticatedJobContextData | undefined;

  const boundary = {
    async load(): Promise<AuthenticatedJobContext> {
      if (nextData === undefined) {
        throw new Error("No test authenticated context data was provided.");
      }

      const context = deepFreeze(structuredClone(nextData)) as AuthenticatedJobContext;
      testAuthenticatedContexts.add(context);

      return context;
    },
  };

  return {
    boundary,
    async authenticate(data) {
      nextData = data;
      return boundary.load();
    },
  };
}

function deepFreeze<T>(value: T): T {
  if (Array.isArray(value)) {
    for (const entry of value) {
      deepFreeze(entry);
    }

    return Object.freeze(value) as T;
  }

  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;

    for (const entry of Object.values(record)) {
      deepFreeze(entry);
    }

    return Object.freeze(record) as T;
  }

  return value;
}
