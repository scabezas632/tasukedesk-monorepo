export interface IdleContact {
  readonly contactId: string;
  readonly address: string;
  readonly lastActivityAt: Date;
}

/** Implemented by the contacts context: who did nothing for longer than the period of the contacts (ADR-0191 §6). */
export interface IdleContacts {
  /** From `at` on, for the ones an older release stored without saying when they were last here. */
  startCounting(at: Date): Promise<void>;
  /** Who did nothing since `before`, with a ticket or not: the longest idle first, and `after` the last one of the page before. */
  next(before: Date, limit: number, after?: IdleContact): Promise<readonly IdleContact[]>;
  /** The ones among these that did not come back meanwhile. */
  stillIdle(contactIds: readonly string[], before: Date): Promise<readonly string[]>;
}
