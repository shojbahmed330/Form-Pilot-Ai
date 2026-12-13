import {
  QUEUE_JOB_STATES,
  QueueError,
  type QueueClaim,
  type QueueConsumer,
  type QueueJobState,
  type QueueLease,
} from "@formpilot/shared/jobs";

export {
  QUEUE_JOB_STATES,
  type QueueClaim,
  type QueueConsumer,
  type QueueJobState,
  type QueueLease,
};

export const QUEUE_JOB_TRANSITIONS: Record<QueueJobState, readonly QueueJobState[]> = {
  queued: ["leased", "cancelled"],
  leased: ["completed", "failed", "queued", "cancelled"],
  completed: [],
  failed: [],
  cancelled: [],
};

export class QueueTransitionError extends QueueError {
  readonly from: QueueJobState;
  readonly to: QueueJobState;

  constructor(from: QueueJobState, to: QueueJobState) {
    super("invalid_transition", `Invalid queue transition from ${from} to ${to}.`);
    this.name = "QueueTransitionError";
    this.from = from;
    this.to = to;
  }
}

export function assertQueueJobTransition(from: QueueJobState, to: QueueJobState): void {
  if (!QUEUE_JOB_TRANSITIONS[from].includes(to)) {
    throw new QueueTransitionError(from, to);
  }
}
