import type { TicketSource } from '../../../ticketing/domain/ticket-vocabulary.js';

/** What `SendSatisfactionSurvey` reads of a ticket without importing the ticketing domain aggregate. */
export interface TicketSurveyContext {
  readonly ticketId: string;
  readonly productId: string;
  readonly contactId: string;
  /** The company of the contact when the survey is due (ADR-0086 §11 exclusion list); `null` without one. An id only, never the contact's data. */
  readonly companyId: string | null;
  readonly ownerTeamId: string;
  readonly topicId: string | null;
  /** ADR-0116 §15: the group and the alias the ticket entered through, ids only (never the alias label); both null without one. */
  readonly groupId: string | null;
  readonly aliasId: string | null;
  readonly assigneeId: string | null;
  readonly source: TicketSource;
  readonly resolutionCycle: number;
  readonly satisfactionSurveySuppressed: boolean;
  readonly statusCategory: 'SOLVED' | 'CLOSED' | 'NEW' | 'OPEN' | 'ON_HOLD' | 'WAITING_CUSTOMER';
  readonly discarded: boolean;
  /** The author of the first PUBLIC message: `AGENT` means an internal actor opened on behalf of someone (ADR-0086 §4). */
  readonly firstPublicAuthorType: 'CONTACT' | 'AGENT' | 'IMPORTED' | 'NONE';
}

export interface TicketSurveyContextReader {
  /** `undefined` when there is nobody to ask: no such ticket, one without a product, or one whose data are frozen (ADR-0191 §5). */
  contextOf(ticketId: string): Promise<TicketSurveyContext | undefined>;
}
