/**
 * How many times intake failed on a message of a mailbox (review round 2: no poison message). A message that keeps failing is quarantined after a bounded
 * number of attempts, so it never blocks its mailbox; the count of one message is forgotten after a while.
 */
export interface IntakeFailureStore {
  /** Records one more failure of the message and answers how many there are now. */
  recordFailure(mailboxId: string, providerMessageId: string, now: Date): Promise<number>;
}
