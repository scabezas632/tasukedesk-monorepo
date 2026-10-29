/**
 * The placeholders an automation rule's customer notice may hold (ADR-0085 §3, golden rule 1), for clients to offer while an admin writes the template.
 * A copy of `@tasuke/contracts/automation-notice-placeholders`, because the SDK has no runtime workspace dependency: `apps/api/test/sdk-notice-placeholders.spec.ts`
 * fails when the two drift. The API stays the authority: it refuses a template with any other placeholder.
 */
export const AUTOMATION_NOTICE_PLACEHOLDERS = Object.freeze(['ticket.number', 'product.name', 'contact.firstName'] as const);

/** The placeholders a notice may add only when its rule runs on `AUTOMATION_NOTICE_CREATION_EVENT`: the subject is the sender's own only then. */
export const AUTOMATION_NOTICE_CREATION_PLACEHOLDERS = Object.freeze(['ticket.subject'] as const);

export const AUTOMATION_NOTICE_CREATION_EVENT = 'TICKET_CREATED';

export type AutomationNoticePlaceholder = (typeof AUTOMATION_NOTICE_PLACEHOLDERS)[number] | (typeof AUTOMATION_NOTICE_CREATION_PLACEHOLDERS)[number];

/** The placeholders a notice may hold for a rule's trigger: its event, or `undefined` for a time rule. */
export function automationNoticePlaceholdersFor(event: string | undefined): readonly AutomationNoticePlaceholder[] {
  return event === AUTOMATION_NOTICE_CREATION_EVENT ? [...AUTOMATION_NOTICE_PLACEHOLDERS, ...AUTOMATION_NOTICE_CREATION_PLACEHOLDERS] : [...AUTOMATION_NOTICE_PLACEHOLDERS];
}
