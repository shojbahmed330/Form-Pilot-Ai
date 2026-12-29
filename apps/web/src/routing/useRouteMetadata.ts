import { useEffect, useRef } from "react";
import type { RouteMatch } from "./routes";

const APP_TITLE = "FormPilot AI";
const DEFAULT_DESCRIPTION = "FormPilot AI application-processing platform.";

function setMetaDescription(content: string): void {
  let element = document.querySelector<HTMLMetaElement>('meta[name="description"]');

  if (element === null) {
    element = document.createElement("meta");
    element.name = "description";
    document.head.appendChild(element);
  }

  element.content = content;
}

export function useRouteMetadata(match: RouteMatch): void {
  const title = match.notFound
    ? "Page not found"
    : match.layout === "document-request"
      ? "Document request"
      : (match.route?.title ?? "FormPilot AI");
  const description = match.notFound
    ? "The requested FormPilot AI page was not found."
    : match.layout === "document-request"
      ? "Upload the documents requested for your FormPilot AI application."
      : (match.route?.description ?? DEFAULT_DESCRIPTION);

  useEffect(() => {
    document.title = title === APP_TITLE ? APP_TITLE : `${title} | ${APP_TITLE}`;
    setMetaDescription(description);
  }, [description, title]);
}

/**
 * On client-side navigation, reset scroll and move keyboard focus to the main
 * landmark so screen-reader and keyboard users land on the new page.
 */
export function useRouteFocus(normalizedPath: string): void {
  const previousPathRef = useRef(normalizedPath);

  useEffect(() => {
    if (previousPathRef.current === normalizedPath) return;
    previousPathRef.current = normalizedPath;

    if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
      try {
        window.scrollTo(0, 0);
      } catch {
        // Test environments (jsdom) may not implement scrollTo; navigation still succeeds.
      }
    }

    const main = document.querySelector("main");

    if (main instanceof HTMLElement) {
      if (!main.hasAttribute("tabindex")) {
        main.setAttribute("tabindex", "-1");
      }
      main.focus({ preventScroll: true });
    }
  }, [normalizedPath]);
}
