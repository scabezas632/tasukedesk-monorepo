import { ticketingEventSchemas } from '@tasuke/contracts';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { StatusCategoryLookup } from '../../application/ports/status-category.lookup.js';
import type { TicketStatusEntry, TicketStatusFactStore, TicketStatusMark, TicketStatusOrigin } from '../../application/ports/ticket-status-fact.store.js';

const EVENT_TYPES = [
  'ticketing.ticket-opened',
  'ticketing.ticket-triaged',
  'ticketing.ticket-status-changed',
  'ticketing.ticket-reopened',
  'ticketing.ticket-discarded',
  'ticketing.ticket-restored',
  'ticketing.ticket-imported',
] as const;
type StatusEventType = (typeof EVENT_TYPES)[number];
const isStatusEvent = (type: string): type is StatusEventType => (EVENT_TYPES as readonly string[]).includes(type);

/** The part of a mark an event decides; the version and the instant come from the envelope. */
type MarkBody = Pick<TicketStatusMark, 'kind' | 'productId' | 'statusId' | 'statusCategory' | 'final'>;

/**
 * ADR-0114 §1: feeds `ticket_status_facts` from the seven ticketing events that put a ticket into a state, ids and instants only. It runs inside the inbox
 * transaction of its consumer name, and a mark is kept once per `(ticket, version)`, so a redelivery or a reordering converges on the same row. It never reads
 * the ticket: the category of a status the event does not carry comes from the products read port, and an unknown one is stored as null (never a total).
 * `ticket-imported` excludes the ticket for good (decisions 1 and 7). A payload that breaks its contract is permanent and never echoed.
 */
export class TicketStatusFactsHandler implements EventHandler {
  readonly consumer = 'analytics-ticket-status-facts';
  readonly eventTypes: readonly string[] = EVENT_TYPES;

  constructor(
    private readonly facts: TicketStatusFactStore,
    private readonly categories: StatusCategoryLookup,
    private readonly logger: AppLogger,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const type = event.type;
    if (!isStatusEvent(type)) throw new PermanentHandlerError(`${type} is not a ticket status event`, 'UNSUPPORTED_EVENT');
    const parsed = ticketingEventSchemas[type].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD');
    const data: Record<string, unknown> = parsed.data;
    const ticketId = data['ticketId'] as string;
    if (type === 'ticketing.ticket-imported') {
      await this.facts.markImported(ticketId);
      return;
    }
    // ADR-0116 §15: the way in, recorded before the mark so the report never lists the ticket without it. Ids only; a ticket opened through no group has neither.
    const entry = entryOf(type, data);
    if (entry !== null) await this.facts.recordEntry(ticketId, entry);
    const body = await this.bodyOf(type, data, ticketId);
    await this.facts.recordMark(ticketId, { version: event.aggregateVersion, at: event.occurredAt, ...body }, originOf(type, data));
  }

  private async bodyOf(type: Exclude<StatusEventType, 'ticketing.ticket-imported'>, data: Record<string, unknown>, ticketId: string): Promise<MarkBody> {
    const productId = data['productId'] as string | null;
    switch (type) {
      case 'ticketing.ticket-opened':
        return productId === null ? { kind: 'TRIAGE', productId: null, statusId: null, statusCategory: null, final: false } : this.lookedUp(ticketId, productId, data['statusId'] as string);
      case 'ticketing.ticket-triaged':
      case 'ticketing.ticket-restored':
        return this.lookedUp(ticketId, productId as string, data['statusId'] as string);
      case 'ticketing.ticket-status-changed':
        return { kind: 'STATUS', productId, statusId: data['toStatusId'] as string, statusCategory: data['to'] as StatusCategory, final: false };
      case 'ticketing.ticket-reopened':
        return { kind: 'STATUS', productId, statusId: data['toStatusId'] as string, statusCategory: StatusCategory.OPEN, final: false };
      case 'ticketing.ticket-discarded':
        return { kind: 'DISCARDED', productId, statusId: null, statusCategory: null, final: data['reason'] === 'MOVED' };
    }
  }

  private async lookedUp(ticketId: string, productId: string, statusId: string): Promise<MarkBody> {
    const category = await this.categories.categoryOf(productId, statusId);
    if (category.isNone()) this.logger.warn('ticket_status_category_unknown', { ticketId, productId, statusId });
    return { kind: 'STATUS', productId, statusId, statusCategory: category.isSome() ? category.unwrap() : null, final: false };
  }
}

/** The ticket a moved ticket came from, only for `originKind` `MOVE` (a follow-up or a split is not a move). */
const originOf = (type: StatusEventType, data: Record<string, unknown>): TicketStatusOrigin | null => {
  if (type !== 'ticketing.ticket-opened' || data['originKind'] !== 'MOVE') return null;
  const origin = data['originTicketId'];
  return typeof origin === 'string' ? { ticketId: origin } : null;
};

/**
 * The group and the alias a ticket entered through, only on `ticket-opened` and only when it names both. The contract parse in `handle` already refused a
 * partial pair or one that is not ids as a permanent INVALID_PAYLOAD, as the CSAT facts handler does, so both are ids here.
 */
const entryOf = (type: StatusEventType, data: Record<string, unknown>): TicketStatusEntry | null => {
  if (type !== 'ticketing.ticket-opened') return null;
  const groupId = data['groupId'];
  const aliasId = data['aliasId'];
  return typeof groupId === 'string' && typeof aliasId === 'string' ? { groupId, aliasId } : null;
};
