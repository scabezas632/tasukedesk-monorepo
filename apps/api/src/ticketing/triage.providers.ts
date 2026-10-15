import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import { TICKET_INTAKE_DIRECTORY, TICKET_TRIAGE_DIRECTORY } from '../products/products.tokens.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { GetTriageSummary } from './application/get-triage-summary.js';
import { GetTriageTicket } from './application/get-triage-ticket.js';
import { ListTriageProducts } from './application/list-triage-products.js';
import { ListTriageTickets } from './application/list-triage-tickets.js';
import type { ProductIntakeDirectory } from './application/ports/product-intake.directory.js';
import type { TriageDirectory } from './application/ports/triage.directory.js';
import type { TriageQueueReader } from './application/ports/triage-queue.reader.js';
import { TicketAccessPolicy } from './application/ticket-access.policy.js';
import { TriageTicket } from './application/triage-ticket.js';
import type { MessageRepository } from './domain/message.repository.js';
import type { TicketRepository } from './domain/ticket.repository.js';
import { MongoTriageQueueReader } from './infrastructure/persistence/mongo-triage-queue.reader.js';
import type { TicketDoc } from './infrastructure/persistence/ticket.schema.js';
import { MESSAGE_REPOSITORY, TICKET_MODEL, TICKET_REPOSITORY, TRIAGE_QUEUE_READER } from './ticketing.tokens.js';
import { TicketSlaKeeper } from './application/ticket-sla-keeper.js';

/**
 * The triage queue of the organization (ADR-0018, ADR-0051), in the ticketing context: its read side, the reads of `/v1/triage` and `TriageTicket`. Who works it is
 * `TicketAccessPolicy.canWorkTriage` (any agent with a team); the products a ticket can go to come from the products context (`TICKET_TRIAGE_DIRECTORY`). Spread into
 * `TicketingModule`.
 */
export const TRIAGE_PROVIDERS: Provider[] = [
  { provide: TRIAGE_QUEUE_READER, useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new MongoTriageQueueReader(new TenantScopedCollection(model, tenants)), inject: [TICKET_MODEL, TENANT_CONTEXT] },
  { provide: GetTriageSummary, useFactory: (queue: TriageQueueReader, access: TicketAccessPolicy) => new GetTriageSummary(queue, access), inject: [TRIAGE_QUEUE_READER, TicketAccessPolicy] },
  { provide: ListTriageTickets, useFactory: (queue: TriageQueueReader, access: TicketAccessPolicy) => new ListTriageTickets(queue, access), inject: [TRIAGE_QUEUE_READER, TicketAccessPolicy] },
  {
    provide: GetTriageTicket,
    useFactory: (tickets: TicketRepository, messages: MessageRepository, access: TicketAccessPolicy) => new GetTriageTicket(tickets, messages, access),
    inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TicketAccessPolicy],
  },
  { provide: ListTriageProducts, useFactory: (directory: TriageDirectory, access: TicketAccessPolicy) => new ListTriageProducts(directory, access), inject: [TICKET_TRIAGE_DIRECTORY, TicketAccessPolicy] },
  {
    provide: TriageTicket,
    useFactory: (tickets: TicketRepository, intake: ProductIntakeDirectory, access: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory, sla: TicketSlaKeeper) =>
      new TriageTicket(tickets, intake, access, uow, contexts, sla),
    inject: [TICKET_REPOSITORY, TICKET_INTAKE_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper],
  },
];
