/** Implemented by the products context, over the organization of the work in progress. Whoever reads a bulletin may have no role in them (ADR-0173 §9). */
export interface BulletinProducts {
  /** The name of each one, active or not; an id with no product is left out. */
  namesOf(productIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
