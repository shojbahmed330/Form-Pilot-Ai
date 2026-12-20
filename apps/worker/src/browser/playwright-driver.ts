import { createHash, randomUUID } from "node:crypto";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type LaunchOptions,
  type Page,
} from "playwright";
import {
  isBrowserNavigationAllowed,
  type HumanHandoffType,
  type SubmissionEvidence,
} from "@formpilot/shared/browser-automation";
import type { IntegrationBlockerType, IntegrationSpec } from "@formpilot/shared/integrations";
import { createPlaywrightRelaySource } from "./playwright-relay-source.js";
import {
  BrowserWorkerError,
  type BrowserDocumentUpload,
  type BrowserDriverBlocker,
  type BrowserMappedField,
  type BrowserSiteDriver,
  type BrowserSiteSession,
  type BrowserSubmissionResult,
} from "./submission-worker.js";

export type PlaywrightDocumentMaterial =
  | {
      path: string;
      filename?: string;
      mimeType?: string;
    }
  | {
      buffer: Buffer;
      filename: string;
      mimeType: string;
    };

export type PlaywrightDocumentLoader = (
  document: BrowserDocumentUpload,
  context: { spec: IntegrationSpec; jobId: string },
) => Promise<PlaywrightDocumentMaterial & { cleanup?: () => Promise<void> }>;

export type PlaywrightBrowserDriverOptions = {
  /** Loads authorized snapshot document bytes/media into the isolated session. */
  documentLoader?: PlaywrightDocumentLoader;
  headless?: boolean;
  navigationTimeoutMs?: number;
  actionTimeoutMs?: number;
  submitTimeoutMs?: number;
  screenshotTimeoutMs?: number;
  launchOptions?: LaunchOptions;
  /**
   * Override for local/mock test origins only. Production defaults to the
   * shared HTTPS/domain/path allowlist and private-host block.
   */
  allowedUrl?: (url: string, spec: IntegrationSpec) => boolean;
  detectUnexpectedFields?: boolean;
};

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_SCREENSHOT_TIMEOUT_MS = 30_000;
const BLOCKED_RESOURCE_PROTOCOLS = new Set(["file:", "data:", "ftp:", "gopher:", "javascript:"]);

function isAllowedByDefault(url: string, spec: IntegrationSpec): boolean {
  return isBrowserNavigationAllowed(spec, url).allowed;
}

function clampTimeout(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 500 || value > 120_000) {
    throw new BrowserWorkerError(
      "invalid_browser_config",
      "Browser timeout configuration is invalid.",
    );
  }
  return value;
}

function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error && (error.name === "TimeoutError" || /timeout/i.test(error.message))
  );
}

function isSafeAllowedUrl(
  allowedUrl: (url: string, spec: IntegrationSpec) => boolean,
  spec: IntegrationSpec,
  url: string,
): boolean {
  try {
    const parsed = new URL(url);
    if (BLOCKED_RESOURCE_PROTOCOLS.has(parsed.protocol)) return false;
    if (parsed.protocol === "about:") return url === "about:blank";
    return allowedUrl(url, spec);
  } catch {
    return false;
  }
}

function mapBlockerType(type: IntegrationBlockerType): BrowserDriverBlocker["type"] {
  if (type === "anti_bot") return "captcha";
  return type;
}

function selectorListForUnexpectedFieldCheck(spec: IntegrationSpec): string[] {
  const selectors = new Set<string>();

  for (const field of spec.fieldMap) {
    if (field.selector !== undefined && field.selector.length > 0) {
      selectors.add(field.selector);
    }
  }

  for (const check of spec.selectors) {
    if (check.kind === "field" || check.kind === "blocker") {
      selectors.add(check.selector);
    }
  }

  for (const blocker of spec.blockers) {
    if (blocker.selector !== undefined && blocker.selector.length > 0) {
      selectors.add(blocker.selector);
    }
  }

  return [...selectors];
}

