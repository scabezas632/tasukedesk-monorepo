import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { StatusCategory as Category } from '../../shared/kernel/status-category.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { Ticket } from '../domain/ticket.js';
import { categoryOfTicket } from './load-ticket.js';
import type { FieldRequestLog } from './ports/field-request.log.js';
import type { StatusDirectory } from './ports/status.directory.js';

/** Whose the token of a link is (ADR-0145 §9): one request of one organization. It names no customer and gives no other access (golden rule 10). */
export interface FieldRequestClaims {
  readonly requestId: string;
  readonly tenantId: TenantId;
}

export interface FieldRequestAccessDeps {
  readonly requests: Pick<FieldRequestLog, 'findById'>;
  readonly tickets: TicketRepository;
  readonly statuses: StatusDirectory;
  readonly clock: Clock;
}

/** The ticket a link still lets its customer complete, and who they are. */
export interface OpenFieldRequest {
  /** The request of the link: the values it answered carry it (ADR-0163 §8). */
  readonly requestId: string;
  readonly ticket: Ticket;
  readonly productId: string;
  readonly category: Category;
  /** The contact of the ticket (golden rule 3): whoever opens the link acts as them. */
  readonly actor: ActorRef;
  /** The link stops working then, or before, when the ticket is resolved. */
  readonly expiresAt: Date;
}

/**
 * ADR-0145 §6, §9: whether the link of a request still works, read again on every use: the request exists and has not expired, and its ticket is in a product, with the
 * contact it was asked of, neither solved, closed, discarded, moved nor frozen (ADR-0191 §5). `undefined` otherwise, without a reason: the page never says why (nobody learns the state of a ticket).
 */
export async function openFieldRequestOf(deps: FieldRequestAccessDeps, claims: FieldRequestClaims | undefined): Promise<OpenFieldRequest | undefined> {
  if (claims === undefined) return undefined;
  const found = await deps.requests.findById(claims.requestId);
  if (found.isNone()) return undefined;
  const request = found.unwrap();
  if (request.expiresAt === null || deps.clock.now() >= request.expiresAt) return undefined;
  const loaded = await deps.tickets.findById(request.ticketId);
  if (loaded.isNone()) return undefined;
  const ticket = loaded.unwrap();
  const { productId, contactId } = ticket.toSnapshot();
  if (productId === null || contactId !== request.contactId || ticket.ticketState.type !== 'PRODUCT' || ticket.frozen) return undefined;
  const category = await categoryOfTicket(deps.statuses, ticket);
  if (category === undefined || category === StatusCategory.SOLVED || category === StatusCategory.CLOSED) return undefined;
  return { requestId: request.id, ticket, productId, category, actor: { type: 'CONTACT', tenantId: claims.tenantId, contactId, productId, companyScope: false }, expiresAt: request.expiresAt };
}
