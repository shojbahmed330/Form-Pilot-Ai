import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { PortalDataError } from "../api";
import { requestRelayTicket } from "../handoff-api";
import {
  createPortalRelayClient,
  mapCanvasPointToViewport,
  type PortalRelayClient,
  type RelayClientStatus,
} from "../relay-client";

type RelayViewerProps = {
  handoffId: string;
  active: boolean;
  mode: "assisted_kiosk" | "remote_handoff";
};

const STATUS_LABELS: Record<RelayClientStatus, string> = {
  connecting: "Connecting securely…",
  authenticated: "Live secure screen",
  closed: "Relay session ended",
  expired: "Relay session expired",
  forbidden: "Relay access denied",
  error: "Relay error",
};

export function RelayViewer({ handoffId, active, mode }: RelayViewerProps) {
  const [status, setStatus] = useState<"idle" | RelayClientStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const clientRef = useRef<PortalRelayClient | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<{ width: number; height: number } | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);

  const stopRelay = useCallback(() => {
    clientRef.current?.close();
    clientRef.current = null;
    viewportRef.current = null;
    setViewport(null);
  }, []);

  useEffect(() => {
    return () => {
      stopRelay();
    };
  }, [stopRelay]);

  useEffect(() => {
    if (!active) {
      stopRelay();
      setStatus("idle");
    }
  }, [active, stopRelay]);

  const startRelay = async () => {
    if (!active || status === "connecting" || status === "authenticated") return;
    stopRelay();
    setMessage(null);
    setStatus("connecting");
    try {
      const ticket = await requestRelayTicket(handoffId);
      setExpiresAt(ticket.sessionExpiresAt);
      const client = createPortalRelayClient({
        wsUrl: ticket.wsUrl,
        sessionId: ticket.sessionId,
        ticket: ticket.ticket,
        onStatus: (nextStatus) => {
          setStatus(nextStatus);
          if (nextStatus === "expired") {
            setMessage("This relay session expired after the allowed time.");
          } else if (nextStatus === "forbidden") {
            setMessage("This relay session is no longer authorized.");
          } else if (nextStatus === "closed") {
            setMessage("The secure screen relay ended.");
          }
        },
        onFrame: (frame) => {
          const canvas = canvasRef.current;
          if (canvas === null) return;
          if (canvas.width !== frame.width || canvas.height !== frame.height) {
            canvas.width = frame.width;
            canvas.height = frame.height;
            setViewport({ width: frame.width, height: frame.height });
            viewportRef.current = { width: frame.width, height: frame.height };
          }
          if (typeof Image === "undefined") return;
          const image = imageRef.current ?? new Image();
          imageRef.current = image;
          image.onload = () => {
            const context = canvas.getContext("2d");
            if (context !== null) {
              context.drawImage(image, 0, 0, canvas.width, canvas.height);
            }
          };
          image.src = `data:image/jpeg;base64,${frame.data}`;
        },
        onError: (code, errorMessage) => {
          if (code === "relay_connection_error") {
            setMessage("The secure relay connection failed. Please try again.");
          } else {
            setMessage(errorMessage);
          }
        },
      });
      clientRef.current = client;
    } catch (error) {
      setStatus("error");
      setMessage(
        error instanceof PortalDataError
          ? error.message
          : "We could not start the secure browser relay.",
      );
    }
  };

  const pointFromEvent = (event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const currentViewport = viewportRef.current;
    if (canvas === null || currentViewport === null) return null;
    const rect = canvas.getBoundingClientRect();
    return mapCanvasPointToViewport({
      clientX: event.clientX,
      clientY: event.clientY,
      rectLeft: rect.left,
      rectTop: rect.top,
      rectWidth: rect.width,
      rectHeight: rect.height,
      viewportWidth: currentViewport.width,
      viewportHeight: currentViewport.height,
    });
  };

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const point = pointFromEvent(event);
    if (point !== null) {
      clientRef.current?.sendInput({ type: "input.mouseMove", ...point });
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    canvasRef.current?.focus();
    const point = pointFromEvent(event);
    if (point !== null) {
      clientRef.current?.sendInput({ type: "input.mouseClick", ...point, button: "left" });
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.length === 1) {
      event.preventDefault();
      clientRef.current?.sendInput({ type: "input.key", key: event.key });
      return;
    }
    if (
      [
        "Enter",
        "Tab",
        "Backspace",
        "Delete",
        "Escape",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
        "PageUp",
        "PageDown",
      ].includes(event.key)
    ) {
      event.preventDefault();
      clientRef.current?.sendInput({ type: "input.key", key: event.key });
    }
  };

  const isLive = status === "authenticated";

  return (
    <section
      className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3"
      aria-label="Secure browser relay"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            {mode === "remote_handoff" ? "Remote browser relay" : "Assisted kiosk browser relay"}
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            Only your customer account can view this session. Screen streaming is live-only, never
            recorded, and clipboard/file transfer is disabled. The session automatically expires
            after at most 15 minutes.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isLive || status === "connecting" ? (
            <button
              type="button"
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
              onClick={() => {
                stopRelay();
                setStatus("closed");
              }}
            >
              Close relay
            </button>
          ) : (
            <button
              type="button"
              className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              disabled={!active}
              onClick={() => {
                void startRelay();
              }}
            >
              {status === "idle" ? "Open secure browser screen" : "Reconnect secure screen"}
            </button>
          )}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600">
        {status === "idle" ? null : <span>{STATUS_LABELS[status]}</span>}
        {expiresAt === null ? null : (
          <span>Session expires {new Date(expiresAt).toLocaleTimeString()}</span>
        )}
      </div>

      {message === null ? null : (
        <p className="mt-2 text-xs font-medium text-red-700" role="alert">
          {message}
        </p>
      )}

      <div
        className={
          isLive ? "mt-3 overflow-auto rounded-lg border border-slate-300 bg-slate-900" : "hidden"
        }
      >
        <canvas
          ref={canvasRef}
          tabIndex={0}
          aria-label="Live browser screen. Click or tap to interact and type to enter text."
          className="block max-w-full cursor-crosshair outline-none"
          width={viewport?.width ?? 1280}
          height={viewport?.height ?? 800}
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onKeyDown={handleKeyDown}
          onContextMenu={(event) => event.preventDefault()}
          onPaste={(event) => event.preventDefault()}
          onDrop={(event) => event.preventDefault()}
          onDragOver={(event) => event.preventDefault()}
        />
      </div>
    </section>
  );
}
