import type { CDPSession, Page } from "playwright";
import type { RelayFrame, RelayInteractionSink, RelayScreencastSource } from "./relay-gateway.js";

type ScreencastFrameEvent = {
  data: string;
  sessionId: number;
  metadata?: {
    deviceWidth?: number;
    deviceHeight?: number;
  };
};

const ALLOWED_KEYS = new Set([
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
  " ",
]);

function clamp(value: number, max: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(value, Math.max(0, max - 1));
}

function hasForbiddenControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) return true;
  }
  return false;
}

/**
 * Approved Playwright CDP Screencast source. A private CDP session is used only
 * for `Page.startScreencast` frames and acknowledgements; no raw CDP method is
 * reachable from relay clients. File chooser selection is cleared and downloads
 * are cancelled so relay cannot transfer files. Frames exist only in memory.
 */
export function createPlaywrightRelaySource(page: Page): RelayScreencastSource {
  const viewport = page.viewportSize();
  const width = viewport?.width ?? 1280;
  const height = viewport?.height ?? 800;
  let cdp: CDPSession | undefined;
  let frameHandler: ((event: ScreencastFrameEvent) => void) | undefined;

  page.on("filechooser", (chooser) => {
    void chooser.setFiles([]).catch(() => undefined);
  });
  page.on("download", (download) => {
    void download.cancel().catch(() => undefined);
  });

  const interaction: RelayInteractionSink = {
    async mouseMove(x, y) {
      await page.mouse.move(clamp(x, width), clamp(y, height), { steps: 1 });
    },
    async mouseClick(x, y) {
      await page.mouse.click(clamp(x, width), clamp(y, height), { button: "left", clickCount: 1 });
    },
    async pressKey(key) {
      if (
        typeof key !== "string" ||
        (key.length === 1 ? !/^[A-Za-z0-9 ]$/.test(key) : !ALLOWED_KEYS.has(key))
      ) {
        throw new Error("Relay key is not allowed.");
      }
      await page.keyboard.press(key);
    },
    async typeText(text) {
      if (
        typeof text !== "string" ||
        text.length === 0 ||
        text.length > 200 ||
        hasForbiddenControlCharacter(text)
      ) {
        throw new Error("Relay text is not allowed.");
      }
      await page.keyboard.type(text, { delay: 5 });
    },
  };

  return {
    width,
    height,
    interaction,
    async start(onFrame: (frame: RelayFrame) => void): Promise<void> {
      if (cdp !== undefined) return;
      const session = await page.context().newCDPSession(page);
      cdp = session;
      await session.send("Page.enable");
      frameHandler = (event: ScreencastFrameEvent) => {
        void session
          .send("Page.screencastFrameAck", { sessionId: event.sessionId })
          .catch(() => undefined);
        onFrame({
          data: event.data,
          width: event.metadata?.deviceWidth ?? width,
          height: event.metadata?.deviceHeight ?? height,
        });
      };
      session.on("Page.screencastFrame", frameHandler as never);
      await session.send("Page.startScreencast", {
        format: "jpeg",
        quality: 60,
        maxWidth: 1280,
        maxHeight: 800,
        everyNthFrame: 1,
      });
    },
    async stop(): Promise<void> {
      const session = cdp;
      const handler = frameHandler;
      cdp = undefined;
      frameHandler = undefined;
      if (session === undefined) return;
      if (handler !== undefined) {
        try {
          session.off("Page.screencastFrame", handler as never);
        } catch {
          // Session may already be detached.
        }
      }
      try {
        await session.send("Page.stopScreencast");
      } catch {
        // Best effort when the page/session closed.
      }
      try {
        await session.detach();
      } catch {
        // Best effort.
      }
    },
  };
}
