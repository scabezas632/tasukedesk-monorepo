/** Records that only have a period: nothing else says when they go (ADR-0191 §6). */
export interface ExpiredRecords {
  /** Deletes the ones of before that date, the oldest first and `limit` at most, and says how many. */
  deleteBefore(before: Date, limit: number): Promise<number>;
}
