import type { SubmissionEvidence } from "@formpilot/shared/browser-automation";
import type {
  BrowserDocumentUpload,
  BrowserDriverBlocker,
  BrowserMappedField,
  BrowserSiteDriver,
  BrowserSubmissionResult,
} from "../browser/submission-worker.js";

export type MockBrowserSiteDriverOptions = {
  blockers?: BrowserDriverBlocker[];
  redirectTo?: string;
  submitResult?: BrowserSubmissionResult;
  evidence?: SubmissionEvidence;
  throwOnSubmit?: Error;
};

export type MockBrowserSessionState = {
  sessionId: string;
  cookies: string[];
  closed: boolean;
};

export function createMockBrowserSiteDriver(options: MockBrowserSiteDriverOptions = {}) {
  let blockers = [...(options.blockers ?? [])];
  let counter = 0;
  const calls = {
    openSession: [] as Array<Parameters<BrowserSiteDriver["openSession"]>[0]>,
    navigate: [] as Array<{ sessionId: string; url: string }>,
    fillFields: [] as Array<{ sessionId: string; fields: BrowserMappedField[] }>,
    uploadDocument: [] as Array<{ sessionId: string; document: BrowserDocumentUpload }>,
    detectBlockers: [] as Array<{ sessionId: string }>,
    submit: [] as Array<{ sessionId: string }>,
    captureEvidence: [] as Array<{ sessionId: string }>,
    close: [] as Array<{ sessionId: string }>,
  };
  const sessions: MockBrowserSessionState[] = [];

  const driver: BrowserSiteDriver = {
    kind: "mock",
    async openSession(input) {
      calls.openSession.push(input);
      counter += 1;
      const state: MockBrowserSessionState = {
        sessionId: `session-${counter}`,
        cookies: [`session-cookie-${counter}`],
        closed: false,
      };
      sessions.push(state);

      const sessionId = state.sessionId;

      return {
        sessionId,
        async navigate(url) {
          calls.navigate.push({ sessionId, url });
          return { finalUrl: options.redirectTo ?? url };
        },
        async fillFields(fields) {
          calls.fillFields.push({ sessionId, fields: [...fields] });
        },
        async uploadDocument(document) {
          calls.uploadDocument.push({ sessionId, document: { ...document } });
        },
        async detectBlockers() {
          calls.detectBlockers.push({ sessionId });
          return [...blockers];
        },
        async submit() {
          calls.submit.push({ sessionId });

          if (options.throwOnSubmit !== undefined) {
            throw options.throwOnSubmit;
          }

          return (
            options.submitResult ?? {
              status: "submitted",
              receiptReference: "RECEIPT-MOCK-1",
              confirmationText: "Synthetic confirmation text",
            }
          );
        },
        async captureEvidence() {
          calls.captureEvidence.push({ sessionId });
          return (
            options.evidence ?? {
              receiptHash: "f".repeat(64),
              screenshotHashes: ["e".repeat(64)],
              pageUrlHash: "d".repeat(64),
              confirmationTextHash: "c".repeat(64),
            }
          );
        },
        async close() {
          state.closed = true;
          calls.close.push({ sessionId });
        },
      };
    },
  };

  return {
    driver,
    calls,
    sessions,
    setBlockers(next: BrowserDriverBlocker[]) {
      blockers = [...next];
    },
  };
}
