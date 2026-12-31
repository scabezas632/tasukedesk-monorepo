import type { PersonMarks } from '../../domain/erasure-plan.js';
import type { ErasureReach } from '../../domain/erasure-run.js';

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

/** What is outside and would bring back what is erased (ADR-0191 §8). */
export interface ErasureTraces {
  /** The ids the tickets had in the help desk they were imported from. */
  readonly imports: readonly string[];
  /** The `Message-ID` of each e-mail. */
  readonly mails: readonly string[];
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
  /** Of the tickets that are erased whole, and of what those contacts wrote in the others. Empty once it is erased: whoever needs it asks before. */
  tracesOf(reach: Pick<ErasureReach, 'contactIds' | 'erased' | 'inCopy'>): Promise<ErasureTraces>;
  /** Every address in copy of those tickets, of whoever it is. */
  addressesIn(ticketIds: readonly string[]): Promise<readonly string[]>;
}
