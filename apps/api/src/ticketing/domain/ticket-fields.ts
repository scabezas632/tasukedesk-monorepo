import { characterCount } from '../../shared/kernel/text.js';
import type { ImportSystem } from './ticket-vocabulary.js';

/* The one form a ticket keeps each of its texts in, and what is read from them. */

const MAX_EXTERNAL_ID = 200;
const MAX_SUBJECT = 200;
/** How much of the first customer message a list shows (ADR-0039), in UTF-16 units, the length JavaScript and the wire (`maxLength`) count. */
export const EXCERPT_LENGTH = 140;
export const CONTROL_OR_SEPARATOR = /[\p{Cc}\p{Zl}\p{Zp}]/u;
/** The id of a ticket in its source help desk (ADR-0078): letters, digits, dots, dashes and underscores, never free text (the event contract bounds it). */
const SOURCE_ID = /^[A-Za-z0-9._-]+$/;

/**
 * The sender's id for a request in the one form a ticket keeps it, or `undefined` when it cannot be an id: trimmed, not empty, at
 * most 200 characters, with no control character and no line or paragraph separator. The key of idempotent intake is looked up
 * with it before a ticket is built, so the use case and `open` agree on what the same id is.
 */
export function cleanExternalId(raw: string): string | undefined {
  const id = raw.trim();
  return id === '' || id.length > MAX_EXTERNAL_ID || CONTROL_OR_SEPARATOR.test(id) ? undefined : id;
}

/**
 * A subject in the one form a ticket keeps it, or `undefined` when it cannot be one (ADR-0039): trimmed, in NFC (so 200 characters are 200 characters however the accents
 * were typed), 1 to 200 of them, on one line (no control character and no line or paragraph separator). The same rules as a name of the configuration, plus the single line.
 */
export function cleanSubject(raw: string): string | undefined {
  const subject = raw.trim().normalize('NFC');
  return subject === '' || characterCount(subject) > MAX_SUBJECT || CONTROL_OR_SEPARATOR.test(subject) ? undefined : subject;
}

const BLANKS = /[\s\p{Cc}]+/gu;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * What a list shows of the first customer message (ADR-0039): its first 140 characters with every run of blanks and control characters collapsed to one space. The cut is at
 * a grapheme boundary, so it never splits a surrogate pair, a letter from its accent or an emoji sequence: what does not fit whole is left out. Personal data, like the message.
 */
export function excerptOf(body: string): string {
  const text = body.replace(BLANKS, ' ').trim();
  if (text.length <= EXCERPT_LENGTH) return text;
  let kept = '';
  for (const { segment } of graphemes.segment(text)) {
    if (kept.length + segment.length > EXCERPT_LENGTH) break;
    kept += segment;
  }
  return kept.trimEnd();
}

/** What the customer reads as the subject of their ticket (ADR-0043): their own words, the original subject or else the excerpt of their first message. Never the working subject. */
export const customerSubjectOf = (ticket: { readonly originalSubject: string | null; readonly excerpt: string }): string => ticket.originalSubject ?? ticket.excerpt;

/**
 * The key an imported ticket keeps as its `externalId` (ADR-0078 §2): the source's id prefixed by the help desk it came from (`zendesk:12345`), so that it can
 * never meet the id of a request opened here. `undefined` when the id cannot be one (`cleanExternalId`). The import use case looks a ticket up by it.
 */
export function importedExternalId(system: ImportSystem, sourceId: string): string | undefined {
  const id = sourceId.trim();
  return SOURCE_ID.test(id) ? cleanExternalId(`${system.toLowerCase()}:${id}`) : undefined;
}

/** Where an imported ticket came from and the number it had there (ADR-0078 §5: «Zendesk #12345»), as the views and the history tell it. */
export interface ImportedSource {
  readonly importedFrom: ImportSystem;
  readonly externalNumber: string;
}

/**
 * The source of an imported ticket from what it keeps (`importedFrom` and its namespaced `externalId`), the inverse of `importedExternalId`; `undefined` for every
 * other ticket, a ticket a product opened with a key that only looks like an imported one included (it has no `importedFrom`).
 */
export function importedSourceOf(importedFrom: ImportSystem | undefined, externalId: string | null): ImportedSource | undefined {
  if (importedFrom === undefined || externalId === null) return undefined;
  const prefix = `${importedFrom.toLowerCase()}:`;
  const externalNumber = externalId.startsWith(prefix) ? externalId.slice(prefix.length) : '';
  return SOURCE_ID.test(externalNumber) ? { importedFrom, externalNumber } : undefined;
}

/** A real instant, not later than `now`: history happened before it is imported. */
export const isPastInstant = (instant: Date, now: Date): boolean => instant instanceof Date && !Number.isNaN(instant.getTime()) && instant <= now;
