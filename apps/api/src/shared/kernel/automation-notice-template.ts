import {
  AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX,
  AUTOMATION_MISSING_FIELDS_LINK_PLACEHOLDER,
  AUTOMATION_MISSING_FIELDS_PLACEHOLDER,
  AUTOMATION_NOTICE_CREATION_EVENT,
  AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS,
  automationCustomFieldPlaceholderOf,
  automationNoticePlaceholdersFor,
} from '@tasuke/contracts/automation-notice-placeholders';
import { Err, Ok } from './result.js';
import type { Result } from './result.js';
import { noticeTemplateNames, parseNoticeTemplate, renderNoticeTemplate } from './notice-template.js';
import type { NoticeTemplateProblem } from './notice-template.js';

/**
 * The fields of the customer notice an automation rule sends (ADR-0085 §3, §6, the limit of golden rule 1), from the one list of `@tasuke/contracts`: the
 * ticket number, the product's name, the contact's first name and the list of missing fields (ADR-0145 §2); never message content nor internal data. Kept in the kernel because two contexts read the
 * rule: automations validates the template when an admin saves it, ticketing renders it. The subpath import holds plain constants only (no zod).
 */
export const AUTOMATION_NOTICE_FIELDS: ReadonlySet<string> = new Set(automationNoticePlaceholdersFor(undefined));

/** The fields of a notice of a rule that runs when a ticket is created: the ones above and the ticket's subject, the sender's own then (ADR-0050 §2). */
export const AUTOMATION_NOTICE_FIELDS_AT_CREATION: ReadonlySet<string> = new Set(automationNoticePlaceholdersFor(AUTOMATION_NOTICE_CREATION_EVENT));

/**
 * ADR-0095 sections 6 and 10: the fields of a notice of a rule that runs on a ticket a move or a split into another product opened: the ones of every notice
 * and the number of the ticket it came from, which the customer knows. Never the reason, the team nor a note (golden rule 1).
 */
export const AUTOMATION_NOTICE_FIELDS_ON_PRODUCT_CHANGE: ReadonlySet<string> = new Set(automationNoticePlaceholdersFor(AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS[0]));

/** ADR-0145 §5: whether a parsed template carries the link to the page where the customer completes the missing fields. */
export const namesMissingFieldsLink = (template: string): boolean => noticeTemplateNames(template, AUTOMATION_MISSING_FIELDS_LINK_PLACEHOLDER);

/** ADR-0145 §2, §5: whether a parsed template asks for the missing fields, with their list or with the link, so it leaves only while there are some to ask for. */
export const namesMissingFields = (template: string): boolean => noticeTemplateNames(template, AUTOMATION_MISSING_FIELDS_PLACEHOLDER) || namesMissingFieldsLink(template);

/** A key a custom field may have (ADR-0118 §2): an ASCII letter, then letters, digits or `_`, up to 40 characters. */
const CUSTOM_FIELD_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const CUSTOM_FIELD_PLACEHOLDER = /\{\{\s*ticket\.fields\.([A-Za-z][A-Za-z0-9_]{0,39})\s*\}\}/g;

/**
 * ADR-0118 §13: `fields` and every `ticket.fields.<key>` of a key a field may have. Whether the rule may name that key (a field of its product, the customer sees
 * it in a customer notice, never a PAGE context field) is the catalog's, checked by the use case when the rule is saved.
 */
export function withCustomFieldPlaceholders(fields: ReadonlySet<string>): Pick<ReadonlySet<string>, 'has'> {
  return {
    has: (name: string): boolean =>
      fields.has(name) || (name.startsWith(AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX) && CUSTOM_FIELD_KEY.test(name.slice(AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX.length))),
  };
}

/** ADR-0118 §13: the custom field keys a text names as `{{ticket.fields.<key>}}`, once each, in the order they first appear. */
export const customFieldPlaceholderKeysOf = (text: string): string[] => [...new Set([...text.matchAll(CUSTOM_FIELD_PLACEHOLDER)].map((match) => match[1] as string))];

