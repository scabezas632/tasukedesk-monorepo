/** What a reading of the bulletins depends on, of whoever reads. */
export interface CustomerFacts {
  /** The company Tasuke has now of the contact (ADR-0032 says who gives it); `null` without one. */
  readonly companyId: string | null;
  /** The bulletins they said «Me pasa lo mismo» of. */
  readonly affectedBy: ReadonlySet<string>;
}

/** Somebody who said that it happens to them too. Never their address. */
export interface AffectedCustomer {
  /** Of the contact. */
  readonly id: string;
  readonly displayName: string;
  readonly companyId: string | null;
  readonly at: Date;
  /** ADR-0191 §5: since when their data are frozen; absent when they are not. */
  readonly frozenAt?: Date;
}

export interface AffectedCustomersPage {
  /** Only the contacts that one of these products knows (ADR-0032). */
  readonly productIds: readonly string[];
  readonly limit: number;
  /** The place of the last one of the page before. */
  readonly after?: { readonly at: Date; readonly id: string };
}

/**
 * The customers of the organization of the work in progress. The contacts context implements it and keeps what they said beside each contact, so whatever deletes a contact deletes
 * it too (ADR-0173 §10). Saying it is no change of the contact: it moves no version and records no event.
 */
export interface BulletinCustomers {
  factsOf(contactId: string): Promise<CustomerFacts>;
  /** Once for each contact and bulletin: said again, the first date stays. A contact that is no longer there says nothing. */
  markAffected(said: { readonly contactId: string; readonly bulletinId: string; readonly at: Date }): Promise<void>;
  /** What each of those contacts said and when, the first first: what is told to the person (ADR-0191 §3). */
  saidBy(contactIds: readonly string[]): Promise<ReadonlyArray<{ readonly bulletinId: string; readonly at: Date }>>;
  /** How many said it of each. One that nobody said it of is left out. */
  affectedCounts(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** Who said it of one, the last one first, and how many they are besides the page. */
  affectedOf(bulletinId: string, page: AffectedCustomersPage): Promise<{ readonly total: number; readonly customers: readonly AffectedCustomer[] }>;
  /** Every contact stops having said it. */
  forgetAffected(bulletinId: string): Promise<void>;
}
