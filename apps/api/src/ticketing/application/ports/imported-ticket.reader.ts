import type { ImportSystem } from '../../domain/ticket-vocabulary.js';

/** A ticket an earlier import brought from another help desk (ADR-0078 §2): its id and number here, and its id there. Ids only, nothing personal. */
export interface ImportedTicketRow {
  readonly id: string;
  readonly number: string;
  /** The ticket's id in the source help desk (`12345` of `zendesk:12345`). */
  readonly sourceId: string;
}

export interface ImportedTicketsQuery {
  readonly system: ImportSystem;
  readonly limit: number;
  /** The id of the last row of the page before; absent for the first page. */
  readonly afterId?: string;
}

/**
 * The tickets of the organization of the context that an import brought from `system` and that a new pass could still modify (ADR-0106 §1-§2: in a status of
 * a product that is not CLOSED; never one in triage or discarded), a page at a time, oldest id first. The keyset is the id alone, which nothing a re-sync
 * writes can move, so a run that writes while it pages sees every ticket once. Whether a ticket was answered here is the use case's to ask.
 */
export interface ImportedTicketReader {
  modifiablePage(query: ImportedTicketsQuery): Promise<readonly ImportedTicketRow[]>;
}
