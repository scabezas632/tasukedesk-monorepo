/**
 * The placeholders an automation rule's customer notice may hold (ADR-0085 §3, §6, the limit of golden rule 1): the ticket number, the product's name and the
 * contact's first name. Never the content of a message, a note, anything of an escalation (its team, reason or summary), the name of an agent nor any other
 * internal data. A rule that runs when a ticket is created may also name the ticket's subject, which is then the sender's own (ADR-0050 §2); later the help
 * desk may have rewritten it, and a rewrite is internal (ADR-0039, ADR-0053 §2), so no other notice repeats it.
 *
 * The single source of the list: the API validates templates against it and the SDK's copy is pinned to it by a test. This module imports nothing (no zod),
 * so the API's shared kernel reads it through its own subpath, `@tasuke/contracts/automation-notice-placeholders`.
 */
export const AUTOMATION_NOTICE_PLACEHOLDERS = Object.freeze(['ticket.number', 'product.name', 'contact.firstName'] as const);

/** The placeholders a notice may add only when its rule runs on `TICKET_CREATED`. */
export const AUTOMATION_NOTICE_CREATION_PLACEHOLDERS = Object.freeze(['ticket.subject'] as const);

export type AutomationNoticePlaceholder = (typeof AUTOMATION_NOTICE_PLACEHOLDERS)[number] | (typeof AUTOMATION_NOTICE_CREATION_PLACEHOLDERS)[number];

/** The event whose rules may name the creation-only placeholders. */
export const AUTOMATION_NOTICE_CREATION_EVENT = 'TICKET_CREATED';

/** The placeholders a notice may hold for a rule's trigger: its event, or `undefined` for a time rule. */
export function automationNoticePlaceholdersFor(event: string | undefined): readonly AutomationNoticePlaceholder[] {
  return event === AUTOMATION_NOTICE_CREATION_EVENT ? [...AUTOMATION_NOTICE_PLACEHOLDERS, ...AUTOMATION_NOTICE_CREATION_PLACEHOLDERS] : [...AUTOMATION_NOTICE_PLACEHOLDERS];
}
