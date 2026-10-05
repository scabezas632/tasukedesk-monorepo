import type { StatusCategory } from '../../shared/kernel/status-category.js';

/**
 * Priority (ADR-0020): a fixed set, not configurable per product, because SLA targets are set per priority (ADR-0019) and
 * need a stable set to report on. `NORMAL` is the default. The event contracts mirror it (a test fails when they diverge).
 */
export const TicketPriority = {
  LOW: 'LOW',
  NORMAL: 'NORMAL',
  HIGH: 'HIGH',
  URGENT: 'URGENT',
} as const;
export type TicketPriority = (typeof TicketPriority)[keyof typeof TicketPriority];
export const DEFAULT_PRIORITY: TicketPriority = TicketPriority.NORMAL;
/** Frozen, so nothing widens the set at runtime. */
export const TICKET_PRIORITIES: readonly TicketPriority[] = Object.freeze([TicketPriority.LOW, TicketPriority.NORMAL, TicketPriority.HIGH, TicketPriority.URGENT]);
export const isTicketPriority = (value: string): value is TicketPriority => (TICKET_PRIORITIES as readonly string[]).includes(value);

/**
 * Where a ticket came from (docs/03, `TicketSource`). Slack is not an intake source: ADR-0033 would add one and it is only a
 * proposal, so nothing here knows about it. `EMAIL` has no adapter yet (Phase 2); the set is the model's, not the adapters'.
 */
export const TicketSource = {
  WEB: 'WEB',
  EMAIL: 'EMAIL',
  API: 'API',
} as const;
export type TicketSource = (typeof TicketSource)[keyof typeof TicketSource];
export const TICKET_SOURCES: readonly TicketSource[] = Object.freeze([TicketSource.WEB, TicketSource.EMAIL, TicketSource.API]);
export const isTicketSource = (value: string): value is TicketSource => (TICKET_SOURCES as readonly string[]).includes(value);

/** Who may see a message (golden rule 2): `PUBLIC` is visible to the customer, `INTERNAL` never leaves through a customer channel. */
export const MessageVisibility = {
  PUBLIC: 'PUBLIC',
  INTERNAL: 'INTERNAL',
} as const;
export type MessageVisibility = (typeof MessageVisibility)[keyof typeof MessageVisibility];
export const MESSAGE_VISIBILITIES: readonly MessageVisibility[] = Object.freeze([MessageVisibility.PUBLIC, MessageVisibility.INTERNAL]);
export const isMessageVisibility = (value: string): value is MessageVisibility => (MESSAGE_VISIBILITIES as readonly string[]).includes(value);

/**
 * What a ticket is "in". A product ticket is in a status of its product's workflow (and runs on one version of it, docs/03) and
 * keeps the CATEGORY of that status next to its id: the category of a status never changes (golden rule 5), so the copy cannot go
 * stale, and it is what listings filter by and what analytics will read without asking the products context.
 * The two system states live outside any workflow and have no status category (ADR-0018, ADR-0024), so SLA, analytics and
 * automations skip them explicitly. `DISCARDED` is modelled so that the data and the code that read tickets know it exists;
 * the use cases that put a ticket there (and what it keeps: the reason, the state it came from) arrive with `DiscardTicket`.
 */
export const TicketStateType = {
  PRODUCT: 'PRODUCT',
  PENDING_TRIAGE: 'PENDING_TRIAGE',
  DISCARDED: 'DISCARDED',
} as const;
export type TicketStateType = (typeof TicketStateType)[keyof typeof TicketStateType];

export type TicketState =
  | { readonly type: 'PRODUCT'; readonly statusId: string; readonly statusCategory: StatusCategory; readonly workflowVersion: number }
  | { readonly type: 'PENDING_TRIAGE' }
  | { readonly type: 'DISCARDED' };
