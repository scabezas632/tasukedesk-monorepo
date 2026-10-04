import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { contactsEventSchemas } from '@tasuke/contracts';
import type { Connection, Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { MONGO_CONNECTION, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ResolveContact } from './application/resolve-contact.js';
import type { CompanyRepository } from './domain/company.repository.js';
import type { ContactRepository } from './domain/contact.repository.js';
import { StaticFreeEmailProviders } from './domain/free-email-providers.js';
import type { FreeEmailProviders } from './domain/free-email-providers.js';
import { COMPANY_MODEL, COMPANY_REPOSITORY, CONTACT_MODEL, CONTACT_REPOSITORY, FREE_EMAIL_PROVIDERS } from './contacts.tokens.js';
import { CompanySchema } from './infrastructure/persistence/company.schema.js';
import type { CompanyDoc } from './infrastructure/persistence/company.schema.js';
import { ContactSchema } from './infrastructure/persistence/contact.schema.js';
import type { ContactDoc } from './infrastructure/persistence/contact.schema.js';
import { MongoCompanyRepository } from './infrastructure/persistence/mongo-company.repository.js';
import { MongoContactRepository } from './infrastructure/persistence/mongo-contact.repository.js';

/** Registers the payload contract of every contacts event before the dispatcher starts (ADR-0021). */
@Injectable()
class ContactsEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(contactsEventSchemas)) this.schemas.register(type, schema);
  }
}

/**
 * Contacts context (docs/03, ADR-0023): companies and contacts, and the `ResolveContact` chain that turns a product's
 * signed token, an e-mail address or an API caller into a contact. Everything personal about a contact stays in the
 * contact (never in an event, a log or the audit trail). No HTTP endpoints of its own yet: the use cases are exported for
 * the ticket intake of a later slice and for customer authentication.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule],
  providers: [
    { provide: COMPANY_MODEL, useFactory: (connection: Connection) => connection.model<CompanyDoc>('Company', CompanySchema), inject: [MONGO_CONNECTION] },
    { provide: CONTACT_MODEL, useFactory: (connection: Connection) => connection.model<ContactDoc>('Contact', ContactSchema), inject: [MONGO_CONNECTION] },
    {
      provide: COMPANY_REPOSITORY,
      useFactory: (model: Model<CompanyDoc>, writer: AggregateWriter) => new MongoCompanyRepository(model, writer),
      inject: [COMPANY_MODEL, AGGREGATE_WRITER],
    },
    {
      provide: CONTACT_REPOSITORY,
      useFactory: (model: Model<ContactDoc>, writer: AggregateWriter) => new MongoContactRepository(model, writer),
      inject: [CONTACT_MODEL, AGGREGATE_WRITER],
    },
    { provide: FREE_EMAIL_PROVIDERS, useFactory: () => new StaticFreeEmailProviders() },
    {
      provide: ResolveContact,
      useFactory: (contacts: ContactRepository, companies: CompanyRepository, providers: FreeEmailProviders, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new ResolveContact(contacts, companies, providers, uow, contexts),
      inject: [CONTACT_REPOSITORY, COMPANY_REPOSITORY, FREE_EMAIL_PROVIDERS, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    ContactsEventRegistration,
  ],
  exports: [ResolveContact, CONTACT_REPOSITORY, COMPANY_REPOSITORY, FREE_EMAIL_PROVIDERS],
})
export class ContactsModule {}
