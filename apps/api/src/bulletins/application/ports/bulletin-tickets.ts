/** The linked tickets of one product: how many, and how many of them are neither solved nor closed. */
export interface LinkedProductTickets {
  readonly productId: string;
  readonly count: number;
  readonly openCount: number;
}

/** The tickets of the organization of the work in progress: the ticketing context keeps, with each one, the bulletin it is linked to (ADR-0173 §5). */
export interface BulletinTickets {
  /** How many are linked to each, of every product and without the discarded ones; one with none is left out. Which ones they are is Desk's to say, to whoever may see them (§9). */
  linkedCounts(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** Those same tickets of one bulletin, by product and in no order. */
  linkedByProduct(bulletinId: string): Promise<readonly LinkedProductTickets[]>;
}
