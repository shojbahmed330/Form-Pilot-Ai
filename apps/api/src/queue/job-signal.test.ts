import { describe, expect, it, vi } from "vitest";
import {
  createAzureServiceBusSignalPublisher,
  InMemoryJobSignalPublisher,
  loadJobSignalPublisher,
  NoopJobSignalPublisher,
  parseAzureServiceBusSignalConfig,
  type JobSignal,
} from "./job-signal.js";

const signal: JobSignal = {
  kind: "ai_job_enqueued",
  jobId: "11111111-1111-4111-8111-111111111111",
  tenantId: "22222222-2222-4222-8222-222222222222",
  jobType: "ai_extract",
  enqueuedAt: "2026-12-20T10:00:00.000Z",
};

const azureEnv = {
  AZURE_SERVICE_BUS_NAMESPACE: "formpilot-local",
  AZURE_SERVICE_BUS_QUEUE_NAME: "ai-jobs",
  AZURE_SERVICE_BUS_SHARED_ACCESS_KEY_NAME: "RootManageSharedAccessKey",
  AZURE_SERVICE_BUS_SHARED_ACCESS_KEY: "synthetic-shared-access-key",
};

describe("job signal publisher (Postgres authoritative, optional Service Bus)", () => {
  it("defaults to noop and keeps an in-memory adapter for local tests", async () => {
    const noop = loadJobSignalPublisher({});
    expect(noop).toBeInstanceOf(NoopJobSignalPublisher);
    await expect(noop.publish(signal)).resolves.toBeUndefined();

    const memory = new InMemoryJobSignalPublisher();
    await memory.publish(signal);
    expect(memory.signals).toEqual([signal]);
  });

  it("publishes an Azure Service Bus REST message with SAS auth", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response("", { status: 201, headers: { "content-type": "application/json" } }),
    );
    const publisher = createAzureServiceBusSignalPublisher(
      {
        namespace: "formpilot-local",
        queueName: "ai-jobs",
        sharedAccessKeyName: "RootManageSharedAccessKey",
        sharedAccessKey: "synthetic-shared-access-key",
      },
      {
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => new Date("2026-12-20T10:00:00.000Z"),
        sasTtlSeconds: 300,
      },
    );

    await publisher.publish(signal);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://formpilot-local.servicebus.windows.net/ai-jobs/messages");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toMatch(
      /^SharedAccessSignature sr=formpilot-local\.servicebus\.windows\.net%2Fai-jobs&sig=[^&]+&se=\d+&skn=RootManageSharedAccessKey$/,
    );
    expect(JSON.parse(String(init.body))).toEqual({ body: signal });
  });

  it("selects the Azure adapter from env and fails closed on partial config or transport failure", async () => {
    const selected = loadJobSignalPublisher(
      { ...azureEnv, JOB_SIGNAL_TRANSPORT: "azure_service_bus" },
      { fetchImpl: vi.fn() as unknown as typeof fetch },
    );
    expect(typeof selected.publish).toBe("function");

    expect(() =>
      parseAzureServiceBusSignalConfig({ AZURE_SERVICE_BUS_NAMESPACE: "formpilot-local" }),
    ).toThrow(/must be configured together/);
    expect(() => loadJobSignalPublisher({ JOB_SIGNAL_TRANSPORT: "azure_service_bus" })).toThrow(
      /not configured/,
    );
    expect(() => loadJobSignalPublisher({ JOB_SIGNAL_TRANSPORT: "kafka" })).toThrow(
      /JOB_SIGNAL_TRANSPORT/,
    );

    const failing = createAzureServiceBusSignalPublisher(
      {
        namespace: "formpilot-local",
        queueName: "ai-jobs",
        sharedAccessKeyName: "RootManageSharedAccessKey",
        sharedAccessKey: "synthetic-shared-access-key",
      },
      { fetchImpl: (async () => new Response("", { status: 503 })) as unknown as typeof fetch },
    );
    await expect(failing.publish(signal)).rejects.toThrow(/rejected the signal/);
  });
});
