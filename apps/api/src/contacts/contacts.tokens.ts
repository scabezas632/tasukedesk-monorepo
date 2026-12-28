export const COMPANY_MODEL = Symbol('CompanyModel');
export const CONTACT_MODEL = Symbol('ContactModel');
export const COMPANY_REPOSITORY = Symbol('CompanyRepository');
export const COMPANY_READER = Symbol('CompanyReader');
export const CONTACT_REPOSITORY = Symbol('ContactRepository');
/** `FreeEmailProviders`: the mailbox providers whose domain never identifies a company (docs/03, step 3). */
export const FREE_EMAIL_PROVIDERS = Symbol('FreeEmailProviders');
/** What contacts offers identity: an implementation of identity's `ContactProfileReader` (the customer's own name, for `GET /v1/me`). */
export const CONTACT_PROFILE_DIRECTORY = Symbol('ContactProfileDirectory');
/** `CustomerIdentityLookup`: which product a widget key names and how it verifies its customers. Implemented by the products context. */
export const CUSTOMER_IDENTITY_LOOKUP = Symbol('CustomerIdentityLookup');
/** What contacts offers ticketing: an implementation of ticketing's `ContactDirectory` (the contact an API caller names, and what a ticket keeps of it). */
export const TICKET_CONTACT_DIRECTORY = Symbol('TicketContactDirectory');
/** What contacts offers ticketing to name the participants of a ticket (ADR-0127): an implementation of ticketing's `ParticipantContactsDirectory`. */
export const TICKET_PARTICIPANT_CONTACTS = Symbol('TicketParticipantContacts');
/** `ContactCompanyLinker`: implements the ticketing port of the same name (ADR-0041); bound here, used by ticketing. */
export const TICKET_CONTACT_COMPANY_LINKER = Symbol('TicketContactCompanyLinker');
/** `CustomerPortals`: the portals where customers enter with the account of their product (ADR-0176). Implemented by the knowledge context. */
export const CUSTOMER_PORTALS = Symbol('CustomerPortals');
/** `PortalSessionStore`: who entered a portal, and who is entering (ADR-0176 §4, §5). */
export const PORTAL_SESSION_STORE = Symbol('PortalSessionStore');
export const PORTAL_RETURN_MODEL = Symbol('PortalReturnModel');
export const PORTAL_SESSION_MODEL = Symbol('PortalSessionModel');
/** `PortalSecrets` and `PortalTokens` (ADR-0176 §4, §5). */
export const PORTAL_SECRETS = Symbol('PortalSecrets');
export const PORTAL_TOKENS = Symbol('PortalTokens');
/** `CustomerTokenVerifier` and `PortalSignInVerifier` (implemented over jose by `JoseCustomerTokenVerifier`): verifies a customer token with the keys and issuer of the product it was presented for (ADR-0023). */
export const CUSTOMER_TOKEN_VERIFIER = Symbol('CustomerTokenVerifier');
/** `ContactKnownProducts`: records the products that know a contact by its tickets (ADR-0057) or by an article they opened (ADR-0170 §10), for the directory's index. */
export const CONTACT_KNOWN_PRODUCTS = Symbol('ContactKnownProducts');
/** `ContactReader`: the read side of the directory of contacts (ADR-0057). */
export const CONTACT_READER = Symbol('ContactReader');
/** `HelpDeskDirectory`: which team is a product's help desk (ADR-0025), asked of the products context. */
export const HELP_DESK_DIRECTORY = Symbol('HelpDeskDirectory');
/** The Mongoose model of `company_suggestions` (ADR-0092 §3), one per tenant location (`TenantModels`). */
export const COMPANY_SUGGESTION_MODEL = Symbol('CompanySuggestionModel');
/** `CompanySuggestionStore`: the read model of the suggestions of companies by domain (ADR-0092 §3). */
export const COMPANY_SUGGESTION_STORE = Symbol('CompanySuggestionStore');
/** What contacts offers notifications (ADR-0140 §1): an implementation of notifications' `SubscribableCustomers`, which contacts and companies an agent may follow and their names. */
export const SUBSCRIBABLE_CUSTOMERS = Symbol('SubscribableCustomers');
