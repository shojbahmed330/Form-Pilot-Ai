import { describe, expect, it, vi } from "vitest";
import { createPlaywrightRelaySource } from "./playwright-relay-source.js";

function createFakePage() {
  const cdpSends: Array<{ method: string; params?: unknown }> = [];
  let frameListener: ((event: unknown) => void) | undefined;
  const cdp = {
    send: vi.fn(async (method: string, params?: unknown) => {
      cdpSends.push({ method, params });
      return {};
    }),
    on: vi.fn((event: string, listener: (event: unknown) => void) => {
      if (event === "Page.screencastFrame") frameListener = listener;
    }),
    off: vi.fn(),
    detach: vi.fn(async () => undefined),
  };
  const pageHandlers = new Map<string, (arg: unknown) => void>();
  const mouse = { move: vi.fn(async () => undefined), click: vi.fn(async () => undefined) };
  const keyboard = { press: vi.fn(async () => undefined), type: vi.fn(async () => undefined) };
  const page = {
    viewportSize: () => ({ width: 1280, height: 800 }),
    on: vi.fn((event: string, handler: (arg: unknown) => void) => {
      pageHandlers.set(event, handler);
    }),
    mouse,
    keyboard,
    context: () => ({
      newCDPSession: vi.fn(async () => cdp),
    }),
  };
  return {
    page,
    cdpSends,
    cdp,
    mouse,
    keyboard,
    pageHandlers,
    emitFrame: (event: unknown) => frameListener?.(event),
  };
}

describe("Playwright CDP Screencast relay source", () => {
  it("uses only screencast CDP methods, streams in memory, and maps safe input", async () => {
    const fake = createFakePage();
    const source = createPlaywrightRelaySource(fake.page as never);
    const frames: Array<{ data: string; width: number; height: number }> = [];

    await source.start((frame) => frames.push(frame));
    expect(fake.cdpSends.map((entry) => entry.method)).toEqual([
      "Page.enable",
      "Page.startScreencast",
    ]);
    expect(fake.cdpSends[1]?.params).toMatchObject({
      format: "jpeg",
      maxWidth: 1280,
      maxHeight: 800,
      everyNthFrame: 1,
    });

    fake.emitFrame({
      data: "aGVsbG8=",
      sessionId: 7,
      metadata: { deviceWidth: 1280, deviceHeight: 800 },
    });
    expect(frames).toEqual([{ data: "aGVsbG8=", width: 1280, height: 800 }]);
    expect(fake.cdpSends.at(-1)).toEqual({
      method: "Page.screencastFrameAck",
      params: { sessionId: 7 },
    });

    await source.interaction.mouseMove(5000, -5);
    expect(fake.mouse.move).toHaveBeenCalledWith(1279, 0, { steps: 1 });
    await source.interaction.mouseClick(100, 200, "left");
    expect(fake.mouse.click).toHaveBeenCalledWith(100, 200, { button: "left", clickCount: 1 });
    await source.interaction.pressKey("Enter");
    expect(fake.keyboard.press).toHaveBeenCalledWith("Enter");
    await source.interaction.typeText("synthetic text");
    expect(fake.keyboard.type).toHaveBeenCalledWith("synthetic text", { delay: 5 });
    await expect(source.interaction.pressKey("F5")).rejects.toThrow(/not allowed/);
    await expect(source.interaction.typeText("bad\ntext")).rejects.toThrow(/not allowed/);

    // File chooser clears selection; downloads cancel.
    const chooser = { setFiles: vi.fn(async () => undefined) };
    fake.pageHandlers.get("filechooser")?.(chooser);
    expect(chooser.setFiles).toHaveBeenCalledWith([]);
    const download = { cancel: vi.fn(async () => undefined) };
    fake.pageHandlers.get("download")?.(download);
    expect(download.cancel).toHaveBeenCalled();

    await source.stop();
    expect(fake.cdpSends.map((entry) => entry.method)).toContain("Page.stopScreencast");
    expect(fake.cdp.detach).toHaveBeenCalled();
    // No recording/CDP eval methods were ever sent.
    expect(
      fake.cdpSends.every((entry) =>
        [
          "Page.enable",
          "Page.startScreencast",
          "Page.screencastFrameAck",
          "Page.stopScreencast",
        ].includes(entry.method),
      ),
    ).toBe(true);
  });
});
