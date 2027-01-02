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

/** `SUBJECT`: of a ticket of somebody else. */
export type MentionKind = 'MESSAGE' | 'NOTE' | 'SUBJECT';

/** Something that somebody else wrote and that names the person. */
export interface Mention {
  /** The id of the message or, for a subject, of its ticket. */
  readonly textId: string;
  readonly kind: MentionKind;
  readonly ticketId: string;
  readonly ticketNumber: string;
  readonly writtenAt: Date;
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

export interface TextsOfTicket {
  readonly messageIds: readonly string[];
  readonly describes: boolean;
}

/** Implemented by the ticketing context: the tickets of a person (ADR-0191 §4). Only the officer reads it. */
export interface PersonTickets {
  /** How many each contact opened. One without any is left out. */
  countOf(contactIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /**
   * The ones those contacts opened and the ones that repeat them: split, moved, a follow-up, or an internal request born from them, and so on. The newest first. Never the one
   * that another customer opened from one of them: that one is theirs (`continuedByOthers`).
   */
  openedBy(contactIds: readonly string[]): Promise<readonly PersonTicket[]>;
  /**
   * The ones those contacts opened themselves, as they know them: the newest first, without the ones that were erased nor any internal request, which no customer knows of
   * (ADR-0110 §2).
   */
  ownedBy(contactIds: readonly string[]): Promise<readonly PersonTicket[]>;
  /** The tickets of somebody else where those contacts wrote, as they know them: without the ones that were erased nor any internal request. */
  wroteIn(contactIds: readonly string[]): Promise<readonly TicketReference[]>;
  /** By ticket, the internal requests born from it, and the ones born from those. One without any is left out. */
  requestsFrom(ticketIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>>;
  /** The tickets of somebody else, not in `except`, where they wrote or one of their addresses is or was in copy. */
  takenPartIn(marks: PersonMarks, except: readonly string[]): Promise<readonly TicketReference[]>;
  /**
   * The tickets that were made from any of these and are of somebody else, and the ones made from those: when somebody in copy writes to a closed ticket, the follow-up is theirs.
   * `ticketIds`: every ticket of the person.
   */
  continuedByOthers(ticketIds: readonly string[]): Promise<readonly TicketReference[]>;
  /** The subjects of those tickets and their messages, not written by any of the contacts, where `find` finds the person: it answers what is around, or nothing. The newest first. */
  mentionsIn(ticketIds: readonly string[], contactIds: readonly string[], find: (text: string) => string | undefined): Promise<readonly Mention[]>;
  /** What those tickets hold, of whoever wrote it. */
  contentOf(ticketIds: readonly string[]): Promise<{ readonly messages: number; readonly files: number }>;
  /** Of the tickets that are erased whole, and of what those contacts wrote in the others. Empty once it is erased: whoever needs it asks before. */
  tracesOf(reach: Pick<ErasureReach, 'contactIds' | 'erased' | 'inCopy'>): Promise<ErasureTraces>;
  /**
   * In each of those tickets of somebody else, the messages that go: what those contacts wrote and the chosen `texts`. `describes`: one of them is the first message, or the subject
   * is chosen, and that is what the ticket is known by wherever it is copied. Nothing of it can be known once it is erased.
   */
  textsToErase(ticketIds: readonly string[], contactIds: readonly string[], texts: readonly string[]): Promise<ReadonlyMap<string, TextsOfTicket>>;
  /** Every address in copy of those tickets, of whoever it is. */
  addressesIn(ticketIds: readonly string[]): Promise<readonly string[]>;
}

/** Implemented by the ticketing context too: who still has something of theirs in a ticket, so that nobody else is taken for idle (ADR-0191 §6). */
export interface PeopleWithTickets {
  /** Which of them have a ticket that was not erased: theirs, or one of somebody else where they wrote or their address is or was in copy. */
  whoHasTickets(people: ReadonlyArray<{ readonly contactId: string; readonly address: string }>): Promise<readonly string[]>;
}
