import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useRouteFocus } from "./useRouteMetadata";

describe("useRouteFocus", () => {
  it("focuses the main landmark on route change and makes it programmatically focusable", () => {
    const main = document.createElement("main");
    document.body.appendChild(main);

    try {
      const { rerender } = renderHook(({ pathname }) => useRouteFocus(pathname), {
        initialProps: { pathname: "/portal" },
      });

      expect(main).not.toHaveFocus();
      expect(main).not.toHaveAttribute("tabindex");

      rerender({ pathname: "/portal/profile" });

      expect(main).toHaveAttribute("tabindex", "-1");
      expect(main).toHaveFocus();
    } finally {
      main.remove();
    }
  });
});
