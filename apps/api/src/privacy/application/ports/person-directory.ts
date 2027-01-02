export interface KnownContact {
  readonly contactId: string;
  readonly displayName: string;
  readonly email: string;
  readonly companyName: string | null;
}

/** One whose data are frozen, and since when (ADR-0191 §5). */
export interface FrozenContact extends KnownContact {
  readonly frozenAt: Date;
}

/** Implemented by the contacts context: who may be the person of a request (ADR-0191 §1), in every product. Only the officer reads it: it carries names and addresses. */
export interface PersonDirectory {
  /** The contacts with exactly that address. */
  byEmail(email: string): Promise<readonly KnownContact[]>;
  /** The contacts whose name has every word, or the beginning of one, whatever the letter case and the accents: the newest first, at most `limit`. */
  byName(name: string, limit: number): Promise<readonly KnownContact[]>;
  /** In any order. One that does not exist, or what is not an id, is left out. */
  byIds(contactIds: readonly string[]): Promise<readonly KnownContact[]>;
  /** Which of them have their data frozen now. */
  frozenAmong(contactIds: readonly string[]): Promise<readonly string[]>;
  /** The ones whose data are frozen, the latest first, at most `limit`; `after` is the last one of the page before. */
  frozen(page: { readonly limit: number; readonly after?: Pick<FrozenContact, 'contactId' | 'frozenAt'> | undefined }): Promise<readonly FrozenContact[]>;
}
