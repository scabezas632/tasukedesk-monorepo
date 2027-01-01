import type { TicketActivityEntry } from './ticket-activity.js';

/** What is left where the name of a file was: the contract of the history asks for one, and the panel writes a dash for whatever it does not know. */
export const NO_FILE_NAME = '—';
/** What is left where the number of an imported ticket in its help desk was, which leads to the same conversation there. */
export const NO_EXTERNAL_NUMBER = '-';

/**
 * A line of the history of a ticket without what it keeps of a person, which is what an erasure leaves of it (`TicketHistoryTexts`, ADR-0191 §4): that something happened, when and
 * by whom. For whoever is not shown the data of a frozen ticket (§5).
 */
export function withoutWords(entry: TicketActivityEntry): TicketActivityEntry {
  const { fact } = entry;
  switch (fact.type) {
    case 'CUSTOM_FIELDS_CHANGED':
      return { ...entry, fact: { ...fact, changes: fact.changes.map((change) => ({ ...change, from: null, to: null })) } };
    case 'ATTACHMENT_OBTAINED':
      return { ...entry, fact: { ...fact, fileName: NO_FILE_NAME } };
    case 'SATISFACTION_RATED':
      return { ...entry, fact: { ...fact, comment: null } };
    case 'TICKET_IMPORTED':
      return { ...entry, fact: { ...fact, externalNumber: NO_EXTERNAL_NUMBER } };
    default:
      return entry;
  }
}
