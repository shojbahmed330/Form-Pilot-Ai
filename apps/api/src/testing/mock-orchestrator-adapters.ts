import type {
  AutomationAdapters,
  CustomerMatch,
  DiscoveryStageInput,
  DocumentRequestStagePort,
  GapStagePort,
  RequirementsStagePort,
  AiFillStagePort,
  SnapshotStagePort,
  SubmissionStagePort,
  NotificationPort,
  StaffCustomerAuthorizationPort,
} from "../orchestrator/types.js";

export type MockOrchestratorFailure = {
  times: number;
  error: Error;
};

export type MockOrchestratorAdapterOptions = {
  customerMatches?: CustomerMatch[];
  customerAuthorized?: boolean;
  hasMissingDocuments?: boolean;
  requiresApproval?: boolean;
  submissionStatus?: "submitted" | "needs_review" | "queued";
  submissionAttemptId?: string;
  receiptReference?: string;
  aiNeedsInput?: string[];
  costs?: Partial<
    Record<
      | "discovery"
      | "requirements"
      | "gap"
      | "documentRequests"
      | "aiFill"
      | "snapshot"
      | "submission",
      number
    >
  >;
  fail?: Partial<
    Record<
      | "discovery"
      | "requirements"
      | "gap"
      | "documentRequests"
      | "aiFill"
      | "snapshot"
      | "submission",
      MockOrchestratorFailure
    >
  >;
};

export type MockOrchestratorCalls = {
  resolveByName: Array<{ tenantId: string; name: string }>;
  authorizeCustomer: Array<Parameters<StaffCustomerAuthorizationPort["authorizeCustomer"]>[0]>;
  discovery: DiscoveryStageInput[];
  requirements: Array<Parameters<RequirementsStagePort["createRequirementSet"]>[0]>;
  gap: Array<Parameters<GapStagePort["analyze"]>[0]>;
  documentRequests: Array<Parameters<DocumentRequestStagePort["createRequest"]>[0]>;
  aiFill: Array<Parameters<AiFillStagePort["prepare"]>[0]>;
  snapshot: Array<Parameters<SnapshotStagePort["createSnapshot"]>[0]>;
  submission: Array<Parameters<SubmissionStagePort["enqueueSubmission"]>[0]>;
  notifications: Array<Parameters<NotificationPort["notify"]>[0]>;
};

export type MockOrchestratorFixture = {
  adapters: AutomationAdapters;
  calls: MockOrchestratorCalls;
};

const IDS = {
  integrationId: "11111111-1111-4111-8111-111111111111",
  integrationRevisionId: "22222222-2222-4222-8222-222222222222",
  requirementSetId: "33333333-3333-4333-8333-333333333333",
  gapReportId: "44444444-4444-4444-8444-444444444444",
  requestId: "55555555-5555-4555-8555-555555555555",
  snapshotId: "66666666-6666-4666-8666-666666666666",
  snapshotHash: "a".repeat(64),
};

type FailureStage = keyof NonNullable<MockOrchestratorAdapterOptions["fail"]>;

export function createMockOrchestratorAdapters(
  options: MockOrchestratorAdapterOptions = {},
): MockOrchestratorFixture {
  const remainingFailures = new Map<FailureStage, number>();

  for (const [stage, failure] of Object.entries(options.fail ?? {})) {
    if (failure !== undefined) {
      remainingFailures.set(stage as FailureStage, failure.times);
    }
  }

  const maybeFail = (stage: FailureStage): void => {
    const remaining = remainingFailures.get(stage) ?? 0;

    if (remaining <= 0) {
      return;
    }

    remainingFailures.set(stage, remaining - 1);
    const failure = options.fail?.[stage];

    if (failure !== undefined) {
      throw failure.error;
    }
  };

  const calls: MockOrchestratorCalls = {
    resolveByName: [],
    authorizeCustomer: [],
    discovery: [],
    requirements: [],
    gap: [],
    documentRequests: [],
    aiFill: [],
    snapshot: [],
    submission: [],
    notifications: [],
  };

  const costFor = (
    stage: keyof NonNullable<MockOrchestratorAdapterOptions["costs"]>,
  ): { costCents?: number } => {
    const costCents = options.costs?.[stage];
    return costCents === undefined ? {} : { costCents };
  };

  const adapters: AutomationAdapters = {
    customerResolver: {
      async resolveByName(input) {
        calls.resolveByName.push(input);
        return options.customerMatches ?? [];
      },
    },
    async authorizeCustomer(input) {
      calls.authorizeCustomer.push(input);
      return options.customerAuthorized ?? true;
    },
    discovery: {
      async discover(input) {
        calls.discovery.push(input);
        maybeFail("discovery");
        return {
          integrationId: IDS.integrationId,
          integrationRevisionId: IDS.integrationRevisionId,
          ...costFor("discovery"),
        };
      },
    },
    requirements: {
      async createRequirementSet(input) {
        calls.requirements.push(input);
        maybeFail("requirements");
        return { requirementSetId: IDS.requirementSetId, ...costFor("requirements") };
      },
    },
    gap: {
      async analyze(input) {
        calls.gap.push(input);
        maybeFail("gap");
        return {
          gapReportId: IDS.gapReportId,
          hasMissingItems: options.hasMissingDocuments ?? false,
          ...costFor("gap"),
        };
      },
    },
    documentRequests: {
      async createRequest(input) {
        calls.documentRequests.push(input);
        maybeFail("documentRequests");
        return { requestId: IDS.requestId, ...costFor("documentRequests") };
      },
    },
    aiFill: {
      async prepare(input) {
        calls.aiFill.push(input);
        maybeFail("aiFill");
        return {
          fields: [{ key: "full_name", value: "Karim Rahman" }],
          needsInput: options.aiNeedsInput ?? [],
          ...costFor("aiFill"),
        };
      },
    },
    snapshot: {
      async createSnapshot(input) {
        calls.snapshot.push(input);
        maybeFail("snapshot");
        return {
          snapshotId: IDS.snapshotId,
          snapshotHash: IDS.snapshotHash,
          requiresApproval: options.requiresApproval ?? false,
          ...costFor("snapshot"),
        };
      },
    },
    submission: {
      async enqueueSubmission(input) {
        calls.submission.push(input);
        maybeFail("submission");
        const status = options.submissionStatus ?? "submitted";
        const receiptReference =
          status === "submitted" ? (options.receiptReference ?? "RECEIPT-001") : undefined;
        return {
          status,
          ...(receiptReference === undefined ? {} : { receiptReference }),
          ...(status === "queued" && options.submissionAttemptId !== undefined
            ? { attemptId: options.submissionAttemptId }
            : {}),
          ...costFor("submission"),
        };
      },
    },
    notifications: {
      async notify(input) {
        calls.notifications.push(input);
      },
    },
  };

  return { adapters, calls };
}
