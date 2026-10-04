/**
 * Seam between "events were committed" and "events reach their consumers". Phase 1: an in-process
 * dispatcher claims pending outbox rows and calls local handlers. Phase 2 replaces it with the RabbitMQ
 * relay behind this same port; the repositories and the handlers do not change.
 */
export interface EventDispatcher {
  /** A transaction that wrote outbox rows committed: wake up and deliver without waiting for the next poll. */
  nudge(): void;
}
