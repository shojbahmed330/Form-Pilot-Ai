import { createHmac } from "node:crypto";

/**
 * Provider-independent wake-up signal port for background workers.
 *
 * PostgreSQL `ai_worker_jobs` remains authoritative job state. A signal only
 * hints that a worker should wake up and poll; losing a signal never loses a
 * job, and duplicate signals are harmless because claims are lease-protected.
 */
export type JobSignal = {
  kind: "ai_job_enqueued";
  jobId: string;
  tenantId: string;
  jobType: "ai_extract" | "ai_map";
  enqueuedAt: string;
};

export type JobSignalPublisher = {
  publish(signal: JobSignal): Promise<void>;
};

export class NoopJobSignalPublisher implements JobSignalPublisher {
  async publish(signal: JobSignal): Promise<void> {
    void signal;
  }
}

export class InMemoryJobSignalPublisher implements JobSignalPublisher {
  readonly signals: JobSignal[] = [];

  async publish(signal: JobSignal): Promise<void> {
    this.signals.push({ ...signal });
  }
}

export type AzureServiceBusSignalConfig = {
  namespace: string;
  queueName: string;
  sharedAccessKeyName: string;
  sharedAccessKey: string;
  timeoutMs?: number;
};

export type AzureServiceBusSignalOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  sasTtlSeconds?: number;
};

const AZURE_SIGNAL_PREFIX = "https://";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseAzureServiceBusSignalConfig(
  env: Record<string, string | undefined>,
): AzureServiceBusSignalConfig | undefined {
  const namespace = env.AZURE_SERVICE_BUS_NAMESPACE?.trim() ?? "";
  const queueName = env.AZURE_SERVICE_BUS_QUEUE_NAME?.trim() ?? "";
  const sharedAccessKeyName = env.AZURE_SERVICE_BUS_SHARED_ACCESS_KEY_NAME?.trim() ?? "";
  const sharedAccessKey = env.AZURE_SERVICE_BUS_SHARED_ACCESS_KEY?.trim() ?? "";

  if (
    namespace.length === 0 &&
    queueName.length === 0 &&
    sharedAccessKeyName.length === 0 &&
    sharedAccessKey.length === 0
  ) {
    return undefined;
  }

  if (
    namespace.length === 0 ||
    queueName.length === 0 ||
    sharedAccessKeyName.length === 0 ||
    sharedAccessKey.length === 0
  ) {
    throw new Error(
      "AZURE_SERVICE_BUS_NAMESPACE, AZURE_SERVICE_BUS_QUEUE_NAME, AZURE_SERVICE_BUS_SHARED_ACCESS_KEY_NAME, and AZURE_SERVICE_BUS_SHARED_ACCESS_KEY must be configured together.",
    );
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{4,48}[A-Za-z0-9]$/.test(namespace)) {
    throw new Error("AZURE_SERVICE_BUS_NAMESPACE is invalid.");
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,259}$/.test(queueName)) {
    throw new Error("AZURE_SERVICE_BUS_QUEUE_NAME is invalid.");
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(sharedAccessKeyName)) {
    throw new Error("AZURE_SERVICE_BUS_SHARED_ACCESS_KEY_NAME is invalid.");
  }
  if (sharedAccessKey.length > 4096 || /\s/.test(sharedAccessKey)) {
    throw new Error("AZURE_SERVICE_BUS_SHARED_ACCESS_KEY is invalid.");
  }
  return { namespace, queueName, sharedAccessKeyName, sharedAccessKey };
}

function buildSasToken(config: AzureServiceBusSignalConfig, expirySeconds: number): string {
  const resourceUri = `${config.namespace}.servicebus.windows.net/${config.queueName}`;
  const stringToSign = `${encodeURIComponent(resourceUri)}\n${expirySeconds}`;
  const signature = createHmac("sha256", config.sharedAccessKey)
    .update(stringToSign)
    .digest("base64");
  return `SharedAccessSignature sr=${encodeURIComponent(resourceUri)}&sig=${encodeURIComponent(
    signature,
  )}&se=${expirySeconds}&skn=${encodeURIComponent(config.sharedAccessKeyName)}`;
}

/**
 * Optional Azure Service Bus REST publisher (dependency-free, Shared Access
 * Signature auth). It only emits a wake-up signal; Postgres state is
 * authoritative and the worker still polls/claims through the API boundary.
 */
export function createAzureServiceBusSignalPublisher(
  config: AzureServiceBusSignalConfig,
  options: AzureServiceBusSignalOptions = {},
): JobSignalPublisher {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const timeoutMs = config.timeoutMs ?? 5_000;
  const sasTtlSeconds = options.sasTtlSeconds ?? 300;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 30_000) {
    throw new Error("Azure Service Bus timeout must be between 500 and 30000 ms.");
  }

  return {
    async publish(signal: JobSignal): Promise<void> {
      const expiry = Math.floor(now().getTime() / 1000) + sasTtlSeconds;
      const token = buildSasToken(config, expiry);
      const url = `${AZURE_SIGNAL_PREFIX}${config.namespace}.servicebus.windows.net/${encodeURIComponent(
        config.queueName,
      )}/messages`;
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: {
            Authorization: token,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ body: signal }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new Error("Job signal transport is unavailable.");
      }
      if (!response.ok) {
        throw new Error("Job signal transport rejected the signal.");
      }
    },
  };
}

export type JobSignalRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

/**
 * Selects the wake-up transport. Missing Azure Service Bus config falls back to
 * the local no-op transport because Postgres polling remains authoritative.
 */
export function loadJobSignalPublisher(
  env: Record<string, string | undefined>,
  options: JobSignalRuntimeOptions = {},
): JobSignalPublisher {
  const transport = (env.JOB_SIGNAL_TRANSPORT?.trim().toLowerCase() ?? "").replace(/-/g, "_");
  if (
    transport.length > 0 &&
    transport !== "noop" &&
    transport !== "postgres" &&
    transport !== "azure_service_bus"
  ) {
    throw new Error("JOB_SIGNAL_TRANSPORT must be noop, postgres, or azure_service_bus.");
  }
  const config = parseAzureServiceBusSignalConfig(env);
  const useAzure =
    transport === "azure_service_bus" || (transport.length === 0 && config !== undefined);
  if (!useAzure) return new NoopJobSignalPublisher();
  if (config === undefined) {
    throw new Error("Azure Service Bus signal transport is not configured.");
  }
  return createAzureServiceBusSignalPublisher(config, {
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}

export function isJobSignal(value: unknown): value is JobSignal {
  return (
    isRecord(value) &&
    value.kind === "ai_job_enqueued" &&
    typeof value.jobId === "string" &&
    typeof value.tenantId === "string" &&
    (value.jobType === "ai_extract" || value.jobType === "ai_map") &&
    typeof value.enqueuedAt === "string"
  );
}
