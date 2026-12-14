/**
 * The placeholders an automation rule's customer notice may hold (ADR-0085 §3, §6, the limit of golden rule 1): the ticket number, the product's name, the
 * contact's first name and the list of the fields the ticket misses, with the link to complete them (ADR-0145 §2, §5). Never the content of a message, a note, anything of an escalation (its team, reason or summary), the name of an agent nor any other
 * internal data. A rule that runs when a ticket is created may also name the ticket's subject, which is then the sender's own (ADR-0050 §2); later the help
 * desk may have rewritten it, and a rewrite is internal (ADR-0039, ADR-0053 §2), so no other notice repeats it.
 *
 * The single source of the list: the API validates templates against it and the SDK's copy is pinned to it by a test. This module imports nothing (no zod),
 * so the API's shared kernel reads it through its own subpath, `@tasuke/contracts/automation-notice-placeholders`.
 */
export const AUTOMATION_NOTICE_PLACEHOLDERS = Object.freeze(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink'] as const);

/**
 * ADR-0145 §2: one line per required field of the ticket's form the customer is asked for and has not answered: its name, its help and, for a file, how many and of
 * what type. Only what the admin wrote for the customer: never a value nor internal data (golden rule 1).
 */
export const AUTOMATION_MISSING_FIELDS_PLACEHOLDER = 'ticket.missingFields';

/**
 * ADR-0145 §5: the link to the page where the customer completes those fields, alone or next to the list. It exists only in the e-mail that leaves, works for 14 days and
 * shows nothing of the ticket but the fields still empty.
 */
export const AUTOMATION_MISSING_FIELDS_LINK_PLACEHOLDER = 'ticket.missingFieldsLink';

/** The placeholders a notice may add only when its rule runs on `TICKET_CREATED`. */
export const AUTOMATION_NOTICE_CREATION_PLACEHOLDERS = Object.freeze(['ticket.subject'] as const);

/**
 * ADR-0095 sections 6 and 10: the placeholders a notice may add only when its rule runs on a ticket a move or a split into another product opened: the number
 * of the ticket it came from, which the customer knows. Never the reason, the team nor a note (golden rule 1).
 */
export const AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS = Object.freeze(['ticket.previousNumber'] as const);

/** The events whose rules may name the product-change placeholders. */
export const AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS = Object.freeze(['TICKET_CREATED_BY_MOVE', 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT'] as const);

export type AutomationNoticePlaceholder =
  | (typeof AUTOMATION_NOTICE_PLACEHOLDERS)[number]
  | (typeof AUTOMATION_NOTICE_CREATION_PLACEHOLDERS)[number]
  | (typeof AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS)[number];

/** The event whose rules may name the creation-only placeholders. */
export const AUTOMATION_NOTICE_CREATION_EVENT = 'TICKET_CREATED';

/** The placeholders a notice may hold for a rule's trigger: its event, or `undefined` for a time rule. */
export function automationNoticePlaceholdersFor(event: string | undefined): readonly AutomationNoticePlaceholder[] {
  if (event === AUTOMATION_NOTICE_CREATION_EVENT) return [...AUTOMATION_NOTICE_PLACEHOLDERS, ...AUTOMATION_NOTICE_CREATION_PLACEHOLDERS];
  if ((AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS as readonly string[]).includes(event ?? '')) return [...AUTOMATION_NOTICE_PLACEHOLDERS, ...AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS];
  return [...AUTOMATION_NOTICE_PLACEHOLDERS];
}

/**
 * ADR-0118 §13: a custom field of the rule's product, by its key: `{{ticket.fields.<key>}}`. A customer notice may name only a field the customer sees
 * (`visibleToCustomer`); an internal note any field but a CONTEXT one the page reports. The API checks the key against the catalog when the rule is saved.
 */
export const AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX = 'ticket.fields.';

/** The placeholder of a custom field by its key. */
export const automationCustomFieldPlaceholderOf = (key: string): string => `${AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX}${key}`;
