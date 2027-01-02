/* The names of the events a ticket records. */

export const TICKET_OPENED = 'ticketing.ticket-opened';
/** ADR-0078 §2: a ticket was imported with its history. Its own event, never `ticket-opened`, so that no handler of a new ticket reacts. Ids and facts only. */
export const TICKET_IMPORTED = 'ticketing.ticket-imported';
export const TICKET_ASSIGNED = 'ticketing.ticket-assigned';
/** ADR-0063 §3: the ticket was left without an assignee; its own event, so that `ticketing.ticket-assigned` keeps `to` an id. */
export const TICKET_UNASSIGNED = 'ticketing.ticket-unassigned';
export const TICKET_STATUS_CHANGED = 'ticketing.ticket-status-changed';
export const TICKET_DISCARDED = 'ticketing.ticket-discarded';
/** ADR-0095 §8: a ticket was moved to another product. Recorded by the NEW ticket, so the destination's rules react to it (§6). Ids only. */
export const TICKET_MOVED_TO_PRODUCT = 'ticketing.ticket-moved-to-product';
export const TICKET_RESTORED = 'ticketing.ticket-restored';
/** ADR-0142 §6: a ticket took the current version of its product's workflow, in a pass. Ids and numbers only. */
export const TICKET_WORKFLOW_VERSION_CHANGED = 'ticketing.ticket-workflow-version-changed';
export const TICKET_REOPENED = 'ticketing.ticket-reopened';
export const TICKET_SUBJECT_CHANGED = 'ticketing.ticket-subject-changed';
export const TICKET_PRIORITY_CHANGED = 'ticketing.ticket-priority-changed';
export const TICKET_COMPANY_CHANGED = 'ticketing.ticket-company-changed';
export const TICKET_TOPIC_CHANGED = 'ticketing.ticket-topic-changed';
/** ADR-0091 §2: tags entered or left the ticket. The tags by id, never a name (§6). */
export const TICKET_TAGS_CHANGED = 'ticketing.ticket-tags-changed';
/** ADR-0173 §5: the ticket was linked to a bulletin of Shirase, or no longer is. The bulletin it has and the one it had, by id. */
export const TICKET_BULLETIN_CHANGED = 'ticketing.ticket-bulletin-changed';
/** ADR-0118 §3: custom field values entered, changed or left the ticket: each field by id and key with the value before and after. Never to an integration. */
export const TICKET_CUSTOM_FIELDS_CHANGED = 'ticketing.ticket-custom-fields-changed';
export const TICKET_TRIAGED = 'ticketing.ticket-triaged';
/** ADR-0058 §5: a clock of the ticket entered its last quarter, or reached its target. Ids and the clock only (golden rule 7). */
export const SLA_AT_RISK = 'ticketing.sla-at-risk';
export const SLA_BREACHED = 'ticketing.sla-breached';
/** ADR-0053 §4, ADR-0085 §1: the ticket went from no open escalation to one; `escalationId` opened that window. Ids only. */
export const TICKET_ESCALATION_WINDOW_OPENED = 'ticketing.escalation-window-opened';
/** ADR-0086 §4: an agent marked the ticket to skip satisfaction surveys. */
export const TICKET_SATISFACTION_SURVEY_SUPPRESSED = 'ticketing.ticket-satisfaction-survey-suppressed';
