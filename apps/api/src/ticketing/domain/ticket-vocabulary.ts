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
/**
 * Where a priority goes in the "by priority" order of the list (A5): URGENT first, LOW last. Stored on the ticket next to `priority` (`priorityRank`), because a store cannot sort
 * words in this order and the sort needs an index. The ranks are part of the cursor of that sort.
 */
export const PRIORITY_RANK: Readonly<Record<TicketPriority, number>> = Object.freeze({ URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 });
export const isTicketPriority = (value: string): value is TicketPriority => (TICKET_PRIORITIES as readonly string[]).includes(value);

/**
 * Where a ticket came from (docs/03, `TicketSource`). Slack is not an intake source: ADR-0033 would add one and it is only a
 * proposal, so nothing here knows about it. The set is the model's, not the adapters'. `INTERNAL` is not a channel of a customer: a ticket opened from
 * another ticket as an internal request (ADR-0110 §2), which no customer view shows and no customer channel writes on (`TicketAccessPolicy`,
 * `AddCustomerMessage`); an import never produces it.
 */
export const TicketSource = {
  WEB: 'WEB',
  EMAIL: 'EMAIL',
  API: 'API',
  INTERNAL: 'INTERNAL',
} as const;
export type TicketSource = (typeof TicketSource)[keyof typeof TicketSource];
export const TICKET_SOURCES: readonly TicketSource[] = Object.freeze([TicketSource.WEB, TicketSource.EMAIL, TicketSource.API, TicketSource.INTERNAL]);
export const isTicketSource = (value: string): value is TicketSource => (TICKET_SOURCES as readonly string[]).includes(value);

/** The help desks a ticket can be imported from (ADR-0078 §1), kept on the imported ticket (`importedFrom`) so that it can say «Zendesk #12345». */
export const ImportSystem = {
  ZENDESK: 'ZENDESK',
} as const;
export type ImportSystem = (typeof ImportSystem)[keyof typeof ImportSystem];
export const IMPORT_SYSTEMS: readonly ImportSystem[] = Object.freeze([ImportSystem.ZENDESK]);
export const isImportSystem = (value: string): value is ImportSystem => (IMPORT_SYSTEMS as readonly string[]).includes(value);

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
 * automations skip them explicitly. A `DISCARDED` ticket keeps why and when it was discarded and the place it was in, which is
 * what restoring it needs (ADR-0024); a ticket discarded from triage (by the triage team, ADR-0018) had no place, and keeps `null`.
 */
export const TicketStateType = {
  PRODUCT: 'PRODUCT',
  PENDING_TRIAGE: 'PENDING_TRIAGE',
  DISCARDED: 'DISCARDED',
} as const;
export type TicketStateType = (typeof TicketStateType)[keyof typeof TicketStateType];

/** Where a product ticket is: the status, its category and the workflow version it runs on. */
export interface ProductPlace {
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly workflowVersion: number;
}

/**
 * Why a ticket is discarded (ADR-0024): spam, an automatic mail, or something that is not a request for support; or, ADR-0095 §3, that it was moved to another
 * product, which only `Ticket.markMovedTo` gives (a request to discard never takes it). A closed set, so that the audit trail keeps it.
 */
export const DiscardReason = {
  SPAM: 'SPAM',
  AUTOMATED: 'AUTOMATED',
  NOT_SUPPORT: 'NOT_SUPPORT',
  MOVED: 'MOVED',
} as const;
export type DiscardReason = (typeof DiscardReason)[keyof typeof DiscardReason];
/** Frozen, so nothing widens the set at runtime. The event contract mirrors it (a test fails when they diverge). */
export const DISCARD_REASONS: readonly DiscardReason[] = Object.freeze([DiscardReason.SPAM, DiscardReason.AUTOMATED, DiscardReason.NOT_SUPPORT, DiscardReason.MOVED]);
export const isDiscardReason = (value: string): value is DiscardReason => (DISCARD_REASONS as readonly string[]).includes(value);
/** The reasons a person gives to discard a ticket (ADR-0024): every one but `MOVED` (ADR-0095 §3). The request contract mirrors it. */
export type DiscardRequestReason = Exclude<DiscardReason, 'MOVED'>;
export const DISCARD_REQUEST_REASONS: readonly DiscardRequestReason[] = Object.freeze([DiscardReason.SPAM, DiscardReason.AUTOMATED, DiscardReason.NOT_SUPPORT]);
export const isDiscardRequestReason = (value: string): value is DiscardRequestReason => (DISCARD_REQUEST_REASONS as readonly string[]).includes(value);

/**
 * Where a ticket came from, when it was born from another one (ADR-0035): the follow-up a customer message opens on a CLOSED ticket, the
 * ticket an agent splits out of one PUBLIC message of a thread, (ADR-0095 §4) the ticket a move to another product opens, and (ADR-0115 §4) the triage
 * ticket an e-mail answering a ticket of an inactive product opens instead of joining it. Ids only: the origin never carries a word of the conversation.
 */
export const TicketOriginKind = {
  FOLLOW_UP: 'FOLLOW_UP',
  SPLIT: 'SPLIT',
  MOVE: 'MOVE',
  INACTIVE_PRODUCT_REPLY: 'INACTIVE_PRODUCT_REPLY',
} as const;
export type TicketOriginKind = (typeof TicketOriginKind)[keyof typeof TicketOriginKind];
/** The event contract mirrors it (a test fails when they diverge). */
export const TICKET_ORIGIN_KINDS: readonly TicketOriginKind[] = Object.freeze([TicketOriginKind.FOLLOW_UP, TicketOriginKind.SPLIT, TicketOriginKind.MOVE, TicketOriginKind.INACTIVE_PRODUCT_REPLY]);

export type TicketOrigin =
  | { readonly kind: 'FOLLOW_UP'; readonly ticketId: string }
  | { readonly kind: 'SPLIT'; readonly ticketId: string; readonly messageId: string }
  | { readonly kind: 'MOVE'; readonly ticketId: string }
  /** ADR-0115 §4: a triage ticket only, and a one-way link for the agents (the customer is never told it). */
  | { readonly kind: 'INACTIVE_PRODUCT_REPLY'; readonly ticketId: string };

export type TicketState =
  | ({ readonly type: 'PRODUCT' } & ProductPlace)
  | { readonly type: 'PENDING_TRIAGE' }
  /** `previous` is the place it had in its product, or `null` for a ticket discarded from triage (ADR-0024), which had none. */
  | {
      readonly type: 'DISCARDED';
      readonly reason: DiscardReason;
      readonly discardedAt: Date;
      readonly previous: ProductPlace | null;
      /** ADR-0095 §3, §5: the ticket a ticket discarded as `MOVED` became, in the other product; absent for every other discard. */
      readonly movedToTicketId?: string;
    };

/** Where a ticket goes when it moves: a status of its product and the category of that status, which the caller read (the aggregate does not know the catalog). */
export interface StatusMove {
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  /** ADR-0110 §3: the dependent tickets still open when the move resolved the ticket after the explicit confirmation; recorded in the event when not empty. */
  readonly openDependencyTicketIds?: readonly string[];
}
