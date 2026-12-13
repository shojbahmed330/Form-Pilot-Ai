import { describe, expect, it } from "vitest";
import { createWorkerLifecycle } from "./lifecycle";

describe("worker lifecycle", () => {
  it("runs cleanups in reverse order and is idempotent", async () => {
    const calls: string[] = [];
    const lifecycle = createWorkerLifecycle();

    lifecycle.registerCleanup(() => {
      calls.push("first");
    });
    lifecycle.registerCleanup(async () => {
      calls.push("second");
    });

    await lifecycle.start();
    await lifecycle.shutdown("SIGTERM");
    await lifecycle.shutdown("SIGTERM");

    expect(calls).toEqual(["second", "first"]);
    expect(lifecycle.isShuttingDown()).toBe(true);
  });

  it("rejects cleanup registration after shutdown starts", async () => {
    const lifecycle = createWorkerLifecycle();
    await lifecycle.start();
    await lifecycle.shutdown("SIGTERM");

    expect(() => lifecycle.registerCleanup(() => undefined)).toThrow(/shutting down/i);
  });

  it("awaits the same cleanup operation for concurrent shutdown requests", async () => {
    const lifecycle = createWorkerLifecycle();
    let releaseCleanup: (() => void) | undefined;
    let cleanupCount = 0;

    lifecycle.registerCleanup(
      () =>
        new Promise<void>((resolve) => {
          cleanupCount += 1;
          releaseCleanup = resolve;
        }),
    );

    await lifecycle.start();
    const first = lifecycle.shutdown("SIGTERM");
    const second = lifecycle.shutdown("SIGTERM");
    let settled = false;

    void first.then(() => {
      settled = true;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    expect(cleanupCount).toBe(1);

    releaseCleanup?.();
    await Promise.all([first, second]);

    expect(cleanupCount).toBe(1);
    expect(lifecycle.isShuttingDown()).toBe(true);
  });
});
