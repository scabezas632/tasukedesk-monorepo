export const PRODUCT_MODEL = Symbol('ProductModel');
export const TEAM_MODEL = Symbol('TeamModel');
export const PRODUCT_REPOSITORY = Symbol('ProductRepository');
export const TEAM_REPOSITORY = Symbol('TeamRepository');
/** `AgentProductAccessQuery`: implemented by the identity context (its `AgentStoreModule` provides it). */
export const AGENT_PRODUCT_ACCESS = Symbol('AgentProductAccess');
/** `TeamTicketOwnershipReader`: `NoTicketsYetOwnershipReader` until slice 7 (ticketing) replaces it. */
export const TEAM_TICKET_OWNERSHIP_READER = Symbol('TeamTicketOwnershipReader');
/** What products offers identity: an implementation of identity's `TeamMembershipReader`. */
export const TEAM_MEMBERSHIP_DIRECTORY = Symbol('TeamMembershipDirectory');
/** What products offers identity: an implementation of identity's `ProductExistenceQuery`. */
export const PRODUCT_EXISTENCE_DIRECTORY = Symbol('ProductExistenceDirectory');
