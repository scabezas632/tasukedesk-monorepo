import type { PersonMarks } from '../../domain/erasure-plan.js';

/**
 * ADR-0191 §3: what each context keeps of a person, as it is told to them. Everything here may reach the person, except what is said to be only for the officer.
 */

// What they wrote to the help desk. Implemented by the ticketing context.

/** `INCLUDED`: its content is there. `EXPIRED`: the retention of the files deleted it (ADR-0072). `UNAVAILABLE`: nobody may open it, as one the scanner stopped. */
export type DisclosedFileState = 'INCLUDED' | 'EXPIRED' | 'UNAVAILABLE';

export interface DisclosedFile {
  readonly id: string;
  /** `null` once it is not known. */
  readonly name: string | null;
  readonly size: number;
  readonly state: DisclosedFileState;
}

export interface DisclosedMessage {
  readonly writtenAt: Date;
  /** `PERSON`: one of the contacts that are the person. `OTHER_PERSON`: another customer, who was in copy. */
  readonly author: 'PERSON' | 'OTHER_PERSON' | 'SUPPORT';
  /** As its customer reads it, in plain text. */
  readonly text: string;
  readonly files: readonly DisclosedFile[];
}

/** What the widget said of where they were when they wrote. */
export interface DisclosedContext {
  readonly pageUrl: string | null;
  readonly pageTitle: string | null;
  readonly browser: string | null;
  readonly system: string | null;
  readonly screen: string | null;
  readonly language: string | null;
}

export interface DisclosedTicket {
  readonly id: string;
  readonly number: string;
  /** `OPENED`: the person's, with its public conversation. `TAKEN_PART`: of somebody else, and it carries only what the person wrote: no subject, no field, no context. */
  readonly of: 'OPENED' | 'TAKEN_PART';
  readonly productName: string | null;
  readonly topicName: string | null;
  /** As the customer reads it, never the one the team works with. */
  readonly subject: string | null;
  readonly openedAt: Date;
  readonly solvedAt: Date | null;
  readonly context: DisclosedContext | null;
  /** The ones the customer sees, with what they say in words. `files`: of a field of files, whose `text` is empty. */
  readonly fields: ReadonlyArray<{ readonly label: string; readonly text: string; readonly files: readonly DisclosedFile[] }>;
  /** The oldest first. */
  readonly messages: readonly DisclosedMessage[];
  /**
   * Only for who writes the file, to take them out of every text of this ticket: the names and the addresses of the other people who were in copy or wrote in it. Never of the
   * person, nor of who works here; of the help desk it was imported from, its agents are here too, since nobody knows which ones they were.
   */
  readonly others: readonly string[];
}

export interface PersonConversations {
  /** One at a time, the oldest first: a person may have thousands. The ones that were erased are left out. */
  ofPerson(marks: PersonMarks): AsyncIterable<DisclosedTicket>;
  /** The content of a file that is `INCLUDED`; `undefined` when it is not there any more. */
  openFile(fileId: string): Promise<AsyncIterable<Uint8Array> | undefined>;
}

// What the team wrote among themselves. Only the officer reads it, and it never goes in the file (golden rule 2).

/**
 * `NOTE`: an internal note. `REQUEST`: a message of an internal request born from the ticket. `ESCALATION`: what somebody wrote in an escalation. `SUBJECT`: the one the team works
 * with, when it is another one. `FIELD`: the value of a field the customer does not see. `TAGS`: the tags of the ticket.
 */
export const INTERNAL_TEXT_KINDS = ['NOTE', 'REQUEST', 'ESCALATION', 'SUBJECT', 'FIELD', 'TAGS'] as const;
export type InternalTextKind = (typeof INTERNAL_TEXT_KINDS)[number];

export interface InternalText {
  readonly kind: InternalTextKind;
  /** Of a field, its name; `null` for the others. */
  readonly label: string | null;
  /** `null` when it is not known. */
  readonly writtenAt: Date | null;
  readonly text: string;
}

