import type { AuthenticatedJobContextData } from "@formpilot/shared/jobs";

declare const authenticatedContextBrand: unique symbol;

/**
 * A context object issued by an authenticated-context boundary.
 *
 * The symbol is type-only; runtime authentication is enforced by the private
 * WeakSet below. A plain object cast to this type is still rejected.
 *
 * Production context issuance is intentionally unavailable in Gate 3. A real
 * authenticated API adapter must be separately implemented and reviewed before
 * any object can be registered.
 */
export type AuthenticatedJobContext = Readonly<AuthenticatedJobContextData> & {
  readonly [authenticatedContextBrand]: true;
};

export type AuthenticatedContextBoundary = {
  load(input: {
    jobId: string;
    tenantId: string;
    workerId: string;
    instanceId: string;
    leaseId: string;
  }): Promise<AuthenticatedJobContext>;
};

const authenticatedContexts = new WeakSet<object>();

export function isAuthenticatedJobContext(value: unknown): value is AuthenticatedJobContext {
  return typeof value === "object" && value !== null && authenticatedContexts.has(value);
}
