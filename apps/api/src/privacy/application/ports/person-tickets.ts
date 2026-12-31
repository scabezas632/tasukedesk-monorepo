import type { PersonMarks } from '../../domain/erasure-plan.js';

export interface PersonTicket {
  readonly id: string;
  readonly number: string;
  /** What tells it apart for the officer; `null` for a ticket without one. */
  readonly subject: string | null;
  readonly openedAt: Date;
  /** Somebody still has to attend it: not solved, closed nor discarded. */
  readonly open: boolean;
}

export type TicketReference = Pick<PersonTicket, 'id' | 'number'>;

/** A message that somebody else wrote and that names the person. */
export interface Mention {
  readonly messageId: string;
  readonly ticketId: string;
  readonly ticketNumber: string;
  readonly writtenAt: Date;
  /** An internal note. */
  readonly internal: boolean;
  /** The part of the text that names them. */
  readonly around: string;
}

/** Implemented by the ticketing context: the tickets of a person (ADR-0191 §4). Only the officer reads it. */
export interface PersonTickets {
  /** How many each contact opened. One without any is left out. */
  countOf(contactIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** The ones those contacts opened and the ones that repeat them: split, moved, a follow-up, or an internal request born from them, and so on. The newest first. */
  openedBy(contactIds: readonly string[]): Promise<readonly PersonTicket[]>;
  /** The tickets of somebody else, not in `except`, where they wrote or one of their addresses is or was in copy. */
  takenPartIn(marks: PersonMarks, except: readonly string[]): Promise<readonly TicketReference[]>;
  /** The messages of those tickets, not written by any of the contacts, where `find` finds the person: it answers what is around, or nothing. The newest first. */
  mentionsIn(ticketIds: readonly string[], contactIds: readonly string[], find: (text: string) => string | undefined): Promise<readonly Mention[]>;
  /** What those tickets hold, of whoever wrote it. */
  contentOf(ticketIds: readonly string[]): Promise<{ readonly messages: number; readonly files: number }>;
}
