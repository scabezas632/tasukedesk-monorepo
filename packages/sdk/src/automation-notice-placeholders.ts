/**
 * The placeholders an automation rule's customer notice may hold (ADR-0085 §3, golden rule 1), for clients to offer while an admin writes the template.
 * A copy of `@tasuke/contracts/automation-notice-placeholders`, because the SDK has no runtime workspace dependency: `apps/api/test/sdk-notice-placeholders.spec.ts`
 * fails when the two drift. The API stays the authority: it refuses a template with any other placeholder.
 */
export const AUTOMATION_NOTICE_PLACEHOLDERS = Object.freeze(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink'] as const);

/** ADR-0145 §2: the list of the required fields the customer is asked for and has not answered, written when the notice leaves. */
export const AUTOMATION_MISSING_FIELDS_PLACEHOLDER = 'ticket.missingFields';

/** ADR-0145 §5: the link to the page where the customer completes those fields; it exists only in the e-mail that leaves. */
export const AUTOMATION_MISSING_FIELDS_LINK_PLACEHOLDER = 'ticket.missingFieldsLink';

/** The placeholders a notice may add only when its rule runs on `AUTOMATION_NOTICE_CREATION_EVENT`: the subject is the sender's own only then. */
export const AUTOMATION_NOTICE_CREATION_PLACEHOLDERS = Object.freeze(['ticket.subject'] as const);

export const AUTOMATION_NOTICE_CREATION_EVENT = 'TICKET_CREATED';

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

/** The placeholders a notice may hold for a rule's trigger: its event, or `undefined` for a time rule. */
export function automationNoticePlaceholdersFor(event: string | undefined): readonly AutomationNoticePlaceholder[] {
  if (event === AUTOMATION_NOTICE_CREATION_EVENT) return [...AUTOMATION_NOTICE_PLACEHOLDERS, ...AUTOMATION_NOTICE_CREATION_PLACEHOLDERS];
  if ((AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS as readonly string[]).includes(event ?? '')) return [...AUTOMATION_NOTICE_PLACEHOLDERS, ...AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS];
  return [...AUTOMATION_NOTICE_PLACEHOLDERS];
}

/**
 * ADR-0118 §13: a custom field of the rule's product, by its key: `{{ticket.fields.<key>}}`. A customer notice may name only a field the customer sees
 * (`visibleToCustomer`); an internal note any field but a CONTEXT one the page reports. The API checks the key when the rule is saved.
 */
export const AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX = 'ticket.fields.';

/** The placeholder of a custom field by its key. */
export const automationCustomFieldPlaceholderOf = (key: string): string => `${AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX}${key}`;