function extractReceiptReference(
  spec: IntegrationSpec,
  confirmationText: string,
): string | undefined {
  const pattern = spec.successSignal.textPattern;

  if (pattern !== undefined && pattern.trim().length > 0) {
    try {
      const match = new RegExp(pattern, "i").exec(confirmationText);
      const candidate = match?.[1] ?? match?.[0];

      if (candidate !== undefined && candidate.trim().length > 0) {
        return candidate.trim().slice(0, 200);
      }
    } catch {
      // Invalid spec regex is treated as no receipt match (fail closed to review).
    }
  }

  const genericPatterns = [
    /(?:receipt|reference|confirmation|acknowledg(?:e)?ment)\s*(?:number|no\.?|id|code|#)\s*[:#-]?\s*([A-Z0-9][A-Z0-9._/-]{3,80})/i,
    /(?:receipt|reference|confirmation|acknowledg(?:e)?ment)\s*[:#-]\s*([A-Z0-9][A-Z0-9._/-]{3,80})/i,
    /application\s*(?:number|no\.?|id|code|reference)\s*[:#-]?\s*([A-Z0-9][A-Z0-9._/-]{3,80})/i,
    /\b([A-Z]{2,}[-_][A-Z0-9][A-Z0-9._/-]{3,80})\b/,
  ];

  for (const generic of genericPatterns) {
    const match = generic.exec(confirmationText);
    const candidate = match?.[1]?.trim();

    if (candidate !== undefined && candidate.length >= 4) {
      return candidate.slice(0, 200);
    }
  }

  return undefined;
}

function isTrueLikeValue(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on";
}

function documentSelector(spec: IntegrationSpec): string {
  const mapped = spec.fieldMap.find(
    (entry) =>
      entry.inputType !== undefined &&
      entry.inputType.toLowerCase() === "file" &&
      entry.selector !== undefined &&
      entry.selector.length > 0,
  );

  if (mapped?.selector !== undefined) return mapped.selector;

  const named = spec.selectors.find(
    (entry) =>
      entry.kind === "field" &&
      /(file|upload|document)/i.test(entry.name) &&
      entry.selector.length > 0,
  );

  if (named !== undefined) return named.selector;

  return 'input[type="file"]';
}

/**
 * Approved isolated Playwright Chromium driver for Step 6. Each session owns a
 * fresh browser process and ephemeral BrowserContext (no persistent profile,
 * cookies/localStorage discarded on close). All network requests are filtered
 * through the shared HTTPS/domain/path allowlist; disallowed redirects and
 * subresource egress are aborted. CAPTCHA/OTP/login/payment/identity/terms
 * blockers are reported to the submission service for human handoff; there is
 * no bypass/solver/interception logic.
 */
export function createPlaywrightBrowserSiteDriver(
  options: PlaywrightBrowserDriverOptions = {},
): BrowserSiteDriver {
  const allowedUrl = options.allowedUrl ?? isAllowedByDefault;
  const navigationTimeoutMs = clampTimeout(options.navigationTimeoutMs, DEFAULT_TIMEOUT_MS);
  const actionTimeoutMs = clampTimeout(options.actionTimeoutMs, DEFAULT_TIMEOUT_MS);
  const submitTimeoutMs = clampTimeout(options.submitTimeoutMs, DEFAULT_TIMEOUT_MS + 10_000);
  const screenshotTimeoutMs = Math.min(
    MAX_SCREENSHOT_TIMEOUT_MS,
    clampTimeout(options.screenshotTimeoutMs, 15_000),
  );
  const headless = options.headless ?? true;
  const detectUnexpectedFields = options.detectUnexpectedFields ?? true;
  let sessionCounter = 0;

  return {
    kind: "approved",
    async openSession(input): Promise<BrowserSiteSession> {
      const spec = input.integrationSpec;
      let browser: Browser;

      try {
        browser = await chromium.launch({
          headless,
          ...(options.launchOptions ?? {}),
        });
      } catch {
        throw new BrowserWorkerError(
          "browser_runtime_unavailable",
          "The approved browser runtime could not be launched.",
        );
      }

      let context: BrowserContext | undefined;
      let page: Page;
      let blockedRequests = 0;

      try {
        context = await browser.newContext({
          acceptDownloads: false,
          javaScriptEnabled: true,
          serviceWorkers: "block",
          locale: "en-US",
          timezoneId: "UTC",
          viewport: { width: 1280, height: 900 },
        });
        await context.route("**/*", async (route) => {
          const requestUrl = route.request().url();

          if (isSafeAllowedUrl(allowedUrl, spec, requestUrl)) {
            await route.continue();
            return;
          }

          blockedRequests += 1;
          await route.abort("blockedbyclient");
        });
        page = await context.newPage();
        page.setDefaultTimeout(actionTimeoutMs);
        page.setDefaultNavigationTimeout(navigationTimeoutMs);
      } catch {
        await context?.close().catch(() => undefined);
        await browser.close().catch(() => undefined);
        throw new BrowserWorkerError(
          "browser_runtime_unavailable",
          "An isolated browser context could not be created.",
        );
      }

      sessionCounter += 1;
      const sessionId = `playwright-${sessionCounter}-${randomUUID()}`;
      let closed = false;
      let submitted = false;
      let receiptReference: string | undefined;
      let confirmationTextHash: string | undefined;
      let navigationFinalUrl = "";

      const ensureOpen = (): void => {
        if (closed) {
          throw new BrowserWorkerError("browser_session_closed", "Browser session is closed.");
        }
      };

      const session: BrowserSiteSession = {
        sessionId,
        async navigate(url) {
          ensureOpen();

          if (!isSafeAllowedUrl(allowedUrl, spec, url)) {
            throw new BrowserWorkerError("navigation_blocked", "Navigation URL is not allowed.");
          }

          const blockedBefore = blockedRequests;

          try {
            const response = await page.goto(url, {
              waitUntil: "domcontentloaded",
              timeout: navigationTimeoutMs,
            });

            if (response !== null && response.status() >= 400) {
              throw new BrowserWorkerError("navigation_failed", "Navigation returned an error.");
            }
          } catch (error) {
            if (error instanceof BrowserWorkerError) throw error;
            if (blockedRequests > blockedBefore) {
              throw new BrowserWorkerError(
                "navigation_blocked",
                "Navigation was blocked by egress policy.",
              );
            }
            throw new BrowserWorkerError("navigation_failed", "Navigation failed.");
          }

          navigationFinalUrl = page.url();

          if (!isSafeAllowedUrl(allowedUrl, spec, navigationFinalUrl)) {
            throw new BrowserWorkerError("navigation_blocked", "Final URL is not allowed.");
          }

          return { finalUrl: navigationFinalUrl };
        },

        async fillFields(fields: readonly BrowserMappedField[]) {
          ensureOpen();

          for (const field of fields) {
            try {
              const locator = page.locator(field.selector).first();

              if ((await locator.count()) !== 1) {
                throw new BrowserWorkerError(
                  "field_fill_failed",
                  "Mapped field selector is missing.",
                );
              }

              await locator.waitFor({ state: "visible", timeout: actionTimeoutMs });
              const tagName = await locator.evaluate((element) => element.tagName.toLowerCase());

              if (tagName === "select") {
                try {
                  await locator.selectOption(field.value, { timeout: actionTimeoutMs });
                } catch {
                  await locator.selectOption({ label: field.value }, { timeout: actionTimeoutMs });
                }
              } else if (tagName === "input") {
                const inputType = (
                  await locator.evaluate((element) =>
                    (element.getAttribute("type") ?? "text").toLowerCase(),
                  )
                ).toLowerCase();

                if (inputType === "checkbox" || inputType === "radio") {
                  if (isTrueLikeValue(field.value)) {
                    await locator.check({ timeout: actionTimeoutMs });
                  } else if (inputType === "checkbox") {
                    await locator.uncheck({ timeout: actionTimeoutMs });
                  }
                } else if (inputType === "file") {
                  throw new BrowserWorkerError(
                    "field_fill_failed",
                    "File input requires document upload.",
                  );
                } else {
                  await locator.fill(field.value, { timeout: actionTimeoutMs });
                }
              } else {
                await locator.fill(field.value, { timeout: actionTimeoutMs });
              }
            } catch (error) {
              if (error instanceof BrowserWorkerError) throw error;
              throw new BrowserWorkerError(
                "field_fill_failed",
                "Mapped field could not be filled.",
              );
            }
          }
        },

        async uploadDocument(document) {
          ensureOpen();

          if (options.documentLoader === undefined) {
            throw new BrowserWorkerError(
              "document_upload_failed",
              "No authorized document source is configured.",
            );
          }

          let material:
            | (PlaywrightDocumentMaterial & { cleanup?: () => Promise<void> })
            | undefined;

          try {
            const selector = documentSelector(spec);
            const locator = page.locator(selector).first();

            if ((await locator.count()) !== 1) {
              throw new BrowserWorkerError(
                "document_upload_failed",
                "Document upload selector is missing.",
              );
            }

            material = await options.documentLoader(document, {
              spec,
              jobId: input.jobId,
            });

            if ("path" in material) {
              if (
                typeof material.path !== "string" ||
                material.path.trim().length === 0 ||
                material.path.includes("\u0000")
              ) {
                throw new BrowserWorkerError(
                  "document_upload_failed",
                  "Document source is invalid.",
                );
              }

              await locator.setInputFiles(material.path, { timeout: actionTimeoutMs });
            } else {
              if (
                !Buffer.isBuffer(material.buffer) ||
                material.buffer.length === 0 ||
                typeof material.filename !== "string" ||
                material.filename.trim().length === 0
              ) {
                throw new BrowserWorkerError(
                  "document_upload_failed",
                  "Document source is invalid.",
                );
              }

              await locator.setInputFiles(
                {
                  name: material.filename,
                  mimeType: material.mimeType || "application/octet-stream",
                  buffer: material.buffer,
                },
                { timeout: actionTimeoutMs },
              );
            }
          } catch (error) {
            if (error instanceof BrowserWorkerError) throw error;
            throw new BrowserWorkerError("document_upload_failed", "Document upload failed.");
          } finally {
            await material?.cleanup?.().catch(() => undefined);
          }
        },

        async detectBlockers() {
          ensureOpen();
          const blockers: BrowserDriverBlocker[] = [];

          // 1) Required selectors must exist; otherwise report drift before submit.
          for (const check of spec.selectors) {
            if (!check.required || check.kind === "success") continue;

            const count = await page.locator(check.selector).count();

            if (count === 0) {
              blockers.push({ type: "selector_drift", detail: check.name });
              return blockers;
            }
          }

          // 2) Declared blockers from the approved Integration Spec.
          for (const blocker of spec.blockers) {
            if (blocker.selector === undefined || blocker.selector.length === 0) continue;

            const count = await page.locator(blocker.selector).count();

            if (count > 0) {
              blockers.push({
                type: mapBlockerType(blocker.type) as Exclude<
                  HumanHandoffType,
                  "selector_drift" | "unexpected_field" | "manual_fallback"
                >,
                selector: blocker.selector,
              });
            }
          }

          // 3) Conservative site-independent blocker heuristics (no bypass).
          const hasVisiblePassword = await page
            .locator('input[type="password"]:visible')
            .count()
            .then((count) => count > 0);

          if (hasVisiblePassword) {
            const type =
              spec.authMethod === "account_creation_required"
                ? "account_creation"
                : "login_required";

            if (!blockers.some((blocker) => blocker.type === type)) {
              blockers.push({ type });
            }
          }

          const captchaSelectors = [
            'iframe[src*="hcaptcha" i]',
            'iframe[src*="recaptcha" i]',
            'iframe[src*="turnstile" i]',
            '[id*="captcha" i]',
            '[name*="captcha" i]',
            '[data-testid*="captcha" i]',
          ];

          for (const selector of captchaSelectors) {
            if ((await page.locator(selector).count()) > 0) {
              if (!blockers.some((blocker) => blocker.type === "captcha")) {
                blockers.push({ type: "captcha", selector });
              }
              break;
            }
          }

          const otpSelectors = [
            'input[autocomplete="one-time-code"]:visible',
            'input[name*="otp" i]:visible',
            'input[id*="otp" i]:visible',
            'input[name*="mfa" i]:visible',
            'input[id*="verification-code" i]:visible',
            'input[id*="verification_code" i]:visible',
          ];

          for (const selector of otpSelectors) {
            if ((await page.locator(selector).count()) > 0) {
              if (!blockers.some((blocker) => blocker.type === "otp_mfa")) {
                blockers.push({ type: "otp_mfa", selector });
              }
              break;
            }
          }

          const paymentSelectors = [
            'input[autocomplete="cc-number"]:visible',
            'input[name*="cardnumber" i]:visible',
            'input[name*="card-number" i]:visible',
            'input[id*="cardnumber" i]:visible',
          ];

          for (const selector of paymentSelectors) {
            if ((await page.locator(selector).count()) > 0) {
              if (!blockers.some((blocker) => blocker.type === "payment")) {
                blockers.push({ type: "payment", selector });
              }
              break;
            }
          }

          const termsCheckbox = page.locator(
            'input[type="checkbox"][name*="terms" i]:visible, input[type="checkbox"][id*="terms" i]:visible, input[type="checkbox"][name*="privacy" i]:visible',
          );

          if ((await termsCheckbox.count()) > 0) {
            const first = termsCheckbox.first();

            if (!(await first.isChecked().catch(() => false))) {
              if (!blockers.some((blocker) => blocker.type === "terms_acceptance")) {
                blockers.push({ type: "terms_acceptance" });
              }
            }
          }

          if (blockers.length > 0) {
            return blockers;
          }

          // 4) Unexpected visible fields in the form containing mapped fields.
          if (detectUnexpectedFields) {
            const allowedSelectors = selectorListForUnexpectedFieldCheck(spec);
            const unexpected = await page
              .evaluate((selectors) => {
                const results: string[] = [];
                const forms = Array.from(document.querySelectorAll("form"));

                for (const form of forms) {
                  const declaredInForm = selectors.some((selector) => {
                    try {
                      return form.querySelector(selector) !== null;
                    } catch {
                      return false;
                    }
                  });

                  if (!declaredInForm) continue;

                  const controls = Array.from(
                    form.querySelectorAll("input, select, textarea"),
                  ) as Array<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>;

                  for (const control of controls) {
                    const inputType = (control.getAttribute("type") ?? "").toLowerCase();

                    if (control.disabled) continue;
                    if (
                      inputType === "hidden" ||
                      inputType === "submit" ||
                      inputType === "button" ||
                      inputType === "reset" ||
                      inputType === "image" ||
                      inputType === "file"
                    ) {
                      continue;
                    }

                    if (control.getClientRects().length === 0) continue;

                    const allowed = selectors.some((selector) => {
                      try {
                        return control.matches(selector);
                      } catch {
                        return false;
                      }
                    });

                    if (!allowed) {
                      const key =
                        control.getAttribute("name") ||
                        control.getAttribute("id") ||
                        control.getAttribute("aria-label") ||
                        "unknown_field";
                      results.push(key.slice(0, 64));
                    }
                  }
                }

                return [...new Set(results)];
              }, allowedSelectors)
              .catch(() => [] as string[]);

            if (unexpected.length > 0) {
              return unexpected.map((fieldKey) => ({
                type: "unexpected_field" as const,
                fieldKey,
              }));
            }
          }

          return [];
        },

        async submit(): Promise<BrowserSubmissionResult> {
          ensureOpen();

          if (submitted) {
            return { status: "failed", errorCode: "duplicate_submit_request" };
          }

          const submitSelector = spec.selectors.find((check) => check.kind === "submit")?.selector;

          if (submitSelector === undefined) {
            return { status: "failed", errorCode: "selector_drift" };
          }

          const submitButton = page.locator(submitSelector).first();

          if ((await submitButton.count()) !== 1) {
            return { status: "failed", errorCode: "selector_drift" };
          }

          submitted = true;

          try {
            await submitButton.click({ timeout: actionTimeoutMs });
          } catch (error) {
            if (isTimeoutError(error)) {
              return { status: "timeout" };
            }
            return { status: "failed", errorCode: "submit_failed" };
          }

          try {
            const success = page.locator(spec.successSignal.selector).first();
            await success.waitFor({ state: "visible", timeout: submitTimeoutMs });
            const text = (await success.innerText({ timeout: actionTimeoutMs })).trim();
            confirmationTextHash = sha256Hex(text);
            receiptReference = extractReceiptReference(spec, text);
          } catch (error) {
            if (isTimeoutError(error)) {
              return { status: "timeout" };
            }
            return { status: "failed", errorCode: "confirmation_failed" };
          }

          return {
            status: "submitted",
            ...(receiptReference === undefined ? {} : { receiptReference }),
          };
        },

        async captureEvidence(): Promise<SubmissionEvidence> {
          ensureOpen();
          const evidence: SubmissionEvidence = {};
          const pageUrl = navigationFinalUrl.length > 0 ? navigationFinalUrl : page.url();

          if (pageUrl.length > 0) {
            evidence.pageUrlHash = sha256Hex(pageUrl);
          }

          try {
            const screenshot = await page.screenshot({
              type: "png",
              fullPage: false,
              animations: "disabled",
              timeout: screenshotTimeoutMs,
            });
            evidence.screenshotHashes = [sha256Hex(screenshot)];
          } catch {
            // Evidence capture is best effort; never include raw screenshot/html.
          }

          if (confirmationTextHash !== undefined) {
            evidence.confirmationTextHash = confirmationTextHash;
          }

          if (receiptReference !== undefined) {
            evidence.receiptHash = sha256Hex(receiptReference);
          }

          return evidence;
        },

        async close() {
          if (closed) return;
          closed = true;

          await context?.close().catch(() => undefined);
          await browser.close().catch(() => undefined);
        },

        getRelaySource() {
          return closed ? undefined : createPlaywrightRelaySource(page);
        },
      };

      return session;
    },
  };
}

/**
 * Production browser entrypoint uses the approved Playwright driver only when
 * explicitly enabled; otherwise it fails closed.
 */
export function createApprovedBrowserSiteDriver(
  env: Record<string, string | undefined>,
  options: PlaywrightBrowserDriverOptions = {},
): BrowserSiteDriver {
  if (env.BROWSER_RUNTIME_ENABLED?.trim().toLowerCase() === "false") {
    return {
      kind: "disabled",
      async openSession() {
        throw new BrowserWorkerError(
          "browser_runtime_unavailable",
          "The browser runtime is not enabled.",
        );
      },
    };
  }

  return createPlaywrightBrowserSiteDriver({
    ...(options.headless === undefined
      ? { headless: env.BROWSER_HEADLESS?.trim().toLowerCase() !== "false" }
      : {}),
    ...options,
  });
}

export { chromium };
