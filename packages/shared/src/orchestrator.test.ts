import { describe, expect, it } from "vitest";
import {
  AUTOMATION_ACTIVE_STATUSES,
  AUTOMATION_JOB_STATUSES,
  AUTOMATION_TERMINAL_STATUSES,
  AUTOMATION_WAITING_STATUSES,
  assertAutomationJobTransition,
  canTransitionAutomationJob,
  parseOperatorInstruction,
  validateAutomationIdempotencyKey,
} from "./orchestrator.js";

describe("operator instruction parser", () => {
  it("parses customer, program, institution, deadline, and optional site URL", () => {
    const parsed = parseOperatorInstruction(
      "Apply for Karim Rahman to CSE department at XYZ University by 2027-01-15 at https://apply.xyz.edu/admissions",
    );

    expect(parsed).toMatchObject({
      customerName: "Karim Rahman",
      programName: "CSE department",
      institutionName: "XYZ University",
      deadline: "2027-01-15",
      siteUrl: "https://apply.xyz.edu/admissions",
      readyForPlanning: true,
      clarificationQuestions: [],
    });
  });

  it("asks clarification questions for missing instruction fields", () => {
    const parsed = parseOperatorInstruction("Apply for Karim");

    expect(parsed.customerName).toBe("Karim");
    expect(parsed.institutionName).toBeUndefined();
    expect(parsed.programName).toBeUndefined();
    expect(parsed.deadline).toBeUndefined();
    expect(parsed.readyForPlanning).toBe(false);
    expect(parsed.clarificationQuestions).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/institution|destination/i),
        expect.stringMatching(/program|position|post/i),
        expect.stringMatching(/deadline/i),
      ]),
    );
  });

  it("rejects empty, non-string, and oversized instructions", () => {
    expect(() => parseOperatorInstruction("   ")).toThrow(/instruction/i);
    expect(() => parseOperatorInstruction(123)).toThrow(/instruction/i);
    expect(() => parseOperatorInstruction("a".repeat(2001))).toThrow(/instruction/i);
  });

  it("validates safe idempotency keys", () => {
    expect(validateAutomationIdempotencyKey("  instruction-1234  ")).toBe("instruction-1234");
    expect(() => validateAutomationIdempotencyKey("short")).toThrow(/idempotency/i);
    expect(() => validateAutomationIdempotencyKey("bad key with spaces")).toThrow(/idempotency/i);
  });
});

describe("automation job state machine", () => {
  it("defines transitions through the full autopilot lifecycle", () => {
    expect(canTransitionAutomationJob("instruction_received", "planning")).toBe(true);
    expect(canTransitionAutomationJob("planning", "site_discovery")).toBe(true);
    expect(canTransitionAutomationJob("site_discovery", "requirements_discovered")).toBe(true);
    expect(canTransitionAutomationJob("requirements_discovered", "gap_analysis")).toBe(true);
    expect(canTransitionAutomationJob("gap_analysis", "awaiting_documents")).toBe(true);
    expect(canTransitionAutomationJob("awaiting_documents", "documents_ready")).toBe(true);
    expect(canTransitionAutomationJob("documents_ready", "filling")).toBe(true);
    expect(canTransitionAutomationJob("filling", "ready_for_submission")).toBe(true);
    expect(canTransitionAutomationJob("ready_for_submission", "awaiting_approval")).toBe(true);
    expect(canTransitionAutomationJob("awaiting_approval", "submitting")).toBe(true);
    expect(canTransitionAutomationJob("submitting", "submitted")).toBe(true);

    expect(() => assertAutomationJobTransition("instruction_received", "submitted")).toThrow(
      /transition/i,
    );
    expect(canTransitionAutomationJob("submitted", "planning")).toBe(false);
    expect(canTransitionAutomationJob("cancelled", "planning")).toBe(false);
  });

  it("supports pause/resume, retry, and human-handoff transitions", () => {
    expect(canTransitionAutomationJob("filling", "paused")).toBe(true);
    expect(canTransitionAutomationJob("filling", "ai_processing")).toBe(true);
    expect(canTransitionAutomationJob("ai_processing", "ready_for_submission")).toBe(true);
    expect(canTransitionAutomationJob("ai_processing", "awaiting_clarification")).toBe(true);
    expect(canTransitionAutomationJob("paused", "ai_processing")).toBe(true);
    expect(canTransitionAutomationJob("paused", "filling")).toBe(true);
    expect(canTransitionAutomationJob("filling", "awaiting_human_handoff")).toBe(true);
    expect(canTransitionAutomationJob("awaiting_human_handoff", "filling")).toBe(true);
    expect(canTransitionAutomationJob("failed", "planning")).toBe(true);
    expect(canTransitionAutomationJob("needs_review", "planning")).toBe(true);
    expect(canTransitionAutomationJob("submitting", "needs_review")).toBe(true);
    expect(canTransitionAutomationJob("submitting", "cancelled")).toBe(false);
  });

  it("classifies active, waiting, and terminal statuses", () => {
    expect(AUTOMATION_JOB_STATUSES).toEqual(
      expect.arrayContaining(["instruction_received", "awaiting_documents", "submitted"]),
    );
    expect(AUTOMATION_TERMINAL_STATUSES).toEqual(["submitted", "failed", "cancelled"]);
    expect(AUTOMATION_WAITING_STATUSES).toEqual(
      expect.arrayContaining([
        "awaiting_documents",
        "awaiting_human_handoff",
        "awaiting_approval",
        "paused",
      ]),
    );
    expect(AUTOMATION_ACTIVE_STATUSES).toEqual(
      expect.arrayContaining([
        "planning",
        "site_discovery",
        "gap_analysis",
        "filling",
        "submitting",
      ]),
    );
    expect(AUTOMATION_ACTIVE_STATUSES).not.toContain("submitted");
  });
});
