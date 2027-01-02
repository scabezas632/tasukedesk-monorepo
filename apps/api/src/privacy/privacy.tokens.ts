export const PERSONAL_DATA_REQUEST_MODEL = Symbol('PersonalDataRequestModel');
/** The repository of the requests about personal data and what is read of them (ADR-0191 §1). */
export const PERSONAL_DATA_REQUEST_STORE = Symbol('PersonalDataRequestStore');
export const DATA_RETENTION_MODEL = Symbol('DataRetentionModel');
/** How long the organization keeps its data (ADR-0191 §6). */
export const DATA_RETENTION_STORE = Symbol('DataRetentionStore');
export const DATA_RETENTION_DEPS = Symbol('DataRetentionDeps');
/** Where it is read what no period reaches. */
export const HELD_BACK_DEPS = Symbol('HeldBackDeps');
/** Bound by `TicketStoreModule`: the tickets whose period is over. */
export const EXPIRED_TICKETS = Symbol('ExpiredTickets');
/** Bound by `ContactsModule`: who did nothing for long. */
export const IDLE_CONTACTS = Symbol('IdleContacts');
/** Bound by `AuditModule`: the entries of the audit trail whose period is over. */
export const EXPIRED_AUDIT_ENTRIES = Symbol('ExpiredAuditEntries');
export const REQUEST_TICKET_DIRECTORY = Symbol('RequestTicketDirectory');
/** Bound by the identity module: the names of who attended a request. */
export const PRIVACY_AGENT_NAMES = Symbol('PrivacyAgentNames');
/** Bound by the identity module: who is reminded of a request. */
export const PRIVACY_OFFICERS = Symbol('PrivacyOfficers');
/** Bound by `NotificationsModule`: tells the officers that a request is about to be due. */
export const PRIVACY_NOTIFIER = Symbol('PrivacyNotifier');
/** Bound by `ContactsModule`: who may be the person of a request. */
export const PERSON_DIRECTORY = Symbol('PersonDirectory');
/** Bound by `TicketStoreModule`: the tickets of a person. */
export const PERSON_TICKETS = Symbol('PersonTickets');
/** Bound by `TicketStoreModule`: the mark of a frozen ticket (ADR-0191 §5). */
export const TICKET_FREEZER = Symbol('TicketFreezer');
/** Bound by `ContactsModule`: the mark of a frozen contact. */
export const CONTACT_FREEZER = Symbol('ContactFreezer');
/** Bound by `TicketStoreModule`: corrects the copy of a name or an address that each ticket keeps (ADR-0191 §5). */
export const TICKET_CORRECTOR = Symbol('TicketCorrector');
/** Bound by `ContactsModule`: corrects the contact. */
export const CONTACT_CORRECTOR = Symbol('ContactCorrector');
/** The registry of what each integration copied outside (`ExternalCopiesModule`). */
export const EXTERNAL_COPY_SOURCES = Symbol('ExternalCopySources');
export const EXTERNAL_REMOVAL_MODEL = Symbol('ExternalRemovalModel');
/** The copies that have to be removed outside (ADR-0191 §7). */
export const EXTERNAL_REMOVALS = Symbol('ExternalRemovals');
export const EXTERNAL_COPIES_DEPS = Symbol('ExternalCopiesDeps');
export const PRIVACY_WRITING_DEPS = Symbol('PrivacyWritingDeps');
export const PRIVACY_READING_DEPS = Symbol('PrivacyReadingDeps');
export const ERASURE_PLANNING_DEPS = Symbol('ErasurePlanningDeps');
export const CORRECTING_DEPS = Symbol('CorrectingDeps');
export const FREEZING_DEPS = Symbol('FreezingDeps');
export const DISCLOSING_DEPS = Symbol('DisclosingDeps');
export const DATA_FILE_RUNNING_DEPS = Symbol('DataFileRunningDeps');
/** The registry of who erases a person from each context (`PersonalDataHoldersModule`). */
export const PERSONAL_DATA_HOLDERS = Symbol('PersonalDataHolders');
/** The registry of who tells what each context keeps of a person (`PersonalDataHoldersModule`, ADR-0191 §3). */
export const PERSON_DATA_SOURCES = Symbol('PersonDataSources');
/** Bound by `TicketingModule`: what a person wrote to the help desk. */
export const PERSON_CONVERSATIONS = Symbol('PersonConversations');
/** What was erased (`ErasureRegisterModule`, ADR-0191 §8). */
export const ERASURE_REGISTER = Symbol('ErasureRegister');