/** Implemented by the ticketing and the escalations contexts. `ticketIds`: of the tickets the person opened, and of the internal requests born from them. */
export interface InternalTextSource {
  readonly context: 'ticketing' | 'escalations';
  /** How many each ticket has. One without any is left out. */
  countOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** Whole, the oldest first. As many as `countOf` says. */
  textsOf(ticketId: string): Promise<readonly InternalText[]>;
}

// What the other contexts keep.

export interface DisclosedContact {
  readonly name: string;
  readonly email: string;
  readonly companyName: string | null;
  /** How each product names them. */
  readonly identities: ReadonlyArray<{ readonly productName: string | null; readonly externalUserId: string }>;
}

export interface DisclosedSurvey {
  readonly ticketId: string;
  readonly sentAt: Date;
  readonly answeredAt: Date | null;
  readonly rating: string | null;
  readonly reasons: readonly string[];
  readonly comment: string | null;
}

/** `title`: `null` when what they read does not exist any more. */
export interface DisclosedLearning {
  readonly readings: ReadonlyArray<{ readonly title: string | null; readonly readAt: Date; readonly helped: boolean | null }>;
  readonly exams: ReadonlyArray<{ readonly title: string | null; readonly answeredAt: Date; readonly right: number; readonly total: number; readonly passed: boolean }>;
  readonly progress: ReadonlyArray<{ readonly kind: 'ARTICLE' | 'COURSE' | 'PATH' | 'EXAM'; readonly title: string | null; readonly at: Date }>;
  readonly certificates: ReadonlyArray<{ readonly title: string; readonly academyName: string; readonly name: string; readonly earnedOn: string; readonly annulled: boolean }>;
}

/** An incident they said «Me pasa lo mismo» of. */
export interface DisclosedIncident {
  readonly title: string | null;
  readonly at: Date;
}

export interface PersonDataSections {
  readonly contacts: readonly DisclosedContact[];
  readonly satisfaction: readonly DisclosedSurvey[];
  readonly knowledge: DisclosedLearning;
  readonly bulletins: readonly DisclosedIncident[];
}
export type DisclosingContext = keyof PersonDataSections;

/** Implemented by each context, over its own collections and in the organization in progress. */
export interface PersonDataSource<C extends DisclosingContext> {
  readonly context: C;
  /** The oldest first, whatever it has. */
  read(contactIds: readonly string[]): Promise<PersonDataSections[C]>;
}

type Registered = { [C in DisclosingContext]?: PersonDataSource<C> };

/** Filled when the module of each context is built, as `PersonalDataHolders`. */
export class PersonDataSources {
  private readonly sources: Registered = {};
  private readonly internal = new Map<InternalTextSource['context'], InternalTextSource>();

  register<C extends DisclosingContext>(source: PersonDataSource<C>): void {
    if (this.sources[source.context] !== undefined) throw new Error(`Two sources of personal data for ${source.context}`);
    (this.sources as Record<DisclosingContext, unknown>)[source.context] = source;
  }

  /** A context without one is a bug: the person would not be told, and nobody would know. */
  of<C extends DisclosingContext>(context: C): PersonDataSource<C> {
    const source: PersonDataSource<C> | undefined = this.sources[context];
    if (source === undefined) throw new Error(`Nobody tells the personal data of ${context}`);
    return source;
  }

  registerInternal(source: InternalTextSource): void {
    if (this.internal.has(source.context)) throw new Error(`Two sources of internal texts for ${source.context}`);
    this.internal.set(source.context, source);
  }

  internalTexts(): readonly InternalTextSource[] {
    return (['ticketing', 'escalations'] as const).map((context) => {
      const source = this.internal.get(context);
      if (source === undefined) throw new Error(`Nobody tells the internal texts of ${context}`);
      return source;
    });
  }
}
