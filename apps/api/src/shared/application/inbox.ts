/** Idempotent consumption: at most one effect per (consumer, event) even under redelivery (outbox-inbox). */
export interface Inbox {
  /**
   * Runs `work` once for this consumer and event. `work` and the inbox record commit together, so a failure
   * leaves no record and the event is retried. A second delivery returns `'duplicate'` and runs nothing.
   */
  runOnce(consumer: string, event: { readonly id: string; readonly type: string }, work: () => Promise<void>): Promise<InboxOutcome>;
}

export type InboxOutcome = 'processed' | 'duplicate';
