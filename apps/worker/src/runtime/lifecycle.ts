export type Cleanup = () => Promise<void> | void;

export type WorkerLifecycle = {
  start(): Promise<void>;
  shutdown(signal: string): Promise<void>;
  registerCleanup(cleanup: Cleanup): void;
  isShuttingDown(): boolean;
};

export function createWorkerLifecycle(): WorkerLifecycle {
  let state: "idle" | "running" | "stopping" | "stopped" = "idle";
  let shutdownPromise: Promise<void> | null = null;
  const cleanups: Cleanup[] = [];

  return {
    async start() {
      if (state !== "idle") {
        throw new Error("Worker lifecycle has already started.");
      }

      state = "running";
    },

    shutdown(signal) {
      if (shutdownPromise !== null) {
        return shutdownPromise;
      }

      if (state === "idle") {
        return Promise.reject(new Error("Worker lifecycle has not started."));
      }

      state = "stopping";
      shutdownPromise = (async () => {
        const errors: unknown[] = [];

        for (const cleanup of [...cleanups].reverse()) {
          try {
            await cleanup();
          } catch (error) {
            errors.push(error);
          }
        }

        state = "stopped";

        if (errors.length > 0) {
          throw new AggregateError(errors, `Worker shutdown failed for ${signal}.`);
        }
      })();

      return shutdownPromise;
    },

    registerCleanup(cleanup) {
      if (state === "stopping" || state === "stopped") {
        throw new Error("Cannot register cleanup while the worker is shutting down.");
      }

      cleanups.push(cleanup);
    },

    isShuttingDown() {
      return state === "stopping" || state === "stopped";
    },
  };
}
