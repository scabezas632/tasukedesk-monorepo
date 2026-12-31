export const PERSONAL_DATA_REQUEST_MODEL = Symbol('PersonalDataRequestModel');
/** The repository of the requests about personal data and what is read of them (ADR-0191 §1). */
export const PERSONAL_DATA_REQUEST_STORE = Symbol('PersonalDataRequestStore');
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
/** The registry of what each integration copied outside (`ExternalCopiesModule`). */
export const EXTERNAL_COPY_SOURCES = Symbol('ExternalCopySources');
export const PRIVACY_WRITING_DEPS = Symbol('PrivacyWritingDeps');
export const PRIVACY_READING_DEPS = Symbol('PrivacyReadingDeps');
export const ERASURE_PLANNING_DEPS = Symbol('ErasurePlanningDeps');
/** The registry of who erases a person from each context (`PersonalDataHoldersModule`). */
export const PERSONAL_DATA_HOLDERS = Symbol('PersonalDataHolders');
/** What was erased (`ErasureRegisterModule`, ADR-0191 §8). */
export const ERASURE_REGISTER = Symbol('ErasureRegister');
