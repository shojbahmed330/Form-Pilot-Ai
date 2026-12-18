import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { once } from "node:events";
import type { WorkerPool } from "@formpilot/shared/job-token";

export type WorkerHealthState = {
  status: "starting" | "ready" | "stopping";
  workerId: string;
  pool: WorkerPool | "vault" | "maintenance";
  activeJobs: number;
  startedAt: Date;
};

export type WorkerHealthAddress = {
  host: string;
  port: number;
};

export type WorkerHealthServer = {
  start(host: string, port: number): Promise<WorkerHealthAddress>;
  stop(): Promise<void>;
};

export function createWorkerHealthServer(state: WorkerHealthState): WorkerHealthServer {
  let server: Server | null = null;

  const handler = (request: IncomingMessage, response: ServerResponse): void => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;

    if (path === "/health") {
      sendJson(response, 200, {
        status: "ok",
        worker_id: state.workerId,
        pool: state.pool,
        active_jobs: state.activeJobs,
        uptime_seconds: Math.max(0, Math.floor((Date.now() - state.startedAt.getTime()) / 1000)),
      });
      return;
    }

    if (path === "/ready") {
      const ready = state.status === "ready";
      sendJson(response, ready ? 200 : 503, {
        status: ready ? "ready" : "not_ready",
        worker_id: state.workerId,
        pool: state.pool,
        active_jobs: state.activeJobs,
      });
      return;
    }

    sendJson(response, 404, { status: "not_found" });
  };

  return {
    async start(host, port) {
      if (server !== null) {
        throw new Error("Worker health server is already running.");
      }

      server = createServer(handler);
      server.listen(port, host);
      await once(server, "listening");
      const address = server.address();

      if (address === null || typeof address === "string") {
        throw new Error("Worker health server did not expose a TCP address.");
      }

      return { host, port: address.port };
    },

    async stop() {
      if (server === null) {
        return;
      }

      const current = server;
      server = null;
      await new Promise<void>((resolve) => {
        current.close(() => resolve());
        current.closeIdleConnections();
      });
    },
  };
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  response.end(payload);
}
