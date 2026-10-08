import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Connection, Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { MONGO_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { MongoTicketRepository } from './infrastructure/persistence/mongo-ticket.repository.js';
import { TicketSchema } from './infrastructure/persistence/ticket.schema.js';
import type { TicketDoc } from './infrastructure/persistence/ticket.schema.js';
import { TicketContactPresenceReader } from './infrastructure/ticket-contact-presence.reader.js';
import { TicketTeamOwnershipReader } from './infrastructure/ticket-team-ownership.reader.js';
import { TICKET_CONTACT_PRESENCE_READER, TICKET_MODEL, TICKET_REPOSITORY, TICKET_TEAM_OWNERSHIP_READER } from './ticketing.tokens.js';

/**
 * Registers the payload contract of every ticketing event before the dispatcher starts (ADR-0021). Here, and not in the module that
 * serves the HTTP API, because this one is always loaded and its repository is what writes `ticket-opened` and `ticket-assigned`:
 * an event without a registered contract is refused by the outbox mapper.
 */
@Injectable()
class TicketingEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) this.schemas.register(type, schema);
  }
}

/**
 * The tickets store of the ticketing context and what other contexts may ask of it. It is a module of its own so that the
 * products context can import it without importing `TicketingModule` (which imports products, for the product's intake, topics,
 * statuses and teams): the two contexts depend on each other through ports, and their modules must not form a cycle. The same
 * shape as `AgentStoreModule`. `ProductsModule` binds its `TeamTicketOwnershipReader` to the reader exported here (ADR-0025).
 */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    { provide: TICKET_MODEL, useFactory: (connection: Connection) => connection.model<TicketDoc>('Ticket', TicketSchema), inject: [MONGO_CONNECTION] },
    {
      provide: TICKET_REPOSITORY,
      useFactory: (model: Model<TicketDoc>, writer: AggregateWriter) => new MongoTicketRepository(model, writer),
      inject: [TICKET_MODEL, AGGREGATE_WRITER],
    },
    // Implements the products context's `TeamTicketOwnershipReader`: a help desk that owns tickets cannot change level.
    { provide: TICKET_TEAM_OWNERSHIP_READER, useFactory: (model: Model<TicketDoc>) => new TicketTeamOwnershipReader(model), inject: [TICKET_MODEL] },
    // Implements the contacts context's `ContactTicketPresenceReader`: a product knows a contact that has a ticket in it (ADR-0032).
    { provide: TICKET_CONTACT_PRESENCE_READER, useFactory: (model: Model<TicketDoc>) => new TicketContactPresenceReader(model), inject: [TICKET_MODEL] },
    TicketingEventRegistration,
  ],
  exports: [TICKET_MODEL, TICKET_REPOSITORY, TICKET_TEAM_OWNERSHIP_READER, TICKET_CONTACT_PRESENCE_READER],
})
export class TicketStoreModule {}
