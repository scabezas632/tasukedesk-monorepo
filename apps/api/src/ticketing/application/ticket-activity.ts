import type { McpOAuthClientId, SatisfactionScale, SurveySkipReason } from '@tasuke/contracts';
import type { ActorSummary } from '../../shared/kernel/actor-ref.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { BounceCode } from '../domain/message.js';
import type { CustomFieldChange } from '../domain/ticket-custom-fields.js';
import type { DiscardReason, ImportSystem, TicketOriginKind, TicketPriority, TicketSource } from '../domain/ticket-vocabulary.js';

/** Who did it (ADR-0067 §2): the kind of actor and its id, `null` for the system; an automation's is its rule's (ADR-0085 §5). Never a name nor an address: the panel resolves names. */
export interface TicketActivityActor {
  readonly type: ActorSummary['type'];
  readonly id: string | null;
  /** ADR-0156 §11: the AI assistant the agent acted through (an MCP call); absent for every other fact, and for the facts stored before it. */
  readonly viaMcpClient?: McpOAuthClientId;
}

type Escalation = { readonly escalationId: string; readonly teamId: string };
type SlaClock = 'FIRST_RESPONSE' | 'RESOLUTION';

/**
 * One fact of a ticket's history, by type (ADR-0067 §2-§3), already in the shape of its contract (`ticketActivityEntrySchema`): ids, codes, closed sets and
 * numbers only (the target of an SLA mark, in business minutes), never an address, a phone or a word somebody wrote (golden rules 2 and 7).
 */
