import type { DisclosedFileState, DisclosedIncident, DisclosedLearning, DisclosedSurvey, DisclosedTicket, DisclosedContact } from '../../application/ports/person-data.js';
import type { DataFileLanguage } from './data-file-words.js';

/** What the file says, with the other people already taken out: the JSON is this, and the page is made from it. Dates are ISO texts. */

type Said<T> = { [Key in keyof T]: T[Key] extends Date ? string : T[Key] extends Date | null ? string | null : T[Key] };

/** `MISSING`: its content was gone when the file was written. `path`: in the ZIP, `null` when it is not there. */
export interface FileAttachment {
  readonly name: string | null;
  readonly size: number;
  readonly state: DisclosedFileState | 'MISSING';
  readonly path: string | null;
}

export interface FileTicket extends Omit<Said<DisclosedTicket>, 'id' | 'others' | 'fields' | 'messages'> {
  readonly fields: ReadonlyArray<{ readonly label: string; readonly text: string; readonly files: readonly FileAttachment[] }>;
  readonly messages: ReadonlyArray<{ readonly writtenAt: string; readonly author: DisclosedTicket['messages'][number]['author']; readonly text: string; readonly files: readonly FileAttachment[] }>;
}

export interface FileHead {
  readonly version: 1;
  readonly language: DataFileLanguage;
  readonly timeZone: string;
  readonly organization: string;
  readonly requestNumber: string;
  readonly preparedAt: string;
  readonly addresses: readonly string[];
  readonly contacts: readonly DisclosedContact[];
}

export interface FileTail {
  readonly surveys: ReadonlyArray<Omit<Said<DisclosedSurvey>, 'ticketId'> & { readonly ticketNumber: string | null }>;
  readonly learning: DisclosedLearning;
  readonly incidents: ReadonlyArray<Said<DisclosedIncident>>;
  readonly internalTexts: { readonly extract: string | null; readonly notIncluded: number };
  readonly externalServices: ReadonlyArray<{ readonly destination: 'SLACK' | 'LINEAR' | 'GMAIL'; readonly tickets: number }>;
  readonly retention: { readonly filesKeptDays: number | null };
}
