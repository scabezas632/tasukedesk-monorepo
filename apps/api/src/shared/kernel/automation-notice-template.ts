import { AUTOMATION_NOTICE_CREATION_EVENT, AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS, automationNoticePlaceholdersFor } from '@tasuke/contracts/automation-notice-placeholders';
import { Err, Ok } from './result.js';
import type { Result } from './result.js';
import { parseNoticeTemplate, renderNoticeTemplate } from './notice-template.js';
import type { NoticeTemplateProblem } from './notice-template.js';

/**
 * The fields of the customer notice an automation rule sends (ADR-0085 §3, §6, the limit of golden rule 1), from the one list of `@tasuke/contracts`: the
 * ticket number, the product's name and the contact's first name; never message content nor internal data. Kept in the kernel because two contexts read the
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

/** A plain-text body of up to 2,000 characters, counted as the acknowledgement's and the escalation notice's (ADR-0050 §2, ADR-0053 §2). */
export const MAX_AUTOMATION_NOTICE_LENGTH = 2000;

export type AutomationNoticeTemplateProblem = NoticeTemplateProblem | 'REQUIRED';

/**
 * A template as an admin saved it: trimmed, NFC, at most `MAX_AUTOMATION_NOTICE_LENGTH` characters, every `{{ … }}` one of `fields` and no brace left over.
 * Unlike the old fixed notices it cannot be empty: a rule that sends nothing has no notice action. The problem names a kind, never the text.
 */
export function parseAutomationNoticeTemplate(raw: string, fields: ReadonlySet<string>): Result<string, AutomationNoticeTemplateProblem> {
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
}

/** Fills a parsed template in one pass: a value is plain text, so a value that looks like a field is never expanded again. */
export function renderAutomationNotice(template: string, values: AutomationNoticeValues): string {
  return renderNoticeTemplate(template, {
    'ticket.number': values.ticketNumber,
    'product.name': values.productName,
    'contact.firstName': values.contactFirstName,
    'ticket.subject': values.ticketSubject,
    'ticket.previousNumber': values.previousTicketNumber,
  });
}
