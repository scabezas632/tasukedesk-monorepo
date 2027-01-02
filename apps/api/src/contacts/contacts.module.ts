import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { REPORT_COMPANY_NAMES } from '../analytics/analytics.tokens.js';
import type { ConfigType } from '@nestjs/config';
import { contactsEventSchemas, contactsEventSchemasV2 } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { AGGREGATE_WRITER, EVENT_HANDLER_REGISTRY, EVENT_RECORDER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import { BULLETIN_COMPANIES, BULLETIN_CUSTOMERS, BULLETIN_HELP_DESK } from '../bulletins/bulletins.tokens.js';
import { agentAuthConfig } from '../identity/infrastructure/config/agent-auth.config.js';
import { KnowledgeStoreModule } from '../knowledge/knowledge-store.module.js';
import { CONTACT_CORRECTOR, CONTACT_FREEZER, IDLE_CONTACTS, PERSON_DIRECTORY } from '../privacy/privacy.tokens.js';
import { COMPANY_PEOPLE_DIRECTORY, KNOWLEDGE_READER_DIRECTORY, KNOWLEDGE_READER_NAMES } from '../knowledge/knowledge.tokens.js';
import { ProductsModule } from '../products/products.module.js';
import { PersonalDataHoldersModule, personalDataHolderRegistration, personDataSourceRegistration } from '../privacy/personal-data-holders.module.js';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
import type { ContactTicketHolderReader } from './application/ports/contact-ticket-holder.reader.js';
import { ContactsPersonDataSource } from './infrastructure/persistence/contacts-person-data-source.js';
import { ContactsPersonalDataHolder } from './infrastructure/persistence/contacts-personal-data-holder.js';
import { ContactProductEraser } from './infrastructure/persistence/contact-product-eraser.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TICKET_CONTACT_PRESENCE_READER } from '../ticketing/ticketing.tokens.js';
import type { ContactTicketPresenceReader } from './application/ports/contact-ticket-presence.reader.js';
import { CUSTOMER_IDENTITY_DIRECTORY, PRODUCT_GROUP_REPOSITORY, PRODUCT_READER, TEAM_REPOSITORY } from '../products/products.tokens.js';
import type { ProductReader } from '../products/application/ports/product.reader.js';
import type { ProductGroupRepository } from '../products/domain/product-group.repository.js';
import type { TeamRepository } from '../products/domain/team.repository.js';
import { AddCompanyDomain } from './application/add-company-domain.js';
import { CompanyAdministrationPolicy } from './application/company-administration.policy.js';
import { ContactAdministrationPolicy } from './application/contact-administration.policy.js';
import { CreateCompany } from './application/create-company.js';
import { GetCompany } from './application/get-company.js';
import { ContactReadPolicy } from './application/contact-read.policy.js';
import { GetContact } from './application/get-contact.js';
import { ListContacts } from './application/list-contacts.js';
import type { ContactReader } from './application/ports/contact.reader.js';
import type { HelpDeskDirectory } from './application/ports/help-desk.directory.js';
import { MongoContactReader } from './infrastructure/persistence/mongo-contact.reader.js';
import { ProductsHelpDeskDirectory } from './infrastructure/products-help-desk.directory.js';
import { ContactsCorrector } from './infrastructure/contacts-corrector.js';
import { ContactsFreezer } from './infrastructure/contacts-freezer.js';
import { ContactsPersonDirectory } from './infrastructure/person-directory.js';
import { ContactsReaderNames } from './infrastructure/reader-names.js';
import { ContactsBulletinCompanies } from './infrastructure/bulletin-companies.js';
import { ContactsBulletinHelpDesk } from './infrastructure/bulletin-help-desk.js';
import { ContactsCompanyPeople } from './infrastructure/company-people.js';
import { LinkContactToCompany } from './application/link-contact-to-company.js';
import { ListCompanies } from './application/list-companies.js';
import type { CompanyReader } from './application/ports/company.reader.js';
import { RemoveCompanyDomain } from './application/remove-company-domain.js';
import { RenameCompany } from './application/rename-company.js';
import { ResolveContact } from './application/resolve-contact.js';
import type { CompanyRepository } from './domain/company.repository.js';
import type { ContactRepository } from './domain/contact.repository.js';
import { StaticFreeEmailProviders } from './domain/free-email-providers.js';
import type { FreeEmailProviders } from './domain/free-email-providers.js';
import {
  COMPANY_MODEL,
  COMPANY_READER,
  COMPANY_REPOSITORY,
  COMPANY_SUGGESTION_MODEL,
  COMPANY_SUGGESTION_STORE,
  CONTACT_KNOWN_PRODUCTS,
  CONTACT_MODEL,
  CONTACT_PROFILE_DIRECTORY,
  CONTACT_READER,
  CONTACT_REPOSITORY,
  CUSTOMER_IDENTITY_LOOKUP,
  CUSTOMER_PORTALS,
  CUSTOMER_TOKEN_VERIFIER,
  FREE_EMAIL_PROVIDERS,
  HELP_DESK_DIRECTORY,
  PORTAL_RETURN_MODEL,
  PORTAL_SECRETS,
  PORTAL_SESSION_MODEL,
  PORTAL_SESSION_STORE,
  PORTAL_TOKENS,
  SUBSCRIBABLE_CUSTOMERS,
  TICKET_CONTACT_COMPANY_LINKER,
  TICKET_CONTACT_DIRECTORY,
  TICKET_PARTICIPANT_CONTACTS,
} from './contacts.tokens.js';
import { ContactProfileDirectory } from './infrastructure/contact-profile.directory.js';
import { ContactsCompanyLinker } from './infrastructure/contacts-company-linker.js';
import { ContactsDirectory } from './infrastructure/contacts-directory.js';
import { ContactsParticipantDirectory } from './infrastructure/participant-contacts.directory.js';
import { ContactsSubscribableCustomers } from './infrastructure/subscribable-customers.js';
import { CompanySchema } from './infrastructure/persistence/company.schema.js';
import type { CompanyDoc } from './infrastructure/persistence/company.schema.js';
import { ContactSchema } from './infrastructure/persistence/contact.schema.js';
import type { ContactDoc } from './infrastructure/persistence/contact.schema.js';
import { MongoCompanyReader } from './infrastructure/persistence/mongo-company.reader.js';
import { MongoCompanyRepository } from './infrastructure/persistence/mongo-company.repository.js';
import { PortalSessions } from './application/portal-sessions.js';
import { BeginPortalVisit, FinishPortalVisit, ReturnToPortal } from './application/portal-sign-in.js';
import type { CustomerIdentityLookup } from './application/ports/customer-identity.lookup.js';
import type { CustomerPortals } from './application/ports/customer-portals.js';
import type { PortalSessionStore } from './application/ports/portal-session.store.js';
import type { PortalSecrets, PortalSignInVerifier, PortalTokens } from './application/ports/portal-tokens.js';
import { JoseCustomerTokenVerifier } from './infrastructure/jose-customer-token.verifier.js';
import { JosePortalTokens, NoPortalTokens } from './infrastructure/jose-portal-tokens.js';
import { MongoPortalSessionStore } from './infrastructure/persistence/mongo-portal-session.store.js';
import { PortalReturnSchema, PortalSessionSchema } from './infrastructure/persistence/portal-session.schema.js';
import type { PortalReturnDoc, PortalSessionDoc } from './infrastructure/persistence/portal-session.schema.js';
import { RandomPortalSecrets } from './infrastructure/random-portal-secrets.js';
import { MongoContactRepository } from './infrastructure/persistence/mongo-contact.repository.js';
import { MongoIdleContacts } from './infrastructure/persistence/mongo-idle-contacts.js';
import { MongoBulletinCustomers } from './infrastructure/persistence/mongo-bulletin-customers.js';
import { MongoContactKnownProducts } from './infrastructure/persistence/mongo-contact-known-products.js';
import { PortalIdentityChangedHandler } from './infrastructure/messaging/portal-identity-changed.handler.js';
import { ContactKnownProductsHandler } from './infrastructure/messaging/contact-known-products.handler.js';
import { ContactBouncedAddressHandler } from './infrastructure/messaging/contact-bounced-address.handler.js';
import { FlagBouncedAddress } from './application/flag-bounced-address.js';
import { LinkContactsByCompanyDomain } from './application/link-contacts-by-company-domain.js';
import { ContactCompanyDomainHandler } from './infrastructure/messaging/contact-company-domain.handler.js';
import type { ContactKnownProducts } from './application/ports/contact-known-products.js';
import type { CompanySuggestionStore } from './application/ports/company-suggestion.store.js';
import { RefreshCompanySuggestion } from './application/refresh-company-suggestion.js';
import { ListCompanySuggestions } from './application/list-company-suggestions.js';
import { DismissCompanySuggestion } from './application/dismiss-company-suggestion.js';
import { RestoreCompanySuggestion } from './application/restore-company-suggestion.js';
import { CompanySuggestionSchema } from './infrastructure/persistence/company-suggestion.schema.js';
import type { CompanySuggestionDoc } from './infrastructure/persistence/company-suggestion.schema.js';
import { MongoCompanySuggestionStore } from './infrastructure/persistence/mongo-company-suggestion.store.js';
import { CompanySuggestionsHandler } from './infrastructure/messaging/company-suggestions.handler.js';

/** Registers the payload contract of every contacts event before the dispatcher starts (ADR-0021). */
@Injectable()
class ContactsEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(contactsEventSchemas)) this.schemas.register(type, schema);
    for (const [type, schema] of Object.entries(contactsEventSchemasV2)) this.schemas.register(type, schema, 2); // ADR-0092 §1: the reason of a change of company
  }
}