/**
 * ADR-0118 §13: fills every `{{ticket.fields.<key>}}` of a text in one pass with the text of its value (`byKey`), nothing for a key without one; every other
 * brace stays as written (the text of a rule's note has no other field).
 */
export const renderCustomFieldPlaceholders = (text: string, byKey: Readonly<Record<string, string>>): string =>
  text.replace(CUSTOM_FIELD_PLACEHOLDER, (_, key: string) => (Object.hasOwn(byKey, key) ? (byKey[key] as string) : ''));

/**
 * ADR-0118 §13: the value of every `ticket.fields.<key>` placeholder a text names, by placeholder, for `renderNoticeTemplate`: the text of its value in
 * `customFields`, nothing for a key without one. Which keys a template may be given is the caller's (golden rule 1 for what reaches the customer).
 */
export function customFieldPlaceholderValuesOf(text: string, customFields: Readonly<Record<string, string>> = {}): Record<string, string> {
  return Object.fromEntries(customFieldPlaceholderKeysOf(text).map((key): [string, string] => [automationCustomFieldPlaceholderOf(key), Object.hasOwn(customFields, key) ? (customFields[key] as string) : '']));
}

/** A plain-text body of up to 2,000 characters, counted as the acknowledgement's and the escalation notice's (ADR-0050 §2, ADR-0053 §2). */
export const MAX_AUTOMATION_NOTICE_LENGTH = 2000;

export type AutomationNoticeTemplateProblem = NoticeTemplateProblem | 'REQUIRED';

/**
 * A template as an admin saved it: trimmed, NFC, at most `MAX_AUTOMATION_NOTICE_LENGTH` characters, every `{{ … }}` one of `fields` and no brace left over.
 * Unlike the old fixed notices it cannot be empty: a rule that sends nothing has no notice action. The problem names a kind, never the text.
 */
export function parseAutomationNoticeTemplate(raw: string, fields: Pick<ReadonlySet<string>, 'has'>): Result<string, AutomationNoticeTemplateProblem> {
  const parsed = parseNoticeTemplate(raw, fields, MAX_AUTOMATION_NOTICE_LENGTH);
  if (parsed.isErr()) return parsed;
  const template = parsed.unwrap();
  return template === null ? Err('REQUIRED') : Ok(template);
}

export interface AutomationNoticeValues {
  readonly ticketNumber: string;
  readonly productName: string;
  /** Already passed through `contactFirstNameOf` (ADR-0053 §2): empty when the contact has no name. */
  readonly contactFirstName: string;
  /** The sender's own subject (`acknowledgementSubjectOf`); a template holds it only when its rule runs on a new ticket. */
  readonly ticketSubject: string;
  /** The number of the ticket a move or a split into another product opened this one from; empty for any other ticket. Only their rules' templates hold it. */
  readonly previousTicketNumber: string;
  /**
   * ADR-0118 §13: the text of the ticket's values by key, of the fields the customer sees only (golden rule 1): a key without one renders as nothing. Absent:
   * none.
   */
  readonly customFields?: Readonly<Record<string, string>>;
  /** ADR-0145 §2: one line per field the customer is asked for (`missingFieldsText`); only a template that names them holds it. Absent: nothing. */
  readonly missingFields?: string;
  /** ADR-0145 §5: the link to complete them, made for this e-mail; only a template that names it holds it. Absent: nothing. */
  readonly missingFieldsLink?: string;
}

/** Fills a parsed template in one pass: a value is plain text, so a value that looks like a field is never expanded again. */
export function renderAutomationNotice(template: string, values: AutomationNoticeValues): string {
  return renderNoticeTemplate(template, {
    ...customFieldPlaceholderValuesOf(template, values.customFields),
    'ticket.number': values.ticketNumber,
    'product.name': values.productName,
    'contact.firstName': values.contactFirstName,
    'ticket.subject': values.ticketSubject,
    'ticket.previousNumber': values.previousTicketNumber,
    [AUTOMATION_MISSING_FIELDS_PLACEHOLDER]: values.missingFields ?? '',
    [AUTOMATION_MISSING_FIELDS_LINK_PLACEHOLDER]: values.missingFieldsLink ?? '',
  });
}
