/** Somebody who reads the academy, as an editor is told of them. Never their address (golden rule 7). */
export interface ReaderName {
  readonly name: string;
  /** Theirs now; `null` without one. */
  readonly company: string | null;
  /** ADR-0191 §5: since when their data are frozen; absent when they are not. Whoever shows them to an agent asks; the person still reads their own name. */
  readonly frozenAt?: Date;
}

/** Who the readers of the academy are (ADR-0170 §9: «Ver quién completó»). Implemented by contacts. */
export interface KnowledgeReaderNames {
  /** By the id of each; somebody who is no longer there is left out. */
  namesOf(contactIds: readonly string[]): Promise<ReadonlyMap<string, ReaderName>>;
}