export type TicketActivityFact =
  | { readonly type: 'TICKET_OPENED'; readonly source: TicketSource; readonly contactId: string; readonly originKind: TicketOriginKind | null; readonly originTicketId: string | null }
  | { readonly type: 'TICKET_SPLIT'; readonly newTicketId: string; readonly messageId: string }
  /** ADR-0095 §8: on the origin, the ticket was moved to `toTicketId` in another product («Movido a XYZ-12»); ids only. */
  | { readonly type: 'TICKET_MOVED_TO_PRODUCT'; readonly toTicketId: string; readonly toProductId: string }
  /** ADR-0095 §8: on the new ticket, it was opened by moving `fromTicketId` from another product («Movido desde ABC-77»); ids only. */
  | { readonly type: 'TICKET_MOVED_FROM_PRODUCT'; readonly fromTicketId: string; readonly fromProductId: string }
  | {
      readonly type: 'STATUS_CHANGED';
      readonly fromStatusId: string;
      readonly toStatusId: string;
      readonly fromCategory: StatusCategory;
      readonly toCategory: StatusCategory;
      /** ADR-0110 §3: present only when the move resolved the ticket with open dependencies, after the confirmation. */
      readonly openDependencyTicketIds?: string[];
    }
  | { readonly type: 'TICKET_ASSIGNED'; readonly fromAgentId: string | null; readonly toAgentId: string }
  | { readonly type: 'TICKET_UNASSIGNED'; readonly fromAgentId: string }
  | { readonly type: 'PRIORITY_CHANGED'; readonly from: TicketPriority; readonly to: TicketPriority }
  | { readonly type: 'SUBJECT_CHANGED' }
  | { readonly type: 'COMPANY_CHANGED'; readonly fromCompanyId: string | null; readonly toCompanyId: string | null }
  | { readonly type: 'TOPIC_CHANGED'; readonly fromTopicId: string | null; readonly toTopicId: string }
  /** ADR-0173 §5: the ticket was linked to a bulletin of Shirase, in the place of the one it had, or to none any more; by id. */
  | { readonly type: 'BULLETIN_LINKED' | 'BULLETIN_UNLINKED'; readonly bulletinId: string }
  /** ADR-0091 §7: the tags that entered and the ones that left the ticket, by id. */
  | { readonly type: 'TAGS_CHANGED'; readonly addedTagIds: string[]; readonly removedTagIds: string[] }
  /** ADR-0141 §7: an agent added `addedCount` people to the copy of the ticket and removed `removedCount`; how many, never who. */
  | { readonly type: 'PARTICIPANTS_CHANGED'; readonly addedCount: number; readonly removedCount: number }
  /** ADR-0118 §3: custom field values entered, changed or left the ticket: each field by id and key with the value before and after. Agents only (golden rule 7). */
  | { readonly type: 'CUSTOM_FIELDS_CHANGED'; readonly changes: CustomFieldChange[]; readonly origin?: 'FIELD_REQUEST' }
  | { readonly type: 'TICKET_DISCARDED'; readonly reason: DiscardReason; readonly previousStatusId: string | null }
  | { readonly type: 'TICKET_RESTORED'; readonly statusId: string }
  /** ADR-0142 §6: the ticket took the current version of its product's workflow, in a pass of an administrator (actor SYSTEM); version numbers only. */
  | { readonly type: 'WORKFLOW_VERSION_CHANGED'; readonly fromVersion: number; readonly toVersion: number }
  | { readonly type: 'TICKET_TRIAGED'; readonly productId: string; readonly ownerTeamId: string; readonly statusId: string }
  | ({ readonly type: 'ESCALATION_OPENED' | 'ESCALATION_RESOLVED' | 'ESCALATION_RETURNED' | 'TICKET_LINKED' | 'TICKET_UNLINKED' } & Escalation)
  | ({ readonly type: 'ESCALATION_TAKEN'; readonly agentId: string } & Escalation)
  | ({ readonly type: 'ESCALATION_ASSIGNED'; readonly agentId: string; readonly previousAgentId: string | null } & Escalation)
  | ({ readonly type: 'ESCALATION_RELEASED'; readonly agentId: string; readonly releasedBy: string | null } & Escalation)
  | ({ readonly type: 'ESCALATION_INFORMATION_REQUESTED' | 'ESCALATION_INFORMATION_PROVIDED'; readonly requestId: string } & Escalation)
  | ({ readonly type: 'ESCALATION_REDIRECTED'; readonly fromTeamId: string } & Escalation)
  | { readonly type: 'ACKNOWLEDGEMENT_SENT' | 'ESCALATION_NOTICE_SENT' | 'NOT_SUPPORT_NOTICE_SENT' }
  /** ADR-0085 §3: the notice of a rule reached the customer. */
  | { readonly type: 'AUTOMATION_NOTICE_SENT'; readonly ruleId: string }
  | { readonly type: 'SLA_AT_RISK' | 'SLA_BREACHED'; readonly clock: SlaClock; readonly targetMinutes: number | null }
  | { readonly type: 'REPLY_BOUNCED'; readonly messageId: string; readonly reason: BounceCode }
  /** ADR-0072 §9: the retention of `count` files of the ticket ran out; never their names. */
  | { readonly type: 'ATTACHMENTS_EXPIRED'; readonly count: number }
  /** ADR-0157 §6: an agent obtained a file of the ticket through an MCP client: the file by id and the name it had then (the one name a fact keeps, read only by the agents). */
  | { readonly type: 'ATTACHMENT_OBTAINED'; readonly attachmentId: string; readonly fileName: string }
  /** ADR-0076 §1: the ticket was related with (or unrelated from) another one, named by id. */
  | { readonly type: 'TICKET_RELATED' | 'TICKET_UNRELATED'; readonly relatedTicketId: string }
  /** ADR-0078 §2: the ticket was brought from another help desk («Importado desde Zendesk #12345»): which one and the number it had there, never the stored key. */
  | { readonly type: 'TICKET_IMPORTED'; readonly importedFrom: ImportSystem; readonly externalNumber: string }
  /** ADR-0110: on the origin ticket, an internal request was opened, or the ticket it opened in another product was resolved or reopened; ids only. */
  | { readonly type: 'INTERNAL_REQUEST_OPENED' | 'INTERNAL_REQUEST_RESOLVED' | 'INTERNAL_REQUEST_REOPENED'; readonly dependentTicketId: string; readonly dependentProductId: string }
  /** ADR-0154 §2: on the dependent ticket of an internal request, the ticket it was opened from ended or was reopened; ids only. */
  | { readonly type: 'ORIGIN_TICKET_RESOLVED' | 'ORIGIN_TICKET_CLOSED' | 'ORIGIN_TICKET_DISCARDED' | 'ORIGIN_TICKET_REOPENED'; readonly originTicketId: string; readonly originProductId: string }
  | { readonly type: 'SATISFACTION_SURVEY_SENT'; readonly surveyId: string; readonly resolutionCycle: number; readonly assigneeId: string | null }
  | { readonly type: 'SATISFACTION_SURVEY_SKIPPED'; readonly resolutionCycle: number; readonly reason: SurveySkipReason }
  | { readonly type: 'SATISFACTION_RATED'; readonly surveyId: string; readonly resolutionCycle: number; readonly rating: number; readonly scale: SatisfactionScale; readonly reasonTexts: string[]; readonly comment: string | null };

export type TicketActivityType = TicketActivityFact['type'];

/** One line of one ticket's history: the event it comes from (unique per ticket), when and by whom, and the fact. */
export interface TicketActivityEntry {
  readonly ticketId: string;
  readonly eventId: string;
  readonly occurredAt: Date;
  readonly actor: TicketActivityActor;
  readonly fact: TicketActivityFact;
}

/** The escalation a fact is about, if any: what the visibility rule of the history filters on (ADR-0067 §4). */
export const escalationOf = (fact: TicketActivityFact): string | null => ('escalationId' in fact ? fact.escalationId : null);

/** Where a page of the history ended: the instant and the event id of its last line (newest first, ADR-0067 §6). */
export interface TicketActivityPosition {
  readonly occurredAt: Date;
  readonly eventId: string;
}
