import { StatusCategory } from '../../shared/kernel/status-category.js';

/**
 * The category a customer view reports for a ticket (ADR-0043 §1, modified by ADR-0053 §7): the category of its status, except while the ticket sits in a status
 * only the escalations move it into (the holders of the `INTERNAL_REVIEW` and `PENDING_COMMUNICATION` sync roles), which the customer reads as `OPEN` («En curso»):
 * an escalation does not change what the customer sees. The rule is by role (the ids the products context answers for those roles), never by name; the agents'
 * views, the SLA, analytics and automations keep the real category (golden rule 5).
 */
export function customerStatusCategoryOf(category: StatusCategory, statusId: string, escalationStatusIds: readonly string[]): StatusCategory {
  return escalationStatusIds.includes(statusId) ? StatusCategory.OPEN : category;
}