/**
 * Registers the contacts consumers of other contexts' events before the dispatcher starts (a late registration fails the boot, see `EventHandlerRegistry`): a ticket in a
 * product makes the product know its contact (ADR-0057), which the directory reads from the contact; a bounced reply flags the contact's address (ADR-0061 §8). And one of
 * its own: a domain added to a company links the contacts of that domain without company (ADR-0092 §1), outside the admin's request; and the events of contacts and
 * company domains recount the suggestions of companies (ADR-0092 §3). Other keys of the customers end the sessions of a portal that the old ones opened (ADR-0176 §5).
 */
@Injectable()
class ContactsHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(CONTACT_KNOWN_PRODUCTS) private readonly known: ContactKnownProducts,
    @Inject(TICKET_CONTACT_PRESENCE_READER) private readonly presence: ContactTicketPresenceReader,
    @Inject(FlagBouncedAddress) private readonly flagBounced: FlagBouncedAddress,
    @Inject(LinkContactsByCompanyDomain) private readonly linkByDomain: LinkContactsByCompanyDomain,
    @Inject(RefreshCompanySuggestion) private readonly refreshSuggestion: RefreshCompanySuggestion,
    @Inject(PortalSessions) private readonly portals: PortalSessions,
  ) {}

  onModuleInit(): void {
    this.registry.register(new ContactKnownProductsHandler(this.known, this.presence));
    this.registry.register(new ContactBouncedAddressHandler(this.flagBounced));
    this.registry.register(new ContactCompanyDomainHandler(this.linkByDomain));
    this.registry.register(new CompanySuggestionsHandler(this.refreshSuggestion));
    this.registry.register(new PortalIdentityChangedHandler(this.portals));
  }
}

