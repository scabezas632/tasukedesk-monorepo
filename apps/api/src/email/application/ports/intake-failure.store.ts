/**
 * How many times handling a message failed on its own (review rounds 2 and 4: no poison message). A message that keeps failing is quarantined after a
 * bounded number of attempts spanning a minimum time, so it never blocks its mailbox; the count of one message is forgotten after a while.
 */
export interface IntakeFailureStore {
  /** Records one more failure of the message: how many there are now, and when the first one was. */
  recordFailure(mailboxId: string, providerMessageId: string, now: Date): Promise<{ readonly attempts: number; readonly since: Date }>;
}

/**
 * Tells an outage of the infrastructure (the database, a network, a timeout) from a fault the message itself causes. An outage defers the whole poll and
 * counts toward nothing: it never quarantines a message.
 */
export interface IntakeFaults {
  isTransient(error: unknown): boolean;
}