/**
 * Contacts context (docs/03, ADR-0023): companies and contacts, and the `ResolveContact` chain that turns a product's
 * signed token, an e-mail address or an API caller into a contact. Everything personal about a contact stays in the
 * contact (never in an event, a log or the audit trail). No HTTP endpoints of its own yet: the use cases (`ResolveContact`,
 * `CreateCompany`, `AddCompanyDomain`, `LinkContactToCompany`) are exported for the admin API and the ticket intake of
 * later slices. Customer authentication (ADR-0023) is `ContactAuthGuard` (`@CurrentContact()`): modules that use it import
 * this one, which exports what it injects.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, ProductsModule, TicketStoreModule, ProductErasureModule, PersonalDataHoldersModule, KnowledgeStoreModule, ConfigModule.forFeature(agentAuthConfig)],
  providers: [
    // ADR-0115 §3: a deleted product takes the contacts only it knows that have no ticket (asked of ticketing), and leaves the others.
    productEraserRegistration(
      'contacts',
      (tenants: TenantContext, contacts: Model<ContactDoc>, tickets: ContactTicketHolderReader) => new ContactProductEraser(new TenantScopedCollection(contacts, tenants), tickets),
      [TENANT_CONTEXT, CONTACT_MODEL, TICKET_CONTACT_PRESENCE_READER],
    ),
    // ADR-0191 §4: who erases a person from the contacts and the portals.
    personalDataHolderRegistration(
      'contacts',
      (tenants: TenantContext, contacts: Model<ContactDoc>, sessions: Model<PortalSessionDoc>, returns: Model<PortalReturnDoc>, suggestions: RefreshCompanySuggestion) =>
        new ContactsPersonalDataHolder({ contacts: new TenantScopedCollection(contacts, tenants), sessions: new TenantScopedCollection(sessions, tenants), returns: new TenantScopedCollection(returns, tenants), suggestions }),
      [TENANT_CONTEXT, CONTACT_MODEL, PORTAL_SESSION_MODEL, PORTAL_RETURN_MODEL, RefreshCompanySuggestion],
    ),
    personDataSourceRegistration(
      'contacts',
      (tenants: TenantContext, contacts: Model<ContactDoc>, companies: CompanyReader, products: ProductReader, groups: ProductGroupRepository) =>
        new ContactsPersonDataSource(new TenantScopedCollection(contacts, tenants), { companies, products, groups }),
      [TENANT_CONTEXT, CONTACT_MODEL, COMPANY_READER, PRODUCT_READER, PRODUCT_GROUP_REPOSITORY],
    ),
    { provide: COMPANY_MODEL, useFactory: (models: TenantModels) => models.model<CompanyDoc>('Company', CompanySchema), inject: [TENANT_MODELS] },
    { provide: CONTACT_MODEL, useFactory: (models: TenantModels) => models.model<ContactDoc>('Contact', ContactSchema), inject: [TENANT_MODELS] },
    {
      provide: COMPANY_REPOSITORY,
      useFactory: (model: Model<CompanyDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoCompanyRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [COMPANY_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    {
      provide: CONTACT_REPOSITORY,
      useFactory: (model: Model<ContactDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoContactRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [CONTACT_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    { provide: FREE_EMAIL_PROVIDERS, useFactory: () => new StaticFreeEmailProviders() },
    {
      provide: ResolveContact,
      useFactory: (contacts: ContactRepository, companies: CompanyRepository, providers: FreeEmailProviders, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new ResolveContact(contacts, companies, providers, uow, contexts, new NestAppLogger(ResolveContact.name)),
      inject: [CONTACT_REPOSITORY, COMPANY_REPOSITORY, FREE_EMAIL_PROVIDERS, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: CompanyAdministrationPolicy, useFactory: () => new CompanyAdministrationPolicy() },
    { provide: ContactAdministrationPolicy, useFactory: () => new ContactAdministrationPolicy() },
    {
      provide: CreateCompany,
      useFactory: (companies: CompanyRepository, policy: CompanyAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new CreateCompany(companies, policy, uow, contexts),
      inject: [COMPANY_REPOSITORY, CompanyAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: AddCompanyDomain,
      useFactory: (companies: CompanyRepository, providers: FreeEmailProviders, policy: CompanyAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new AddCompanyDomain(companies, providers, policy, uow, contexts),
      inject: [COMPANY_REPOSITORY, FREE_EMAIL_PROVIDERS, CompanyAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RenameCompany,
      useFactory: (companies: CompanyRepository, policy: CompanyAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new RenameCompany(companies, policy, uow, contexts),
      inject: [COMPANY_REPOSITORY, CompanyAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RemoveCompanyDomain,
      useFactory: (companies: CompanyRepository, policy: CompanyAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new RemoveCompanyDomain(companies, policy, uow, contexts),
      inject: [COMPANY_REPOSITORY, CompanyAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    // The read side of the registry (tenant admins read it: `CompanyAdministrationPolicy`).
    { provide: COMPANY_READER, useFactory: (model: Model<CompanyDoc>, tenants: TenantContext) => new MongoCompanyReader(new TenantScopedCollection(model, tenants)), inject: [COMPANY_MODEL, TENANT_CONTEXT] },
    {
      provide: ListCompanies,
      useFactory: (reader: CompanyReader, policy: CompanyAdministrationPolicy) => new ListCompanies(reader, policy),
      inject: [COMPANY_READER, CompanyAdministrationPolicy],
    },
    {
      provide: GetCompany,
      useFactory: (reader: CompanyReader, policy: CompanyAdministrationPolicy) => new GetCompany(reader, policy),
      inject: [COMPANY_READER, CompanyAdministrationPolicy],
    },
    {
      provide: LinkContactToCompany,
      useFactory: (contacts: ContactRepository, companies: CompanyRepository, policy: ContactAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory, presence: ContactTicketPresenceReader) =>
        new LinkContactToCompany(contacts, companies, policy, uow, contexts, presence),
      inject: [CONTACT_REPOSITORY, COMPANY_REPOSITORY, ContactAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TICKET_CONTACT_PRESENCE_READER],
    },
    // What the ticketing context asks of this one (port in `ticketing/application/ports`): the contact an API caller names.
    { provide: TICKET_CONTACT_DIRECTORY, useFactory: (resolve: ResolveContact, contacts: ContactRepository) => new ContactsDirectory(resolve, contacts), inject: [ResolveContact, CONTACT_REPOSITORY] },
    // What the ticketing context asks of this one to link the customer of a ticket (ADR-0041): the same use case, with its errors translated.
    { provide: TICKET_CONTACT_COMPANY_LINKER, useFactory: (link: LinkContactToCompany) => new ContactsCompanyLinker(link), inject: [LinkContactToCompany] },
    // What the identity context asks of this one (port in `identity/application/ports`): the customer's own name, for `GET /v1/me`.
    { provide: CONTACT_PROFILE_DIRECTORY, useFactory: (contacts: ContactRepository) => new ContactProfileDirectory(contacts), inject: [CONTACT_REPOSITORY] },
    // Customer authentication (ADR-0023): how a product verifies its customers comes from the products context.
    { provide: CUSTOMER_IDENTITY_LOOKUP, useExisting: CUSTOMER_IDENTITY_DIRECTORY },
    { provide: CUSTOMER_TOKEN_VERIFIER, useFactory: (clock: Clock) => new JoseCustomerTokenVerifier(clock), inject: [CLOCK] },
    // Entering a portal of the academy with the account of the product (ADR-0176 §4, §5). Which portal is on in a domain comes from the knowledge context.
    { provide: PORTAL_RETURN_MODEL, useFactory: (models: TenantModels) => models.model<PortalReturnDoc>('PortalReturn', PortalReturnSchema), inject: [TENANT_MODELS] },
    { provide: PORTAL_SESSION_MODEL, useFactory: (models: TenantModels) => models.model<PortalSessionDoc>('PortalSession', PortalSessionSchema), inject: [TENANT_MODELS] },
    {
      provide: PORTAL_SESSION_STORE,
      useFactory: (returns: Model<PortalReturnDoc>, sessions: Model<PortalSessionDoc>, tenants: TenantContext): PortalSessionStore =>
        new MongoPortalSessionStore(new TenantScopedCollection(returns, tenants), new TenantScopedCollection(sessions, tenants)),
      inject: [PORTAL_RETURN_MODEL, PORTAL_SESSION_MODEL, TENANT_CONTEXT],
    },
    { provide: PORTAL_SECRETS, useFactory: () => new RandomPortalSecrets() },
    {
      provide: PORTAL_TOKENS,
      useFactory: ({ tokenKey }: ConfigType<typeof agentAuthConfig>, clock: Clock): PortalTokens => (tokenKey === undefined ? new NoPortalTokens() : new JosePortalTokens(tokenKey.privateKeyPem, tokenKey.keyId, clock)),
      inject: [agentAuthConfig.KEY, CLOCK],
    },
    {
      provide: PortalSessions,
      useFactory: (portals: CustomerPortals, identities: CustomerIdentityLookup, store: PortalSessionStore, contacts: ContactRepository, tokens: PortalTokens, secrets: PortalSecrets, clock: Clock) =>
        new PortalSessions({ portals, identities, store, contacts, tokens, secrets, clock }),
      inject: [CUSTOMER_PORTALS, CUSTOMER_IDENTITY_LOOKUP, PORTAL_SESSION_STORE, CONTACT_REPOSITORY, PORTAL_TOKENS, PORTAL_SECRETS, CLOCK],
    },
    { provide: BeginPortalVisit, useFactory: (portals: CustomerPortals, secrets: PortalSecrets, clock: Clock) => new BeginPortalVisit({ portals, secrets, clock }), inject: [CUSTOMER_PORTALS, PORTAL_SECRETS, CLOCK] },
    {
      provide: ReturnToPortal,
      useFactory: (portals: CustomerPortals, identities: CustomerIdentityLookup, verifier: PortalSignInVerifier, store: PortalSessionStore, secrets: PortalSecrets, clock: Clock) =>
        new ReturnToPortal({ portals, identities, verifier, store, secrets, clock }),
      inject: [CUSTOMER_PORTALS, CUSTOMER_IDENTITY_LOOKUP, CUSTOMER_TOKEN_VERIFIER, PORTAL_SESSION_STORE, PORTAL_SECRETS, CLOCK],
    },
    {
      provide: FinishPortalVisit,
      useFactory: (portals: CustomerPortals, identities: CustomerIdentityLookup, resolver: ResolveContact, store: PortalSessionStore, secrets: PortalSecrets, clock: Clock, ids: IdGenerator) =>
        new FinishPortalVisit({ portals, identities, resolver, store, secrets, clock, ids }),
      inject: [CUSTOMER_PORTALS, CUSTOMER_IDENTITY_LOOKUP, ResolveContact, PORTAL_SESSION_STORE, PORTAL_SECRETS, CLOCK, ID_GENERATOR],
    },
    // The directory of contacts (ADR-0057): agents read the contacts their products know, the address only as help desk (`ContactReadPolicy`).
    { provide: CONTACT_READER, useFactory: (model: Model<ContactDoc>, tenants: TenantContext) => new MongoContactReader(new TenantScopedCollection(model, tenants)), inject: [CONTACT_MODEL, TENANT_CONTEXT] },
    // What the ticketing context asks of this one to name the participants of a ticket (ADR-0127): the contacts of the addresses its product knows.
    { provide: TICKET_PARTICIPANT_CONTACTS, useFactory: (reader: ContactReader) => new ContactsParticipantDirectory(reader), inject: [CONTACT_READER] },
    { provide: HELP_DESK_DIRECTORY, useFactory: (teams: TeamRepository) => new ProductsHelpDeskDirectory(teams), inject: [TEAM_REPOSITORY] },
    { provide: ContactReadPolicy, useFactory: () => new ContactReadPolicy() },
    // What the notifications context asks of this one (ADR-0140 §1): the contacts and companies an agent reads, which are the ones they may follow, and their names.
    {
      provide: SUBSCRIBABLE_CUSTOMERS,
      useFactory: (contacts: ContactReader, companies: CompanyReader, helpDesks: HelpDeskDirectory, contactPolicy: ContactReadPolicy, companyPolicy: CompanyAdministrationPolicy) =>
        new ContactsSubscribableCustomers({ contacts, companies, helpDesks, contactPolicy, companyPolicy }),
      inject: [CONTACT_READER, COMPANY_READER, HELP_DESK_DIRECTORY, ContactReadPolicy, CompanyAdministrationPolicy],
    },
    {
      provide: ListContacts,
      useFactory: (reader: ContactReader, companies: CompanyReader, helpDesks: HelpDeskDirectory, policy: ContactReadPolicy) => new ListContacts(reader, companies, helpDesks, policy),
      inject: [CONTACT_READER, COMPANY_READER, HELP_DESK_DIRECTORY, ContactReadPolicy],
    },
    {
      provide: GetContact,
      useFactory: (reader: ContactReader, companies: CompanyReader, presence: ContactTicketPresenceReader, helpDesks: HelpDeskDirectory, policy: ContactReadPolicy) =>
        new GetContact(reader, companies, presence, helpDesks, policy),
      inject: [CONTACT_READER, COMPANY_READER, TICKET_CONTACT_PRESENCE_READER, HELP_DESK_DIRECTORY, ContactReadPolicy],
    },
    { provide: CONTACT_KNOWN_PRODUCTS, useFactory: (model: Model<ContactDoc>, tenants: TenantContext) => new MongoContactKnownProducts(new TenantScopedCollection(model, tenants)), inject: [CONTACT_MODEL, TENANT_CONTEXT] },
    { provide: KNOWLEDGE_READER_DIRECTORY, useExisting: CONTACT_KNOWN_PRODUCTS },
    { provide: KNOWLEDGE_READER_NAMES, useFactory: (contacts: ContactReader, companies: CompanyReader) => new ContactsReaderNames(contacts, companies), inject: [CONTACT_READER, COMPANY_READER] },
    { provide: PERSON_DIRECTORY, useFactory: (contacts: ContactReader, companies: CompanyReader) => new ContactsPersonDirectory(contacts, companies), inject: [CONTACT_READER, COMPANY_READER] },
    {
      provide: CONTACT_CORRECTOR,
      useFactory: (contacts: ContactRepository, products: ProductReader, groups: ProductGroupRepository) => new ContactsCorrector(contacts, { products, groups }),
      inject: [CONTACT_REPOSITORY, PRODUCT_READER, PRODUCT_GROUP_REPOSITORY],
    },
    { provide: CONTACT_FREEZER, useFactory: (contacts: ContactRepository) => new ContactsFreezer(contacts), inject: [CONTACT_REPOSITORY] },
    { provide: IDLE_CONTACTS, useFactory: (contacts: Model<ContactDoc>, tenants: TenantContext) => new MongoIdleContacts(new TenantScopedCollection(contacts, tenants)), inject: [CONTACT_MODEL, TENANT_CONTEXT] },
    // ADR-0192 §5: the names of the companies a report groups by.
    { provide: REPORT_COMPANY_NAMES, useExisting: COMPANY_READER },
    { provide: BULLETIN_COMPANIES, useFactory: (companies: CompanyReader) => new ContactsBulletinCompanies(companies), inject: [COMPANY_READER] },
    { provide: BULLETIN_CUSTOMERS, useFactory: (contacts: Model<ContactDoc>, tenant: TenantContext) => new MongoBulletinCustomers(new TenantScopedCollection(contacts, tenant)), inject: [CONTACT_MODEL, TENANT_CONTEXT] },
    { provide: BULLETIN_HELP_DESK, useFactory: (helpDesks: HelpDeskDirectory, policy: ContactReadPolicy) => new ContactsBulletinHelpDesk(helpDesks, policy), inject: [HELP_DESK_DIRECTORY, ContactReadPolicy] },
    { provide: COMPANY_PEOPLE_DIRECTORY, useFactory: (contacts: ContactReader) => new ContactsCompanyPeople(contacts), inject: [CONTACT_READER] },
    {
      provide: FlagBouncedAddress,
      useFactory: (contacts: ContactRepository, tickets: ContactTicketPresenceReader, uow: UnitOfWork, contexts: DomainContextFactory) => new FlagBouncedAddress(contacts, tickets, uow, contexts),
      inject: [CONTACT_REPOSITORY, TICKET_CONTACT_PRESENCE_READER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: LinkContactsByCompanyDomain,
      useFactory: (contacts: ContactRepository, companies: CompanyRepository, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new LinkContactsByCompanyDomain(contacts, companies, uow, contexts, new NestAppLogger(LinkContactsByCompanyDomain.name)),
      inject: [CONTACT_REPOSITORY, COMPANY_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0092 §3: the suggestions of companies by domain, a read model kept by a recount and read and decided by the organization admin.
    { provide: COMPANY_SUGGESTION_MODEL, useFactory: (models: TenantModels) => models.model<CompanySuggestionDoc>('CompanySuggestion', CompanySuggestionSchema), inject: [TENANT_MODELS] },
    {
      provide: COMPANY_SUGGESTION_STORE,
      useFactory: (model: Model<CompanySuggestionDoc>, tenants: TenantContext) => new MongoCompanySuggestionStore(new TenantScopedCollection(model, tenants)),
      inject: [COMPANY_SUGGESTION_MODEL, TENANT_CONTEXT],
    },
    {
      provide: RefreshCompanySuggestion,
      useFactory: (contacts: ContactRepository, companies: CompanyRepository, providers: FreeEmailProviders, store: CompanySuggestionStore, ids: IdGenerator) =>
        new RefreshCompanySuggestion(contacts, companies, providers, store, ids),
      inject: [CONTACT_REPOSITORY, COMPANY_REPOSITORY, FREE_EMAIL_PROVIDERS, COMPANY_SUGGESTION_STORE, ID_GENERATOR],
    },
    {
      provide: ListCompanySuggestions,
      useFactory: (store: CompanySuggestionStore, refresh: RefreshCompanySuggestion, policy: CompanyAdministrationPolicy) => new ListCompanySuggestions(store, refresh, policy),
      inject: [COMPANY_SUGGESTION_STORE, RefreshCompanySuggestion, CompanyAdministrationPolicy],
    },
    {
      provide: DismissCompanySuggestion,
      useFactory: (store: CompanySuggestionStore, events: EventRecorder, policy: CompanyAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new DismissCompanySuggestion(store, events, policy, uow, contexts),
      inject: [COMPANY_SUGGESTION_STORE, EVENT_RECORDER, CompanyAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RestoreCompanySuggestion,
      useFactory: (
        store: CompanySuggestionStore,
        refresh: RefreshCompanySuggestion,
        events: EventRecorder,
        policy: CompanyAdministrationPolicy,
        uow: UnitOfWork,
        contexts: DomainContextFactory,
      ) => new RestoreCompanySuggestion(store, refresh, events, policy, uow, contexts),
      inject: [COMPANY_SUGGESTION_STORE, RefreshCompanySuggestion, EVENT_RECORDER, CompanyAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    ContactsEventRegistration,
    ContactsHandlerRegistration,
  ],
  exports: [
    ResolveContact, CreateCompany, AddCompanyDomain, RenameCompany, RemoveCompanyDomain, LinkContactToCompany, ListCompanies, GetCompany, ListContacts, GetContact, ListCompanySuggestions, DismissCompanySuggestion, RestoreCompanySuggestion, CONTACT_REPOSITORY, COMPANY_REPOSITORY, FREE_EMAIL_PROVIDERS,
    CUSTOMER_IDENTITY_LOOKUP, CUSTOMER_TOKEN_VERIFIER, PortalSessions, // what `ContactAuthGuard` injects in the module that uses it
    BeginPortalVisit, ReturnToPortal, FinishPortalVisit, // what the portal of the academy runs to let a customer in (ADR-0176 §4)
    TICKET_CONTACT_DIRECTORY, TICKET_PARTICIPANT_CONTACTS, TICKET_CONTACT_COMPANY_LINKER, CONTACT_PROFILE_DIRECTORY,
    SUBSCRIBABLE_CUSTOMERS, // what notifications injects to let an agent follow a contact or a company (ADR-0140)
    KNOWLEDGE_READER_DIRECTORY, // what the academy injects so that a product knows who opened its articles (ADR-0170 §10)
    KNOWLEDGE_READER_NAMES, // and to tell its editors who completed them (ADR-0170 §9)
    REPORT_COMPANY_NAMES, // what the report dashboards inject to name a company (ADR-0192 §5)
    BULLETIN_COMPANIES, // what Shirase injects to tell something to the customers of some companies only (ADR-0173 §2)
    BULLETIN_CUSTOMERS, // and to keep who said «Me pasa lo mismo» (ADR-0173 §4)
    BULLETIN_HELP_DESK, // and to know who may see who they are (ADR-0173 §10)
    PERSON_DIRECTORY, // what privacy injects to find who asked for their data (ADR-0191 §1)
    CONTACT_FREEZER, // to freeze them (ADR-0191 §5)
    CONTACT_CORRECTOR, // and to correct what we have of them
    IDLE_CONTACTS, // and who did nothing for long (ADR-0191 §6)
    COMPANY_PEOPLE_DIRECTORY, // and whoever follows the training of a company who belongs to it (ADR-0170 §10)
  ],
})
export class ContactsModule {}
